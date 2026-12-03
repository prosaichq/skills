#!/usr/bin/env python3
"""Build a review page from the existing Prosaic proposal and merge its approved edits."""
import argparse
import hashlib
import json
import re
from collections import defaultdict
from pathlib import Path

ROW_FIELDS = {"code": 2, "name": 3, "tax": 4, "g": 5, "k": 6}
PLACEMENT_FIELDS = {
    "groupKey": 5, "categoryKey": 6, "taxCode": 4, "systemRole": 9, "description": 10,
}
REVIEW_REASONS = {
    "NO_REPORT_PLACEMENT": "Choose a report group",
    "FALLBACK_PLACEMENT": "Check the type-based report group",
    "UNKNOWN_TAX": "Choose a tax code",
    "BLANK_CODE": "Choose a saved account code",
    "DUPLICATE_CODE": "Check the duplicate source code",
}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def tool_result(value):
    if isinstance(value.get("result"), dict):
        value = value["result"]
    if value.get("isError"):
        raise ValueError("The input contains a Prosaic tool error.")
    if isinstance(value.get("structuredContent"), dict):
        return value["structuredContent"]
    if isinstance(value.get("content"), list):
        return json.loads(next(item["text"] for item in value["content"] if item["type"] == "text"))
    return value


def keyed_templates(analysis):
    return {f"t{index}": template for index, template in enumerate(analysis["templates"], 1)}


def proposal_requests(analysis, country):
    return {
        tab: {"country": country, "accounts": [
            {key: row[key] for key in ("code", "name", "type", "taxName", "reportCode", "description") if key in row}
            for row in template["accounts"]
        ]}
        for tab, template in keyed_templates(analysis).items()
    }


def build_review(analysis, decisions, proposals, country, workspace_id=None):
    tabs, rows = [], []
    for tab, template in keyed_templates(analysis).items():
        name = template["name"]
        tabs.append({"s": tab, "n": decisions.get("savedTemplateNames", {}).get(name, name), "country": country, "workspaceId": workspace_id})
        overrides = decisions.get("placement", {}).get(name, {})
        source = template["accounts"]
        unknown = set(overrides) - {account["code"] for account in source}
        if unknown:
            raise ValueError(f"{name}: placement decisions refer to missing codes {sorted(unknown)}.")
        if proposals is not None:
            result = tool_result(proposals[tab])
            data = result.get("data", result)
            proposed = data["accounts"]
            if data["country"] != country or len(proposed) != len(source):
                raise ValueError(f"{name}: the proposal does not match the country or account count.")
            exceptions = {row["row"]: row["reasons"] for row in data["exceptions"]["accounts"]}
        else:
            proposed = [None] * len(source)
            exceptions = {}
        for index, (account, proposal) in enumerate(zip(source, proposed), 1):
            code = account["code"]
            if proposal is None:
                proposal = {"code": code if re.fullmatch(r"[0-9]+(?:\.[0-9]+)*", code) else None}
                notes = ["Choose report placement and tax code"]
            else:
                expected = (index, code.strip() or None, account["name"].strip())
                if (proposal["row"], proposal["sourceCode"], proposal["name"]) != expected or proposal.get("isBank"):
                    raise ValueError(f"{name} row {index}: the proposal does not match the source account.")
                notes = [REVIEW_REASONS[reason] for reason in exceptions.get(index, []) if reason in REVIEW_REASONS]
            row = [tab, f"r{index}", proposal.get("code") or "", account["name"], proposal.get("taxCode"),
                   proposal.get("groupKey"), proposal.get("categoryKey"), code, "", proposal.get("systemRole"),
                   account.get("description") or None]
            patch = overrides.get(code, {})
            if set(patch) - PLACEMENT_FIELDS.keys():
                raise ValueError(f"{name} code {code}: unknown placement fields {sorted(set(patch) - PLACEMENT_FIELDS.keys())}.")
            for key, value in patch.items():
                row[PLACEMENT_FIELDS[key]] = value
            if "groupKey" in patch or "categoryKey" in patch:
                notes = [note for note in notes if "report group" not in note]
            if "taxCode" in patch:
                notes = [note for note in notes if note != "Choose a tax code"]
            if account.get("addedFrom") == "decision":
                notes.append("New account")
            if "name" in account.get("reviewedChanges", []) or code in decisions.get("rename", {}).get(name, {}):
                notes.append("Renamed account")
            if not row[5] and not any("report" in note for note in notes):
                notes.append("Choose a report group")
            if not row[4] and not any("tax" in note for note in notes):
                notes.append("Choose a tax code")
            row[8] = ". ".join(notes)
            rows.append(row)
    return tabs, rows


def review_taxonomy(data):
    """Convert live taxonomy to the grid format while preserving legal options."""
    return [
        {"k": group["key"], "n": group["name"], "t": group["accountType"], "o": group["allowGroupOnly"],
         "c": [[category["key"], category["name"]] for category in data["categories"]
               if category["status"] == "ACTIVE" and group["id"] in category["allowedGroupIds"]]}
        for group in data["groups"] if group["status"] == "ACTIVE" and group["isAssignable"]
    ]


def state_digest(value):
    blob = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def review_state(edits):
    return state_digest(sorted(edits, key=lambda edit: (edit["t"], edit["r"])))


def merge_review(rows, tabs, edits, approval):
    if not approval.get("approved") or approval.get("reviewState") != review_state(edits) or (
        approval.get("rowsState") != state_digest(rows) or approval.get("tabsState") != state_digest(tabs)
    ):
        raise ValueError("The artifact approval does not match these rows, tabs and edits.")
    tabs = {tab["s"] for tab in tabs}
    existing = {(row[0], row[1]): row for row in rows}
    positions = defaultdict(list)
    changes = {}
    for edit in edits:
        pair = (edit["t"], edit["r"])
        if pair[0] not in tabs or pair in changes or bool(edit.get("isNew")) == (pair in existing):
            raise ValueError(f"An artifact edit points to an invalid or duplicate row: {pair}.")
        changes[pair] = edit
        if edit.get("isNew"):
            positions[pair[0], edit.get("after") or "__top"].append(edit)
    for siblings in positions.values():
        siblings.sort(key=lambda item: -item.get("seq", 0))
    merged, seen = [], set()

    def add(row):
        pair = tuple(row[:2])
        if pair in seen:
            return
        seen.add(pair)
        edit = changes.get(pair, {})
        if not edit.get("rm"):
            out = row.copy()
            for key, column in ROW_FIELDS.items():
                if key in edit:
                    out[column] = edit[key]
            merged.append(out)
        for child in positions[pair]:
            add_new(child)

    def add_new(edit):
        add([edit["t"], edit["r"], "", "", None, None, None, "", "", None, None])

    for tab in dict.fromkeys(row[0] for row in rows):
        for edit in positions[tab, "__top"]:
            add_new(edit)
        for row in rows:
            if row[0] == tab:
                add(row)
    for edit in edits:
        if edit.get("isNew") and (edit["t"], edit["r"]) not in seen:
            add_new(edit)
    return merged



def build_handover(analysis, decisions, rows, verified, taxonomy):
    templates = keyed_templates(analysis)
    if set(verified) != set(templates):
        raise ValueError("Record a verified saved chart ID for each template.")
    approved = defaultdict(list)
    types = {"Asset": "Current Asset", "Liability": "Current Liability", "Revenue": "Revenue",
             "Expense": "Expense", "Equity": "Equity"}
    groups = {group["k"]: types[group["t"]] for group in taxonomy}
    for row in rows:
        tab, row_id, code, name, tax, group, _category = row[:7]
        template = templates[tab]
        if row_id.startswith("r"):
            source = template["accounts"][int(row_id[1:]) - 1]
        else:
            source = {}
        approved[template["name"]].append({
            "sourceCode": source.get("code"), "code": code, "name": name,
            "type": source.get("type", groups[group]), "taxName": tax,
            "reportCode": source.get("reportCode", ""), "description": row[10] or "",
        })
    if set(approved) != {template["name"] for template in templates.values()}:
        raise ValueError("Every verified template must contain accounts.")
    decisions["assign"] = {item["entity"]: item["template"] for item in analysis["entityReport"]}
    decisions["approvedAccounts"] = approved
    decisions["templateIds"] = {template["name"]: verified[tab] for tab, template in templates.items()}
    return decisions

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    requests = commands.add_parser("requests", help="Write one proposal tool argument file per template")
    requests.add_argument("analysis", type=Path)
    requests.add_argument("output", type=Path)
    requests.add_argument("--country", required=True, choices=("NZ", "AU"))
    review = commands.add_parser("review", help="Write rows.json and tabs.json for the review page")
    review.add_argument("analysis", type=Path)
    review.add_argument("decisions", type=Path)
    review.add_argument("output", type=Path)
    review.add_argument("--country", required=True, choices=("NZ", "AU"))
    review.add_argument("--proposals", type=Path, help="Directory containing t1.json, t2.json, etc. from Prosaic")
    review.add_argument("--taxonomy", type=Path, help="Saved list_report_categories result")
    review.add_argument("--workspace-id", help="Verify live taxonomy is for this workspace")
    merge = commands.add_parser("merge", help="Extract approved rows from the artifact data")
    merge.add_argument("review", type=Path)
    merge.add_argument("edits", type=Path)
    merge.add_argument("approval", type=Path)
    merge.add_argument("output", type=Path)
    handover = commands.add_parser("handover", help="Record the verified templates in the decisions file")
    handover.add_argument("analysis", type=Path)
    handover.add_argument("decisions", type=Path)
    handover.add_argument("rows", type=Path)
    handover.add_argument("verified", type=Path, help='Saved chart IDs by tab, such as {"t1": "..."}')
    handover.add_argument("taxonomy", type=Path, help="The taxonomy.json from the review folder")
    handover.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.command == "requests":
        args.output.mkdir(parents=True, exist_ok=True)
        for tab, payload in proposal_requests(read(args.analysis), args.country).items():
            write(args.output / (tab + ".json"), payload)
    elif args.command == "review":
        analysis, decisions = read(args.analysis), read(args.decisions)
        proposals = {tab: read(args.proposals / (tab + ".json"))
                     for tab in keyed_templates(analysis)} if args.proposals else None
        tabs, rows = build_review(analysis, decisions, proposals, args.country, args.workspace_id)
        args.output.mkdir(parents=True, exist_ok=True)
        if args.taxonomy:
            result = tool_result(read(args.taxonomy))
            taxonomy = result.get("data", result)
            if taxonomy["country"] != args.country or (
                args.workspace_id and taxonomy["workspaceId"] != args.workspace_id
            ):
                raise ValueError("The live taxonomy does not match the selected workspace.")
            write(args.output / "taxonomy.json", review_taxonomy(taxonomy))
        elif args.country == "AU":
            write(args.output / "taxonomy.json", [])
        write(args.output / "tabs.json", tabs)
        write(args.output / "rows.json", rows)
    elif args.command == "handover":
        write(args.output, build_handover(read(args.analysis), read(args.decisions), read(args.rows),
                                          read(args.verified), read(args.taxonomy)))
    elif args.command == "merge":
        rows = merge_review(read(args.review / "rows.json"), read(args.review / "tabs.json"),
                            read(args.edits), read(args.approval))
        write(args.output, rows)


if __name__ == "__main__":
    try:
        main()
    except (KeyError, ValueError, OSError) as error:
        raise SystemExit(str(error))

#!/usr/bin/env python3
"""Compare saved charts against parsed exports and write a private review plan."""
import argparse
import hashlib
import html
import json
import unicodedata
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

from read_xero_exports import (
    check_chart_template,
    code_map_check,
    read_code_map,
    read_json,
    saved_report_keys,
    template_accounts,
)


def account_name(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def name_pairs(chart, saved):
    by_name = defaultdict(list)
    for target in saved:
        by_name[account_name(target["name"])].append(target)
    counts = Counter(row["code"] for row in chart["accounts"])
    pairs = {}
    for row in chart["accounts"]:
        code = row["code"]
        if not code or counts[code] != 1 or row["type"].casefold() == "bank":
            continue
        candidates = by_name[account_name(row["name"])]
        same_code = [target for target in candidates if code in (target["code"], target["mappedCode"])]
        candidates = same_code or candidates
        if len(candidates) == 1:
            pairs[code] = candidates[0]["code"]
    return pairs


def assess(chart, proposal, saved, live_rows, code_map=None):
    # The saved-template checker accepts explicit pairs. Disable its
    # code-only fallback when comparing charts that may be unrelated.
    pairs = code_map["map"] if code_map else name_pairs(chart, saved)
    check = check_chart_template(
        chart, proposal, saved, None,
        {**(code_map or {}), "map": pairs, "tier": "xero-default"},
    )
    unresolved = [
        row for key in ("missing", "ambiguous", "expectedCustom", "expectedCheck") for row in check[key]
    ]
    linked = pairs.keys() - {row["code"] for row in unresolved}
    saved_by_code = {row["code"]: row for row in saved}
    conflicts = []
    for difference in check["placementDiffs"]:
        expected = difference["expected"]["groupKey"]
        actual = saved_report_keys(saved_by_code[difference["templateCode"]])[0]
        if actual and expected.partition(".")[0] != actual.partition(".")[0]:
            conflicts.append(difference["code"])
    conflicts = sorted(set(conflicts) | {row["code"] for row in check["wrongTemplate"]["accounts"]})

    chart_by_code = {row["code"]: row for row in chart["accounts"]}
    unmatched_live = [
        f"{row['key']} {row['name']}" for row in live_rows
        if row["code"] not in linked
        or row["code"] in conflicts
        or row["code"] not in chart_by_code
        or account_name(row["name"]) != account_name(chart_by_code[row["code"]]["name"])
    ]
    return {
        "matched": check["coverage"]["matched"],
        "accounts": check["coverage"]["xeroAccounts"],
        "liveExceptions": unmatched_live,
        "typeConflicts": conflicts,
        "missingRoles": check["missingRoles"],
        "placementDifferences": len(check["placementDiffs"]),
        "placementUnverified": len(check["placementUnverified"]),
        "taxDifferences": len(check["taxMismatches"]),
        "taxUnverified": len(check["taxUnverified"]),
        "ambiguous": len(check["ambiguous"]),
    }


def score(candidate):
    return (
        bool(candidate["typeConflicts"] or candidate["missingRoles"]),
        not candidate["reviewedCodeMap"],
        len(candidate["liveExceptions"]),
        -candidate["matched"],
        not candidate["preferred"],
        candidate["placementDifferences"] + candidate["taxDifferences"],
    )


def file_hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def plan_entity(entity, templates, country, folder):
    issues = []
    inputs = {}
    for key in ("chart", "proposal", "trial", "codeMap"):
        if entity.get(key):
            inputs[key] = folder / entity[key]
    trial = read_json(inputs["trial"]) if "trial" in inputs else None
    code_map = read_code_map(inputs["codeMap"]) if "codeMap" in inputs else None
    result = {
        "key": entity["key"], "name": entity["name"], "legalForm": entity.get("legalForm"),
        "balanceDate": trial["asAt"] if trial else None,
        "conversionDate": trial["suggestedConversionDate"] if trial else None,
        "inputHashes": {key: file_hash(path) for key, path in inputs.items()},
        "issues": issues, "candidates": [], "suggestedTemplateId": None,
    }
    if not result["legalForm"]:
        issues.append("Legal form needs confirmation")
    if not trial:
        issues.append("Trial balance missing")
    elif not trial["isBalanced"]:
        issues.append("Trial balance does not balance")
    if "chart" not in inputs or "proposal" not in inputs:
        issues.append("Chart export or read-only chart proposal missing")
        return result
    chart, proposal = read_json(inputs["chart"]), read_json(inputs["proposal"])
    if not chart["hasReportCodeColumn"]:
        issues.append("Chart export needs the Report Code column")
        return result
    if proposal.get("data", proposal)["country"] != country:
        raise ValueError("Chart proposal country differs from the destination")
    live_rows = [
        row for row in (trial["rows"] if trial else [])
        if not row["isBank"] and (Decimal(row["debit"]) or Decimal(row["credit"]))
    ]
    candidate_ids = entity.get("candidateTemplateIds")
    if candidate_ids is not None:
        if set(candidate_ids) - {item["id"] for item, _, _ in templates}:
            raise ValueError("An entity refers to a candidate missing from the template list")
        templates = [entry for entry in templates if entry[0]["id"] in candidate_ids]
    map_template_id = (code_map.get("template") or {}).get("id") if code_map else None
    if code_map and map_template_id not in {item["id"] for item, _, _ in templates}:
        issues.append("Code map template is missing from the candidate list")
    candidates = result["candidates"]
    for template, version, saved in templates:
        selected_map = code_map if map_template_id == template["id"] else None
        if selected_map:
            checked = code_map_check(selected_map, entity["name"], chart, saved, trial)
            if not checked["isTrusted"]:
                issues.append("Code map requires review: " + ", ".join(
                    checked["fallback"] or ["new source accounts"]
                ))
                selected_map = None
        candidates.append({
            "id": template["id"], "name": template["name"], "version": version,
            "preferred": template["id"] == entity.get("preferredTemplateId"),
            "reviewedCodeMap": selected_map is not None,
            **assess(chart, proposal, saved, live_rows, selected_map),
        })
    candidates.sort(key=lambda candidate: (score(candidate), candidate["id"]))
    if not candidates or score(candidates[0])[0] or not candidates[0]["matched"]:
        issues.append("No suitable saved template found")
    elif len(candidates) > 1 and score(candidates[0]) == score(candidates[1]):
        issues.append("Two or more saved templates fit equally well")
    else:
        result["suggestedTemplateId"] = candidates[0]["id"]
        if candidates[0]["liveExceptions"]:
            issues.append("Review unmatched accounts with balances")
    return result


def build_plan(manifest, folder):
    workspace = manifest["workspace"]
    if not workspace["id"] or workspace["country"] not in {"NZ", "AU"}:
        raise ValueError("A verified destination workspace and country are required")
    templates = []
    for template in manifest["templates"]:
        pages = [folder / path for path in template["pages"]]
        if not template["id"] or not pages or not read_json(pages[0])["templateUpdatedAt"]:
            raise ValueError("Every candidate needs a saved ID and versioned template pages")
        templates.append((template, read_json(pages[0])["templateUpdatedAt"], template_accounts(pages)))
    entities = manifest["entities"]
    for values in ([item["id"] for item, _, _ in templates], [record["key"] for record in entities]):
        if any(not value for value in values) or len(set(values)) != len(values):
            raise ValueError("Saved template IDs and entity keys must be distinct and nonempty")
    if not entities:
        raise ValueError("Supply at least one entity to plan")
    plan = {"version": 1, "workspace": workspace, "entities": [
        plan_entity(entity, templates, workspace["country"], folder) for entity in entities
    ]}
    plan["planId"] = hashlib.sha256(json.dumps(plan, sort_keys=True).encode()).hexdigest()
    return plan


def review_html(plan):
    def cell(value):
        return f"<td>{html.escape(str(value))}</td>"

    rows = []
    for entity in plan["entities"]:
        candidates = []
        for candidate in entity["candidates"]:
            mark = "Suggested · " if candidate["id"] == entity["suggestedTemplateId"] else ""
            report = (
                f"{mark}{candidate['name']} ({candidate['id']}) · "
                f"{candidate['matched']}/{candidate['accounts']} accounts linked · "
                f"{candidate['ambiguous']} ambiguous · "
                f"{candidate['placementDifferences']}/{candidate['placementUnverified']} report differences/unverified · "
                f"{candidate['taxDifferences']}/{candidate['taxUnverified']} tax differences/unverified"
            )
            for label, key in (("Balances to review", "liveExceptions"),
                               ("Type conflicts", "typeConflicts"), ("Missing roles", "missingRoles")):
                if candidate[key]:
                    report += f" · {label}: {', '.join(candidate[key])}"
            candidates.append(f"<li>{html.escape(report)}</li>")
        rows.append("<tr>" + cell(entity["key"]) + cell(entity["name"]) +
                    cell(entity["legalForm"] or "Pending") + cell(entity["balanceDate"] or "Pending") +
                    cell(entity["conversionDate"] or "Pending") +
                    "<td><ul>" + "".join(candidates) + "</ul></td>" +
                    cell(" · ".join(entity["issues"]) or "Review assignment") + "</tr>")
    workspace = html.escape(plan["workspace"]["name"])
    return (
        '<!doctype html><html lang="en"><meta charset="utf-8">'
        '<title>Review conversion assignments</title>'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<style>body{font:1rem system-ui;margin:2rem}table{border-collapse:collapse;width:100%}'
        'th,td{padding:.65rem;text-align:left;vertical-align:top;border-bottom:1px solid #aaa}'
        'ul{margin:0;padding-left:1.3rem}li+li{margin-top:.5rem}code{overflow-wrap:anywhere}</style>'
        f'<h1>Review conversion assignments</h1><p>Workspace: {workspace}</p>'
        f'<p>Plan <code>{html.escape(plan["planId"])}</code></p>'
        "<p>Use the entity keys to confirm assignments or request changes in chat.</p>"
        '<table><thead><tr><th>Key</th><th>Entity</th><th>Legal form</th><th>Balance date</th><th>Conversion date</th>'
        '<th>Saved templates</th><th>Review items</th></tr></thead><tbody>'
        + "".join(rows) + "</tbody></table></html>"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        plan = build_plan(read_json(args.manifest), args.manifest.parent)
        args.output.mkdir()
        (args.output / "plan.json").write_text(json.dumps(plan, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        (args.output / "index.html").write_text(review_html(plan), encoding="utf-8")
    except (ValueError, KeyError, TypeError, OSError) as error:
        parser.exit(1, f"{error}\n")
    print(f"Prepared {len(plan['entities'])} entity review rows")


if __name__ == "__main__":
    main()

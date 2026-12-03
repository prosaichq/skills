#!/usr/bin/env python3
"""Turn approved review-page rows into one create payload per template.

Usage: python3 -I rows_to_payloads.py ROWS.json OUTDIR --country NZ

Rows contain [tab, id, code, name, taxCode, groupKey, categoryKey,
xeroCode, reviewNote, systemRole?, description?].
"""

import argparse
import json
import re
import sys
from pathlib import Path

ACCOUNT_CODE = re.compile(r"[0-9]+(?:\.[0-9]+)*")
MAPPED_CODE = re.compile(r"[A-Za-z0-9./-]{1,10}")
REQUEST_LIMIT = 256 * 1024
REQUIRED_ROLES = {"ACCOUNTS_RECEIVABLE", "GST", "HISTORICAL_ADJUSTMENT", "RETAINED_EARNINGS", "ROUNDING"}
TAX_CODES = {
    "NZ": {"NZ_GST_15_INC", "NZ_GST_15_EXP", "NZ_GST_0_NONE", "NZ_GST_0_ZERO"},
    "AU": {"AU_GST_10_INC", "AU_GST_10_EXP", "AU_GST_0_NONE", "AU_GST_0_INPUT", "AU_GST_0_EXPORT"},
}


def create_request(name, workspace_id, accounts, tool="create_chart_template", request_id=1):
    body = {"jsonrpc": "2.0", "id": request_id, "method": "tools/call", "params": {
        "name": tool, "arguments": {"name": name, "expectedWorkspaceId": workspace_id, "accounts": accounts},
    }}
    envelope = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
    return envelope, len(envelope.encode("utf-8"))


def build_payloads(rows, country, taxonomy=None):
    templates = {}
    warnings = []
    groups = {group["k"]: group for group in taxonomy} if taxonomy is not None else None
    for row in rows:
        tab, row_id, code, name, tax_code, group, category, source_code, _note, *metadata = row
        location = f"{tab} row {row_id}"
        if not isinstance(code, str) or not ACCOUNT_CODE.fullmatch(code):
            raise ValueError(f"{location}: invalid Prosaic code {code!r}. Review the saved code before approval.")
        if not isinstance(tax_code, str) or tax_code not in TAX_CODES[country]:
            raise ValueError(f"{location} ({code}): choose an explicit {country} machine tax code.")
        if not isinstance(group, str) or not group.strip():
            raise ValueError(f"{location} ({code}): choose a report group.")
        if category is not None and (not isinstance(category, str) or not category.strip()):
            raise ValueError(f"{location} ({code}): choose a category key or explicit null.")
        if not isinstance(name, str) or not name.strip():
            raise ValueError(f"{location} ({code}): give the account a name.")
        if groups is not None:
            option = groups.get(group)
            if not option or (category is None and option["o"] is False) or (
                category is not None and category not in {item[0] for item in option["c"]}
            ):
                raise ValueError(f"{location} ({code}): category {category!r} is unavailable in {group!r}.")
        accounts, saved_codes, replacements = templates.setdefault(tab, ([], set(), {}))
        if code in saved_codes:
            raise ValueError(f"{location}: Prosaic code {code} used twice.")
        saved_codes.add(code)
        account = {
            "code": code,
            "name": name,
            "isIncluded": True,
            "groupKey": group,
            "categoryKey": category,
            "taxCode": tax_code,
        }
        if source_code and source_code != code:
            if source_code in replacements:
                raise ValueError(f"{location}: Xero code {source_code!r} has multiple replacements.")
            replacements[source_code] = code
            if MAPPED_CODE.fullmatch(source_code):
                account["mappedCode"] = source_code
            else:
                warnings.append(f"{location}: keep Xero code {source_code!r} in the code map only. It does not fit mappedCode.")
        if metadata and metadata[0]:
            account["systemRole"] = metadata[0]
        if len(metadata) > 1 and metadata[1]:
            account["description"] = metadata[1]
        accounts.append(account)
    if groups is not None:
        for tab, (accounts, _, _) in templates.items():
            roles = [row["systemRole"] for row in accounts if "systemRole" in row]
            missing = REQUIRED_ROLES - set(roles)
            if missing:
                raise ValueError(f"{tab}: missing required system roles {', '.join(sorted(missing))}.")
            if len(roles) != len(set(roles)):
                raise ValueError(f"{tab}: a system role was assigned to more than one account.")
    return templates, warnings


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("rows", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--country", choices=TAX_CODES, required=True)
    parser.add_argument("--review-dir", type=Path, help="Read tabs and live taxonomy; write full request files")
    parser.add_argument("--workspace-id", help="Verified destination workspace")
    args = parser.parse_args()

    try:
        if bool(args.review_dir) != bool(args.workspace_id):
            raise ValueError("Supply --review-dir and --workspace-id together to generate save requests.")
        names, taxonomy = {}, None
        if args.review_dir:
            tabs = json.loads((args.review_dir / "tabs.json").read_text(encoding="utf-8"))
            if any(tab.get("workspaceId") != args.workspace_id or tab.get("country") != args.country for tab in tabs):
                raise ValueError("The review was generated for a different workspace or country.")
            names = {tab["s"]: tab["n"] for tab in tabs}
            if len(names) != len(tabs) or len({name.strip().casefold() for name in names.values()}) != len(tabs):
                raise ValueError("Choose a distinct name for each template.")
            taxonomy = json.loads((args.review_dir / "taxonomy.json").read_text(encoding="utf-8"))
        templates, warnings = build_payloads(json.loads(args.rows.read_text(encoding="utf-8")), args.country, taxonomy)
        if names and names.keys() != templates.keys():
            raise ValueError("Every reviewed template must have at least one included account.")
        requests = {tab: create_request(name, args.workspace_id, templates[tab][0]) for tab, name in names.items()}
        for tab, (_, size) in requests.items():
            if size > REQUEST_LIMIT:
                raise ValueError(f"{tab}: full MCP request is {size:,} bytes, above the {REQUEST_LIMIT:,}-byte limit.")
    except (ValueError, OSError) as error:
        raise SystemExit(str(error)) from error

    args.output.mkdir(parents=True, exist_ok=True)
    for warning in warnings:
        print(warning, file=sys.stderr)
    for tab, (accounts, _saved_codes, replacements) in templates.items():
        payload = json.dumps(accounts, ensure_ascii=False, separators=(",", ":"))
        (args.output / f"{tab}.create.json").write_text(payload, encoding="utf-8")
        (args.output / f"{tab}.codes.json").write_text(json.dumps(replacements, indent=2), encoding="utf-8")
        if tab in requests:
            request, size = requests[tab]
            (args.output / f"{tab}.request.json").write_text(request, encoding="utf-8")
            (args.output / f"{tab}.arguments.json").write_text(
                json.dumps(json.loads(request)["params"]["arguments"], ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            print(f"{tab}: {len(accounts)} accounts, {size:,} bytes in the full MCP request")
        else:
            print(f"{tab}: {len(accounts)} accounts, {len(payload.encode('utf-8')):,} bytes before the tool wrapper")


if __name__ == "__main__":
    main()

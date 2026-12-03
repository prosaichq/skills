#!/usr/bin/env python3
"""Compare a submitted create account array against a full editable or paginated tool result."""
import argparse
import json
from pathlib import Path

FIELDS = ("name", "taxCode", "groupKey", "categoryKey", "mappedCode", "systemRole", "description")


def unwrap(result):
    if isinstance(result.get("result"), dict):
        result = result["result"]
    if result.get("isError"):
        raise ValueError("The input contains a Prosaic tool error.")
    if isinstance(result.get("structuredContent"), dict):
        return result["structuredContent"]
    if isinstance(result.get("content"), list):
        return json.loads(next(item["text"] for item in result["content"] if item["type"] == "text"))
    return result


def saved_accounts(results):
    parts = [unwrap(result) for result in results]
    editable = parts[0].get("editable")
    if editable is not None:
        return editable["accounts"]
    rows = []
    expected = None
    version = parts[0].get("templateUpdatedAt")
    for index, part in enumerate(parts, 1):
        pagination = part["pagination"]
        total = pagination["totalCount"]
        if pagination["currentPage"] != index or (expected is not None and total != expected) or (
            part.get("templateUpdatedAt") != version
        ):
            raise ValueError("Supply all pages in order for the same template.")
        expected = total
        rows.extend({
            **row, "taxCode": row["taxCodeValue"], "groupKey": row["reportGroupKey"],
            "categoryKey": row["reportCategoryKey"],
        } for row in part["data"])
    if len(rows) != expected:
        raise ValueError(f"Read {len(rows)} accounts, expected {expected}. Supply all pages.")
    return rows


def by_code(rows):
    index = {row["code"]: row for row in rows}
    if len(index) != len(rows):
        raise ValueError("A result contains duplicate account codes.")
    return index


def compare(sent, saved):
    sent_by_code, saved_by_code = by_code(sent), by_code(saved)
    missing = sorted(sent_by_code.keys() - saved_by_code.keys())
    unexpected = sorted(saved_by_code.keys() - sent_by_code.keys())
    changed = {}
    for code in sorted(sent_by_code.keys() & saved_by_code.keys()):
        before, after = sent_by_code[code], saved_by_code[code]
        diff = {field: [before.get(field), after.get(field)] for field in FIELDS
                if before.get(field) != after.get(field)}
        if diff:
            changed[code] = diff
    return {"sent": len(sent), "saved": len(saved), "mismatches": len(changed) + len(missing),
            "unexpected": len(unexpected), "missingCodes": missing, "unexpectedCodes": unexpected,
            "changed": changed}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("saved", type=Path, nargs="+", help="One editable result or all regular pages in order")
    parser.add_argument("sent", type=Path, help="The exact .create.json account array submitted")
    args = parser.parse_args()
    try:
        results = [json.loads(path.read_text(encoding="utf-8")) for path in args.saved]
        result = compare(json.loads(args.sent.read_text(encoding="utf-8")), saved_accounts(results))
    except (KeyError, ValueError, OSError) as error:
        raise SystemExit(str(error))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return int(bool(result["mismatches"] or result["unexpected"]))


if __name__ == "__main__":
    raise SystemExit(main())

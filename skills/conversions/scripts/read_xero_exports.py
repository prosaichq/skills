#!/usr/bin/env python3
"""Read Xero exports, check chart templates and ledgers, and prepare journals and comparisons."""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path
import re
import sys
from zipfile import BadZipFile


CENT = Decimal("0.01")
ZERO = Decimal("0.00")
PROFIT_AND_LOSS = {
    "sales", "revenue", "other income", "direct costs", "cost of sales",
    "expense", "expenses", "overhead", "depreciation",
}
REQUIRED_TEMPLATE_ROLES = {
    "GST", "ACCOUNTS_RECEIVABLE", "RETAINED_EARNINGS", "HISTORICAL_ADJUSTMENT", "ROUNDING",
}


def text(value):
    return "" if value is None else str(value).strip()


def label(value):
    return re.sub(r"[^a-z0-9]", "", text(value).lower())


def money(value, context):
    raw = text(value).replace(",", "")
    if raw in ("", "-", "–"):
        return ZERO
    if raw.startswith("(") and raw.endswith(")"):
        raw = "-" + raw[1:-1]
    try:
        amount = Decimal(raw)
        rounded = amount.quantize(CENT)
        if not amount.is_finite() or amount != rounded:
            raise ValueError(f"{context}: expected a finite amount to the cent")
        return rounded if rounded else ZERO
    except InvalidOperation as error:
        raise ValueError(f"{context}: invalid amount") from error


def day(value):
    if isinstance(value, datetime):
        return value.date()
    raw = re.sub(r"^as\s+(?:at|of)\s*:?\s*", "", text(value), flags=re.I)
    for pattern in ("%Y-%m-%d", "%d/%m/%Y", "%d %B %Y", "%d %b %Y"):
        try:
            return datetime.strptime(raw, pattern).date()
        except ValueError:
            pass
    raise ValueError(f"Unrecognised date: {raw!r}")


def side_amounts(net):
    return max(net, ZERO), max(-net, ZERO)


def split_amounts(debit, credit, context):
    debit, credit = money(debit, context), money(credit, context)
    if debit < ZERO or credit < ZERO:
        raise ValueError(f"{context}: split debit and credit amounts must be unsigned")
    return debit, credit


def totals(rows):
    return {
        side: format(sum((money(row[side], side) for row in rows), ZERO), "f")
        for side in ("debit", "credit")
    }


def account_code(cell, row_number):
    """Preserve text codes and Excel's simple leading-zero formats."""
    value = cell.value
    if isinstance(value, str) or value is None:
        return text(value)
    if isinstance(value, int) and not isinstance(value, bool):
        fmt = cell.number_format or ""
        return str(value).zfill(len(fmt)) if re.fullmatch(r"0+", fmt) else str(value)
    raise ValueError(f"Row {row_number}: export account codes as text")


def comparative_columns(headers, used):
    """Find Xero's comparison columns: one signed column per earlier date, headed by that date."""
    found = []
    for index, header in enumerate(headers):
        if index in used or not text(header):
            continue
        try:
            found.append((index, day(header)))
        except ValueError:
            continue
    return found


def summarise_trial(rows, as_at):
    total = totals(rows)
    profit_rows = [row for row in rows if row["type"].casefold() in PROFIT_AND_LOSS]
    profit = sum((Decimal(r["credit"]) - Decimal(r["debit"]) for r in profit_rows), ZERO)
    return {
        "asAt": as_at.isoformat(), "rows": rows, "totals": total, "isBalanced": total["debit"] == total["credit"],
        "hasProfitAndLoss": bool(profit_rows), "yearToDateResult": format(profit, "f"),
    }


def trial_balance(path, credit_positive):
    from openpyxl import load_workbook

    workbook = load_workbook(path, read_only=True, data_only=True, keep_links=False)
    try:
        sheets = [sheet for sheet in workbook if label(sheet.title) == "trialbalance"]
        if not sheets and len(workbook.sheetnames) == 1:
            sheets = [workbook.active]
        if len(sheets) != 1:
            raise ValueError("Supply a workbook with one Trial Balance sheet")
        lines = iter(sheets[0].iter_rows())
        as_at = None
        for row_number, cells in enumerate(lines, 1):
            raw_headers = [cell.value for cell in cells]
            headers = [label(value) for value in raw_headers]
            for cell in cells:
                if re.match(r"^as\s+(?:at|of)\b", text(cell.value), re.I):
                    as_at = day(cell.value)
            if "accountcode" in headers or ("code" in headers and "account" in headers):
                break
        else:
            raise ValueError("No Account Code header found in Trial Balance")
        if as_at is None:
            raise ValueError("Trial Balance has no As at date")

        def column(names, required=True):
            indices = [i for i, header in enumerate(headers) if header in names]
            if len(indices) > 1 or (required and not indices):
                raise ValueError(f"Expected one column for {', '.join(names)}")
            return indices[0] if indices else None

        code_column = column(("accountcode", "code"))
        name_column = column(("account", "accountname", "name"))
        type_column = column(("accounttype", "type"))
        debit_column = column(("debit", "debityeartodate", "debitbalance"), False)
        credit_column = column(("credit", "credityeartodate", "creditbalance"), False)
        balance_column = column(
            ("balance", "yeartodate", "balanceyeartodate", "netbalance", "signedbalance"),
            False,
        )
        data_columns = {code_column, name_column, type_column}
        used = data_columns | {i for i in (debit_column, credit_column, balance_column) if i is not None}
        comparatives = comparative_columns(raw_headers, used)
        if len({when for _, when in comparatives}) != len(comparatives):
            raise ValueError("Comparison columns repeat a date")
        if any(when >= as_at for _, when in comparatives):
            raise ValueError("Comparison columns must be dated before the As at date")
        data_columns.update(index for index, _ in comparatives)
        if debit_column is not None and credit_column is not None and balance_column is None:
            layout = "split"
            data_columns.update((debit_column, credit_column))
            if credit_positive and not comparatives:
                raise ValueError("--credit-positive applies only to a signed column")
        elif balance_column is not None and debit_column is None and credit_column is None:
            layout = "signed"
            data_columns.add(balance_column)
        else:
            raise ValueError("Use a single period with debit/credit columns or one signed balance column")
        allowed_notes = {"", "fx", "note", "notes", "currency"}
        if any(header not in allowed_notes for i, header in enumerate(headers) if i not in data_columns):
            raise ValueError("Extra columns detected. Export the Trial Balance with only dated comparison columns")

        rows, fx_rates, currency = [], [], None
        in_footer = False
        rate_date = None
        for row_number, cells in enumerate(lines, row_number + 1):
            values = [cell.value for cell in cells]
            if not any(text(value) for value in values):
                continue
            first = text(values[0])
            if label(first) in {"total", "totals", "grandtotal"} or first.startswith("[FX]"):
                in_footer = True
            if in_footer:
                base = re.search(r"convert(?:ed)?\s+(?:foreign currency\s+)?(?:into|to)\s+([A-Z]{3})", first)
                if base:
                    currency = base[1]
                try:
                    rate_date = day(first).isoformat()
                except ValueError:
                    pass
                rate = re.match(r"^(\d+(?:\.\d+)?)\s+([A-Z]{3})\b", first)
                if rate:
                    fx_rates.append({"date": rate_date, "currency": rate[2], "rate": rate[1]})
                continue

            code = account_code(cells[code_column], row_number)
            name, account_type = text(values[name_column]), text(values[type_column])
            if label(name) in {"total", "totals", "grandtotal"} and not account_type:
                in_footer = True
                continue
            if not name or not account_type:
                raise ValueError(f"Row {row_number}: missing account name or type")
            context = f"Trial Balance row {row_number}"
            if layout == "split":
                debit, credit = split_amounts(values[debit_column], values[credit_column], context)
            else:
                net = money(values[balance_column], context)
                debit, credit = side_amounts(-net if credit_positive else net)
            earlier = {}
            for index, when in comparatives:
                net = money(values[index], f"{context}, {when.isoformat()}")
                earlier[when] = side_amounts(-net if credit_positive else net)
            rows.append({
                "row": row_number, "code": code, "name": name, "type": account_type,
                "debit": format(debit, "f"), "credit": format(credit, "f"),
                "isBank": account_type.casefold() == "bank",
                "isFx": any("[FX]" in text(value).upper() for value in values),
                "earlier": earlier,
            })
    finally:
        workbook.close()

    if not rows:
        raise ValueError("Trial Balance has no account rows")
    counts = Counter(row["code"] for row in rows)
    reserved = set(counts)
    for row in rows:
        code = row["code"]
        if code and counts[code] == 1:
            row["key"] = code
        else:
            key = f"@row-{row['row']}"
            while key in reserved:
                key = "@" + key
            row["key"] = key
            reserved.add(key)
    periods = []
    for _, when in sorted(comparatives, key=lambda item: item[1]):
        period_rows = []
        for row in rows:
            debit, credit = row["earlier"][when]
            period_rows.append({key: row[key] for key in ("row", "key", "code", "name", "type", "isBank", "isFx")}
                               | {"debit": format(debit, "f"), "credit": format(credit, "f")})
        periods.append(summarise_trial(period_rows, when))
    for row in rows:
        del row["earlier"]
    latest = summarise_trial(rows, as_at)
    result = {
        **latest, "suggestedConversionDate": (as_at + timedelta(days=1)).isoformat(),
        "layout": layout, "signedConvention": ("credit-positive" if credit_positive else "debit-positive")
        if layout == "signed" or comparatives else None,
        "bankRows": [row["key"] for row in rows if row["isBank"]],
        "fxRows": [row["key"] for row in rows if row["isFx"]],
        "fxRates": fx_rates, "reportCurrency": currency,
    }
    if periods:
        result["periods"] = [
            {key: period[key] for key in ("asAt", "rows", "totals", "isBalanced", "yearToDateResult")}
            for period in [*periods, latest]]
    return result


def csv_rows(path, columns):
    """Read an export by named columns, keeping account codes as strings."""
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        headers = {label(name): name for name in reader.fieldnames or []}
        selected = {}
        for field, (aliases, required) in columns.items():
            matches = [headers[alias] for alias in aliases if alias in headers]
            if not matches and required:
                raise ValueError(f"{path.name}: missing {field} column")
            if matches:
                selected[field] = matches[0]
        records = [
            {field: text(row.get(header)) for field, header in selected.items()}
            for row in reader
        ]
    return selected, records


def chart(path):
    selected, records = csv_rows(path, {
        "code": (("code", "accountcode"), True),
        "reportCode": (("reportcode", "reportingcode"), False),
        "name": (("name", "accountname"), True),
        "type": (("type", "accounttype"), True),
        "taxName": (("taxcode", "taxname", "taxrate"), False),
        "description": (("description",), False),
    })
    accounts = [row for row in records if any(row.values())]
    if not accounts or any(not row["name"] or not row["type"] for row in accounts):
        raise ValueError("Supply a non-empty chart export with an account name and type on every row")
    counts = Counter(row["code"] for row in accounts if row["code"])
    return {
        "hasReportCodeColumn": "reportCode" in selected,
        "accounts": accounts,
        "countsByType": dict(Counter(row["type"] for row in accounts)),
        "bankRows": [i for i, row in enumerate(accounts, 1) if row["type"].casefold() == "bank"],
        "blankCodeRows": [i for i, row in enumerate(accounts, 1) if not row["code"]],
        "nonNumericCodeRows": [
            i for i, row in enumerate(accounts, 1)
            if row["code"] and not re.fullmatch(r"[0-9.]+", row["code"])
        ],
        "duplicateCodes": sorted(code for code, count in counts.items() if count > 1),
        "blankReportCodeRows": [
            i for i, row in enumerate(accounts, 1) if not row.get("reportCode")
        ] if "reportCode" in selected else [],
    }


def register(path, as_at):
    fields = (
        "AssetName", "AssetNumber", "AssetStatus", "PurchaseDate", "PurchasePrice",
        "AssetType", "Description", "Book_DepreciationMethod", "Book_Rate",
        "Book_EffectiveLife", "Book_ResidualValue", "Book_CostLimit",
        "AccumulatedDepreciation", "DepreciationToDate", "Book_BookValue",
    )
    essential = {
        "AssetName", "AssetNumber", "AssetStatus", "PurchaseDate", "PurchasePrice",
        "AssetType", "Book_DepreciationMethod", "AccumulatedDepreciation", "DepreciationToDate",
    }
    _, records = csv_rows(path, {field: ((label(field),), field in essential) for field in fields})
    included, excluded, warnings = [], [], []
    types = defaultdict(set)
    cost = accumulated = opening_value = ZERO
    valid_methods = {"straight line", "diminishing value", "no depreciation", "none"}
    for i, row in enumerate(records, 1):
        if not any(row.values()):
            continue
        context = f"Register row {i}"
        date_bought = day(row["PurchaseDate"]) if row["PurchaseDate"] else None
        if date_bought:
            row["PurchaseDate"] = date_bought.isoformat()
        depreciated_to = day(row["DepreciationToDate"]) if row["DepreciationToDate"] else None
        if depreciated_to:
            row["DepreciationToDate"] = depreciated_to.isoformat()
        status = row["AssetStatus"].casefold()
        reasons = []
        if status != "registered":
            reasons.append(row["AssetStatus"] or "Missing status")
        if date_bought and date_bought > as_at:
            reasons.append("Purchased after balance date")
        if reasons:
            excluded.append({"row": i, "reasons": reasons, **row})
            continue
        issues = []
        method = row["Book_DepreciationMethod"].casefold()
        if method in {"full depreciation at purchase", "full depreciation", "full"}:
            issues.append("Fully depreciated at purchase is unsupported")
        elif method not in valid_methods:
            issues.append("Unknown or unsupported depreciation method")
        if method not in {"none", "no depreciation"} and depreciated_to != as_at:
            issues.append("DepreciationToDate differs from the balance date")
        if not date_bought or any(not row[field] for field in ("AssetNumber", "AssetType", "PurchasePrice")):
            issues.append("Missing purchase date, asset number, asset type or cost")
        original = money(row["PurchasePrice"], context)
        claimed = money(row["AccumulatedDepreciation"], context)
        opening = original - claimed
        if row.get("Book_BookValue") and money(row["Book_BookValue"], context) != opening:
            issues.append("Exported book value differs from cost less accumulated depreciation")
        life = row.get("Book_EffectiveLife", "")
        rate = row.get("Book_Rate", "")
        if life:
            years = Decimal(life)
            if not years.is_finite() or years != years.to_integral_value():
                issues.append("Fractional or invalid useful life")
        if method in {"straight line", "diminishing value"} and bool(rate) == bool(life):
            issues.append("Expected exactly one depreciation rate or useful life")
        if row.get("Book_CostLimit") and money(row["Book_CostLimit"], context):
            issues.append("Cost limit needs review before import")
        if original < ZERO or claimed < ZERO or opening < ZERO:
            issues.append("Invalid cost or accumulated depreciation")
        if issues:
            warnings.append({"row": i, "assetNumber": row["AssetNumber"], "issues": issues})
        types[row["AssetType"]].add((row["Book_DepreciationMethod"], rate, life))
        included.append({"row": i, **row, "openingValue": format(opening, "f")})
        cost += original
        accumulated += claimed
        opening_value += opening
    return {
        "asAt": as_at.isoformat(), "rows": included, "excluded": excluded, "warnings": warnings,
        "assetTypes": [
            {"name": name, "settings": [{"method": method, "rate": rate, "life": life}
                                        for method, rate, life in sorted(settings)]}
            for name, settings in sorted(types.items())
        ],
        "totals": {
            "cost": format(cost, "f"), "accumulatedDepreciation": format(accumulated, "f"),
            "openingValue": format(opening_value, "f"),
        },
    }


def read_json(path):
    with path.open(encoding="utf-8") as handle:
        return json.load(handle, parse_float=Decimal)


def template_accounts(paths):
    pages = [read_json(path) for path in paths]
    version = pages[0]["templateUpdatedAt"]
    if any(page["templateUpdatedAt"] != version for page in pages):
        raise ValueError("Read all pages again from the same template version")
    pagination = [page["pagination"] for page in pages]
    expected = pagination[0]
    accounts = [row for page in pages for row in page["data"]]
    page_numbers = range(1, max(1, expected["totalPages"]) + 1)
    if (
        sorted(p["currentPage"] for p in pagination) != list(page_numbers)
        or len(accounts) != expected["totalCount"]
        or any(p[key] != expected[key] for p in pagination
               for key in ("pageSize", "totalPages", "totalCount"))
    ):
        raise ValueError("Supply all template pages once, using the same page size")
    return [row for row in accounts if row.get("isIncluded") is not False]


def saved_report_keys(row):
    if "reportGroupKey" in row:
        return row["reportGroupKey"], row["reportCategoryKey"]
    return ((row["reportGroup"] or {}).get("key"), (row["reportCategory"] or {}).get("key"))


def read_code_map(path):
    """Read a code map file written by the chart template skill (format version 1)."""
    code_map = read_json(path)
    if not isinstance(code_map, dict) or code_map.get("version") != 1 or not isinstance(code_map.get("map"), dict):
        raise ValueError("The code map must be a version 1 file with a map object")
    return code_map


def is_equity(kind):
    return label(kind) == "equity"


def is_liability(kind):
    return "liabilit" in label(kind)


def check_chart_template(chart_export, proposal_result, saved, mappings_result, code_map=None):
    """Compare the complete Xero chart with one saved Charts V2 template.

    With a code map, prefer explicit pairs and leave Xero-default gaps for review."""
    if not chart_export["hasReportCodeColumn"]:
        raise ValueError("Supply a Chart of Accounts export with the Report Code column")
    source_rows = chart_export["accounts"]
    proposal = proposal_result.get("data", proposal_result)
    proposals = proposal["accounts"]
    if not source_rows or len(source_rows) != len(proposals):
        raise ValueError("The proposal does not match the chart export")
    lookup = {}
    if mappings_result is not None:
        mappings = mappings_result.get("data", mappings_result)
        if mappings["country"] != proposal["country"]:
            raise ValueError("Use report mappings from the same country as the chart proposal")
        lookup = mappings["mappings"]

    by_code, by_alias = defaultdict(list), defaultdict(list)
    for index, account in enumerate(saved):
        by_code[account["code"]].append(index)
        if account["mappedCode"]:
            by_alias[account["mappedCode"]].append(index)
    handover = code_map or {}
    mapping = handover.get("map", {})
    reserved_targets = set(mapping.values())
    custom_codes = {item["code"] for item in handover.get("custom", [])}
    check_codes = {item["code"] for item in handover.get("check", [])}
    review_codes = custom_codes | check_codes
    allow_code_fallback = handover.get("tier") != "xero-default"
    matches, banks = [], 0
    for number, (row, proposed) in enumerate(zip(source_rows, proposals), 1):
        code = row["code"]
        if (proposed["row"], proposed["sourceCode"] or "", proposed["name"]) != (
            number, code, row["name"]
        ):
            raise ValueError(f"Row {number}: the proposal does not match the chart export")
        if row["type"].casefold() == "bank":
            banks += 1
            continue
        candidates = []
        if code and code in mapping:
            candidates = by_code.get(mapping[code], [])
        elif code and allow_code_fallback and code not in review_codes:
            candidates = [
                index for index in (by_code.get(code) or by_alias.get(code, []))
                if saved[index]["code"] not in reserved_targets
            ]
        matches.append((row, proposed, candidates))

    source_counts = Counter(row["code"] for row, _, _ in matches)
    claims = Counter(index for _, _, candidates in matches for index in candidates)
    result = {
        "coverage": {"xeroAccounts": len(matches), "matched": 0, "bankRowsSkipped": banks},
        "missing": [], "ambiguous": [], "expectedCustom": [], "expectedCheck": [],
        "extra": [
            {"code": row["code"], "name": row["name"]}
            for index, row in enumerate(saved)
            if index not in claims and not row["systemRole"] and not row.get("isSystem")
        ],
        "placementDiffs": [], "placementUnverified": [],
        "taxMismatches": [], "taxUnverified": [],
        "missingRoles": sorted(REQUIRED_TEMPLATE_ROLES - {row["systemRole"] for row in saved}),
    }
    result["codeMapUsed"] = bool(code_map)
    owner_mismatches = []
    for row, proposed, candidates in matches:
        code = row["code"]
        source = {"row": proposed["row"], "code": code, "name": row["name"]}
        if (len(candidates) > 1 or (code and source_counts[code] > 1)
                or any(claims[i] > 1 for i in candidates)):
            result["ambiguous"].append({**source, "templateCodes": [saved[i]["code"] for i in candidates]})
            continue
        if not candidates:
            if code in mapping:
                result["missing"].append({**source, "expectedTemplateCode": mapping[code]})
            elif code in custom_codes:
                result["expectedCustom"].append(source)
            elif code in check_codes:
                result["expectedCheck"].append(source)
            else:
                result["missing"].append(source)
            continue

        result["coverage"]["matched"] += 1
        template = saved[candidates[0]]
        match = {**source, "templateCode": template["code"]}
        template_group = (saved_report_keys(template)[0] or "")
        if ((is_equity(row["type"]) and template_group.startswith("lia"))
                or (is_liability(row["type"]) and template_group.startswith("equ"))):
            owner_mismatches.append({**match, "xeroType": row["type"], "templateGroup": template_group})
        tax = {**match, "xeroTax": row.get("taxName"),
               "expected": proposed["taxCode"], "template": template["taxCodeValue"]}
        if not tax["expected"]:
            result["taxUnverified"].append(tax)
        elif tax["expected"] != tax["template"]:
            result["taxMismatches"].append(tax)

        report_code = row.get("reportCode", "")
        report_mapping = lookup.get(report_code.upper())
        placement = report_mapping or proposed
        group, category = saved_report_keys(template)
        report = {
            **match, "xeroReportCode": report_code or None,
            "expected": {"groupKey": placement["groupKey"], "categoryKey": placement["categoryKey"]},
            "template": {"groupKey": group, "categoryKey": category},
            "source": "reportCode" if report_mapping else proposed["source"],
        }
        if report["source"] in {"fallback", "none"}:
            result["placementUnverified"].append(report)
        if placement["groupKey"] and report["expected"] != report["template"]:
            result["placementDiffs"].append(report)
    result["wrongTemplate"] = {
        "stop": len(owner_mismatches) >= 3, "rule": "3 or more matched accounts are equity on one side and a liability on the other",
        "accounts": owner_mismatches}
    return result


def chart_accounts(paths):
    """Read saved list_chart_accounts results: every page once, with or without the data wrapper."""
    pages = [read_json(path) for path in paths]
    if not pages or any(not isinstance(page, dict) or "pagination" not in page for page in pages):
        raise ValueError("Supply saved list_chart_accounts pages with pagination")
    pagination = [page["pagination"] for page in pages]
    expected = pagination[0]
    accounts, seen = [], set()
    row_count = 0
    for page in pages:
        rows = page.get("data", page.get("accounts", []))
        if isinstance(rows, dict):
            rows = rows.get("accounts", [])
        row_count += len(rows)
        for row in rows:
            identity = row.get("id") or row["code"]
            if identity not in seen:
                seen.add(identity)
                accounts.append(row)
    if not accounts:
        raise ValueError("Supply the saved chart accounts")
    page_numbers = range(1, max(1, expected["totalPages"]) + 1)
    if (
        sorted(p["currentPage"] for p in pagination) != list(page_numbers)
        or row_count != expected["totalCount"]
        or any(p[key] != expected[key] for p in pagination
               for key in ("pageSize", "totalPages", "totalCount"))
    ):
        raise ValueError("Supply all chart account pages once, using the same page size")
    return accounts


def match_accounts(trials, ledger, saved):
    """Match the accounts that carry a balance or movement to a standard chart.

    Sources are Trial Balance rows and, optionally, General Ledger Detail accounts. Accounts with no
    balance are never in a Trial Balance export, so the client's unused accounts drop out here.
    Matching tries the exact code, then a unique mappedCode. A unique exact name is a suggestion only."""
    if not trials:
        raise ValueError("Supply at least one Trial Balance")
    by_code, by_alias, by_name = defaultdict(list), defaultdict(list), defaultdict(list)
    for index, account in enumerate(saved):
        by_code[account["code"]].append(index)
        if account.get("mappedCode"):
            by_alias[account["mappedCode"]].append(index)
        by_name[label(account["name"])].append(index)

    sources, banks = {}, {}
    multi = len(trials) > 1
    for trial in trials:
        as_at = trial.get("asAt", "")
        for row in trial["rows"]:
            raw_key = row["key"]
            # @row-N keys are only unique within one export; qualify them across trials.
            key = f"{as_at}:{raw_key}" if multi and raw_key.startswith("@") else raw_key
            if row["type"].casefold() == "bank" or not row["code"]:
                # Deduped by name for bank setup; keep the export row key for per-trial mappings.
                banks.setdefault(label(row["name"]), {"key": raw_key, "name": row["name"]})
                continue
            source = sources.setdefault(row["code"], {
                "code": row["code"], "name": row["name"], "type": row["type"], "keys": [], "inLedgerOnly": False})
            if key not in source["keys"]:
                source["keys"].append(key)
    for line in ledger or []:
        if line["type"].casefold() == "bank" or not line["code"]:
            continue
        sources.setdefault(line["code"], {
            "code": line["code"], "name": line["name"], "type": line["type"], "keys": [], "inLedgerOnly": True})

    claims = Counter()
    candidates = {}
    for code, source in sources.items():
        found = by_code.get(code) or by_alias.get(code, [])
        candidates[code] = found
        if len(found) == 1:
            claims[found[0]] += 1

    result = {
        "coverage": {"accountsWithBalances": len(sources), "matched": 0, "bankRowsSkipped": len(banks)},
        "mappingSeed": {}, "matches": [], "suggested": [], "unmatched": [], "ambiguous": [],
        "bankRows": list(banks.values()),
        "missingRoles": sorted(REQUIRED_TEMPLATE_ROLES - {row.get("systemRole") for row in saved}),
    }
    owner_mismatches = []
    for code, source in sources.items():
        found = candidates[code]
        entry = {"code": code, "name": source["name"], "type": source["type"],
                 "inLedgerOnly": source["inLedgerOnly"]}
        if len(found) > 1 or (found and claims[found[0]] > 1):
            result["ambiguous"].append({**entry, "templateCodes": sorted(saved[i]["code"] for i in found)})
            continue
        if not found:
            named = by_name.get(label(source["name"]), [])
            if len(named) == 1 and claims[named[0]] == 0:
                result["suggested"].append({**entry, "templateCode": saved[named[0]]["code"], "basis": "name"})
            else:
                result["unmatched"].append(entry)
            continue
        template = saved[found[0]]
        result["coverage"]["matched"] += 1
        match = {**entry, "templateCode": template["code"], "templateName": template["name"],
                 "basis": "code" if template["code"] == code else "mappedCode"}
        result["matches"].append(match)
        for key in source["keys"]:
            result["mappingSeed"][key] = template["code"]
        group = saved_report_keys(template)[0] if (
            "reportGroupKey" in template or "reportGroup" in template) else None
        group = group or ""
        if ((is_equity(source["type"]) and group.startswith("lia"))
                or (is_liability(source["type"]) and group.startswith("equ"))):
            owner_mismatches.append({**match, "templateGroup": group})
    result["wrongTemplate"] = {
        "stop": len(owner_mismatches) >= 3,
        "rule": "3 or more matched accounts are equity on one side and a liability on the other",
        "accounts": owner_mismatches}
    return result


def code_map_check(code_map, entity, chart_export, saved, trial):
    """Check a code map file before trusting it, and seed the opening-balance mapping from it.

    Checks 1, 3 and 4 of the spec. Check 2 (the template exists) needs the connector."""
    mapping = code_map["map"]
    template = code_map.get("template") or {}
    checks = {
        "versionOk": code_map.get("version") == 1,
        "entityOk": bool(entity) and label(code_map.get("entity", "")) == label(entity),
        "templateId": template.get("id"), "templateName": template.get("name"),
        "tier": code_map.get("tier"), "legalFormUnclear": bool(code_map.get("legalFormUnclear")),
        "likelyNotGstRegistered": bool(code_map.get("likelyNotGstRegistered")),
    }
    result = {"checks": checks, "fallback": []}
    if not checks["entityOk"]:
        result["fallback"].append("entity name does not match this client")
    if not checks["templateId"]:
        result["fallback"].append("template id is null: find the template by name and confirm it with the accountant")
    target_counts = Counter(mapping.values())
    repeated = sorted(code for code, count in target_counts.items() if count > 1)
    if repeated:
        checks["templateCodesClaimedTwice"] = repeated
        result["fallback"].append("multiple Xero codes claim the same template code")
    missing = []
    if saved is not None:
        have = {row["code"] for row in saved}
        missing = sorted(target_counts.keys() - have)
        checks["templateCodesMissing"] = missing
        if missing:
            result["fallback"].append("template changed after the file was written")
    if chart_export is not None:
        known = set(mapping) | {item["code"] for item in code_map.get("check", [])} | {
            item["code"] for item in code_map.get("custom", [])}
        result["newInXero"] = [
            {"code": a["code"], "name": a["name"], "type": a["type"]} for a in chart_export["accounts"]
            if a["type"].casefold() != "bank" and a["code"] and a["code"] not in known]
    result["counts"] = {"linked": len(mapping), "check": len(code_map.get("check", [])),
                        "custom": len(code_map.get("custom", [])), "unused": len(code_map.get("unused", [])),
                        "names": len(code_map.get("names", [])), "mappedCodes": len(code_map.get("mappedCodes", [])),
                        "mappedCodesThatDoNotFit": sum(1 for m in code_map.get("mappedCodes", []) if not m.get("fitsMappedCode"))}
    if trial is not None:
        custom = {item["code"] for item in code_map.get("custom", [])}
        check_codes = {item["code"] for item in code_map.get("check", [])}
        unusable_targets = set(missing) | set(repeated)
        eligible = {
            code: target for code, target in mapping.items()
            if checks["entityOk"] and target not in unusable_targets
        }
        sources = Counter(row["code"] for row in trial["rows"] if row["type"].casefold() != "bank")
        seed, custom_rows, check_rows, bank_rows, unresolved = {}, [], [], [], []
        for row in trial["rows"]:
            code = row["code"]
            if row["type"].casefold() == "bank" or not code:
                bank_rows.append({"key": row["key"], "name": row["name"]})
            elif code in eligible and sources[code] == 1:
                seed[row["key"]] = eligible[code]
            elif checks["entityOk"] and code in custom and code not in mapping:
                custom_rows.append({"key": row["key"], "code": code, "name": row["name"]})
            elif checks["entityOk"] and code in check_codes:
                check_rows.append({"key": row["key"], "code": code, "name": row["name"]})
            else:
                unresolved.append({"key": row["key"], "code": code, "name": row["name"]})
        result.update({"mappingSeed": seed, "customRows": custom_rows, "checkRows": check_rows,
                       "bankRows": bank_rows, "unresolvedRows": unresolved})
    result["isTrusted"] = not result["fallback"] and not result.get("newInXero")
    return result


def mapping_target(mapping, key, as_at=""):
    """Resolve a Trial Balance row key in an approved mapping.

    match-accounts stores @row keys as asAt:@row when more than one Trial Balance is matched, so
    accept that qualified form when the bare export key is absent. Comparative periods reuse the
    export's row keys under earlier dates, so also accept a unique asAt-qualified entry for the
    same @row key when the period date itself was not the export date used in match-accounts.
    When several exports reuse a row number for different accounts, prefer the earliest dated
    qualified entry on or after the period date: earlier comparative periods share the year-end
    export's keys, not an older Trial Balance that happens to reuse the same row number.
    """
    candidates = [key]
    if as_at and key.startswith("@"):
        candidates.append(f"{as_at}:{key}")
    for candidate in candidates:
        value = mapping.get(candidate)
        if isinstance(value, str) and value.strip():
            return value.strip()
    if key.startswith("@"):
        suffix = f":{key}"
        found = [
            (map_key, value.strip()) for map_key, value in mapping.items()
            if isinstance(map_key, str) and map_key.endswith(suffix)
            and isinstance(value, str) and value.strip()
        ]
        targets = {value for _, value in found}
        if len(targets) == 1:
            return next(iter(targets))
        dated = sorted(
            (map_key[: -len(suffix)], value) for map_key, value in found if map_key[: -len(suffix)])
        if as_at:
            dated = [(when, value) for when, value in dated if when >= as_at]
        if dated:
            return dated[0][1]
    return None


def prepare_mapping(trial, mapping):
    rows = trial["rows"]
    if not rows or not isinstance(mapping, dict):
        raise ValueError("Supply Trial Balance rows and an approved mapping object")
    as_at = trial.get("asAt", "")
    missing = [row["key"] for row in rows if not mapping_target(mapping, row["key"], as_at)]
    if missing:
        raise ValueError(f"Unmapped Xero rows: {', '.join(missing)}")
    line_rows, by_target = [], defaultdict(list)
    for row in rows:
        key = row["key"]
        debit, credit = split_amounts(row["debit"], row["credit"], key)
        target = mapping_target(mapping, key, as_at)
        line_rows.append((row, target, debit, credit))
        by_target[target].append((key, debit, credit))
    compare_rows, compare_mapping, combinations = [], {}, []
    for target, group in by_target.items():
        key = group[0][0]
        compare_mapping[key] = target
        if len(group) == 1:
            _, debit, credit = group[0]
        else:
            debit, credit = side_amounts(sum((d - c for _, d, c in group), ZERO))
            combinations.append({"target": target, "keys": [key for key, _, _ in group]})
        compare_rows.append({"code": key, "debit": format(debit, "f"), "credit": format(credit, "f")})
    return line_rows, {"rows": compare_rows, "mapping": compare_mapping}, combinations


def build_journal(trial, mapping, args):
    line_rows, comparison, combinations = prepare_mapping(trial, mapping)
    lines = []
    debit_total = credit_total = ZERO
    for row, target, debit, credit in line_rows:
        debit_total += debit
        credit_total += credit
        if debit or credit:
            line = {
                "entityAccountCode": target, "taxRateId": args.tax_rate_id,
                "debit": debit, "credit": credit,
                "description": f"Xero {row['code']} {row['name']}"[:200],
            }
            if args.dimension_option_id:
                line["dimensionOptionIds"] = args.dimension_option_id
            lines.append(line)
    if debit_total != credit_total:
        raise ValueError(f"Journal does not balance: debit {debit_total}, credit {credit_total}")
    if not lines:
        raise ValueError("There are no non-zero lines to post")
    return {
        "journal": {
            "entityId": args.entity_id, "date": trial["asAt"],
            "narration": args.narration or f"Xero opening balances as at {trial['asAt']}",
            "autoPost": True, "taxMode": "NO_TAX", "lines": lines,
            "fields": ["id", "status", "date", "lineCount", "totalDebits", "totalCredits"],
        },
        "lineCount": len(lines), "totals": {"debit": str(debit_total), "credit": str(credit_total)},
        "comparison": comparison, "combinations": combinations,
    }


def net_by_target(trial, mapping):
    """Net each period's Xero rows onto their approved Prosaic accounts, debit-positive."""
    line_rows, comparison, _ = prepare_mapping(trial, mapping)
    nets, kinds = defaultdict(lambda: ZERO), defaultdict(set)
    for row, target, debit, credit in line_rows:
        nets[target] += debit - credit
        kinds[target].add("pl" if row["type"].casefold() in PROFIT_AND_LOSS else "bs")
    return nets, kinds, comparison


def retained_earnings_target(periods, mapping, override):
    if override:
        return override
    targets = {
        mapping_target(mapping, row["key"], period["asAt"])
        for period in periods for row in period["rows"]
        if label(row["name"]) == "retainedearnings" and row["type"].casefold() == "equity"
    }
    if len(targets) != 1:
        raise ValueError("Could not find one Retained Earnings account. Pass --retained-earnings with its Prosaic code")
    return targets.pop()


def build_comparatives(trial, mapping, args):
    """Post the earliest balance in full, then each later year as a movement journal.

    Profit and loss accounts carry the full year's amount. Other accounts carry the change since the previous
    date. Prosaic rolls each year's profit into retained earnings itself, so the retained earnings line leaves
    out last year's profit and keeps only other entries, such as dividends posted straight to it.
    When conversion falls mid-year, pass the day-before-C Trial Balance as cutoff so the last movement
    brings balances to the conversion cutoff.
    """
    periods = list(trial.get("periods") or [])
    cutoff = getattr(args, "cutoff_trial", None)
    if cutoff is not None:
        if not cutoff.get("rows"):
            raise ValueError("Cutoff Trial Balance has no rows")
        periods.append({
            "asAt": cutoff["asAt"], "rows": cutoff["rows"],
            "totals": cutoff.get("totals"), "isBalanced": cutoff.get("isBalanced", True),
        })
    periods = sorted(periods, key=lambda period: period["asAt"])
    if len(periods) < 2:
        raise ValueError("Supply a Trial Balance exported with comparison columns, one per earlier year end")
    unbalanced = [period["asAt"] for period in periods if not period.get("isBalanced", True)]
    if unbalanced:
        raise ValueError(f"Trial Balance does not balance at {', '.join(unbalanced)}")
    dates = [datetime.fromisoformat(period["asAt"]).date() for period in periods]
    for index, (earlier, later) in enumerate(zip(dates, dates[1:])):
        if financial_year_start(earlier + timedelta(days=1), args.fy_start_month) != earlier + timedelta(days=1):
            raise ValueError(f"{earlier} is not a financial year end. Export a Trial Balance at the last year end "
                             "and use separate exports for the comparatives")
        year_after = earlier + timedelta(days=1)
        later_year_start = financial_year_start(later, args.fy_start_month)
        later_is_year_end = financial_year_start(later + timedelta(days=1), args.fy_start_month) == later + timedelta(days=1)
        if later_is_year_end:
            if later_year_start != year_after:
                raise ValueError(f"{earlier} and {later} are not one financial year apart")
        elif index == len(dates) - 2:
            if later <= earlier or later_year_start != year_after:
                raise ValueError(f"{later} is not within the financial year after {earlier}")
        else:
            raise ValueError(f"{later} is not a financial year end. Export a Trial Balance at the last year end "
                             "and use separate exports for the comparatives")

    retained = retained_earnings_target(periods, mapping, args.retained_earnings)
    snapshots = [net_by_target(period, mapping) for period in periods]
    mixed = sorted({code for _, kinds, _ in snapshots for code, kind in kinds.items() if len(kind) > 1})
    if mixed:
        raise ValueError(f"Profit and loss and balance sheet rows share a Prosaic account: {', '.join(mixed)}")
    profit_and_loss = {code for _, kinds, _ in snapshots for code, kind in kinds.items() if kind == {"pl"}}

    def line(code, amount, description):
        debit, credit = side_amounts(amount)
        built = {"entityAccountCode": code, "taxRateId": args.tax_rate_id, "debit": debit, "credit": credit,
                 "description": description[:200]}
        if args.dimension_option_id:
            built["dimensionOptionIds"] = args.dimension_option_id
        return built

    journals, summary = [], []
    first = periods[0]["asAt"]
    for index, (period, (nets, _, _)) in enumerate(zip(periods, snapshots)):
        as_at = period["asAt"]
        if index == 0:
            amounts = dict(nets)
            narration = f"Xero opening balances as at {as_at}"
        else:
            previous = snapshots[index - 1][0]
            last_profit = -sum((previous[code] for code in profit_and_loss), ZERO)
            amounts = {}
            for code in set(nets) | set(previous):
                if code in profit_and_loss:
                    amounts[code] = nets[code]
                else:
                    amounts[code] = nets[code] - previous[code] + (last_profit if code == retained else ZERO)
            narration = f"Xero movement for the year to {as_at}"
        kind = "opening" if index == 0 else "movement"
        lines = [line(code, amount, f"Xero {kind} {code} to {as_at}")
                 for code, amount in sorted(amounts.items()) if amount]
        debit = sum((item["debit"] for item in lines), ZERO)
        credit = sum((item["credit"] for item in lines), ZERO)
        if debit != credit:
            raise ValueError(f"Journal at {as_at} does not balance: debit {debit}, credit {credit}")
        if lines:
            journals.append({"narration": narration, "date": as_at, "taxMode": "NO_TAX", "lines": lines})
        summary.append({"asAt": as_at, "kind": kind, "lineCount": len(lines),
                        "totals": {"debit": str(debit), "credit": str(credit)}})
    line_count = sum(len(journal["lines"]) for journal in journals)
    if len(journals) > 100 or line_count > 1000:
        raise ValueError("More than 100 journals or 1,000 lines. Split the set by year")
    return {
        "createJournals": {
            "entityId": args.entity_id, "autoPost": True,
            "idempotencyKey": f"xero-comparatives-{args.entity_id}-{first}-{periods[-1]['asAt']}",
            "journals": journals,
            "fields": ["id", "status", "date", "lineCount", "totalDebits", "totalCredits"],
        },
        "journals": summary, "lineCount": line_count, "retainedEarnings": retained,
        "comparisons": [{"asAt": period["asAt"], "comparison": comparison}
                        for period, (_, _, comparison) in zip(periods, snapshots)],
    }


def compare(comparison, report, tolerance):
    if "data" in report and isinstance(report["data"], dict):
        report = report["data"]
    rows = [row for group in report["accountGroups"] for row in group["accounts"]]
    actual = {}
    for row in rows:
        code = row["accountCode"]
        if not isinstance(code, str) or code in actual:
            raise ValueError(f"Prosaic account codes must be unique strings: {code!r}")
        actual[code] = split_amounts(row["debitBalance"], row["creditBalance"], f"Account {code}")
    differences, missing, used = [], [], set()
    matched = 0
    for row in comparison["rows"]:
        source = row["code"]
        target = comparison["mapping"][source]
        debit, credit = split_amounts(row["debit"], row["credit"], f"Xero row {source}")
        balance = debit - credit
        if target not in actual:
            missing.append({"xeroCode": source, "prosaicCode": target, "xeroBalance": str(balance)})
            continue
        if target in used:
            raise ValueError(f"Ambiguous target {target!r}: combine approved source rows first")
        matched += 1
        used.add(target)
        posted_debit, posted_credit = actual[target]
        delta = balance - (posted_debit - posted_credit)
        if abs(delta) > tolerance:
            differences.append({"xeroCode": source, "prosaicCode": target,
                                "xeroBalance": str(balance), "prosaicBalance": str(posted_debit - posted_credit),
                                "difference": str(delta)})
    extras = [{"prosaicCode": code, "prosaicBalance": str(debit - credit)}
              for code, (debit, credit) in actual.items()
              if code not in used and debit != credit]
    xero = totals(comparison["rows"])
    prosaic = totals([{"debit": a, "credit": b} for a, b in actual.values()])
    total_difference = {side: Decimal(xero[side]) - Decimal(prosaic[side]) for side in xero}
    return {
        "metadata": report.get("metadata"), "matched": matched,
        "isTied": not (differences or missing or extras) and all(
            abs(amount) <= tolerance for amount in total_difference.values()),
        "differences": differences, "missingInProsaic": missing, "extraInProsaic": extras,
        "totals": {"xero": xero, "prosaic": prosaic,
                   "difference": {side: str(amount) for side, amount in total_difference.items()}},
    }


def gl_lines(path):
    """Read General Ledger Detail (xlsx or csv) into dated debit/credit lines."""
    if path.suffix.lower() == ".csv":
        with path.open(encoding="utf-8-sig", newline="") as handle:
            rows = [tuple(row) for row in csv.reader(handle)]
    else:
        from openpyxl import load_workbook

        workbook = load_workbook(path, read_only=True, data_only=True, keep_links=False)
        try:
            sheet = workbook.active
            rows = [tuple(row) for row in sheet.iter_rows(values_only=True)]
        finally:
            workbook.close()
    header_at = None
    for index, row in enumerate(rows):
        names = [label(value) for value in row]
        if "date" in names and "accountcode" in names and "debit" in names and "credit" in names:
            header_at, headers = index, names
            break
    if header_at is None:
        raise ValueError("General Ledger Detail needs Date, Account Code, Debit and Credit columns")

    def find(*names, required=True):
        for name in names:
            if name in headers:
                return headers.index(name)
        if required:
            raise ValueError(f"General Ledger Detail is missing the {names[0]} column")
        return None

    col = {
        "date": find("date"), "code": find("accountcode"), "name": find("account", "accountname"),
        "type": find("accounttype", required=False), "journal": find("journalid", required=False),
        "debit": find("debit"), "credit": find("credit"), "gst": find("gst", required=False),
    }

    def cell(row, key):
        index = col[key]
        return row[index] if index is not None and index < len(row) else None

    def amount(value, context):
        return money(round(value, 2) if isinstance(value, float) else value, context)

    lines = []
    for offset, row in enumerate(rows[header_at + 1:], header_at + 2):
        if not any(text(value) for value in row):
            continue
        raw_date = cell(row, "date")
        if label(row[0]) in {"total", "totals", "netmovement"} or not text(raw_date):
            continue
        context = f"General Ledger row {offset}"
        try:
            when = day(raw_date)
        except ValueError:
            raise ValueError(f"{context}: unreadable date {text(raw_date)!r}")
        lines.append({
            "row": offset, "date": when, "code": text(cell(row, "code")), "name": text(cell(row, "name")),
            "type": text(cell(row, "type")), "journal": text(cell(row, "journal")),
            "debit": amount(cell(row, "debit"), context), "credit": amount(cell(row, "credit"), context),
            "gst": amount(cell(row, "gst"), context) if col["gst"] is not None else ZERO,
        })
    if not lines:
        raise ValueError("General Ledger Detail has no dated lines")
    return lines


PL_TYPES = PROFIT_AND_LOSS | {
    "other income", "bank revaluations", "unrealised currency gains", "realised currency gains",
}


def financial_year_start(as_at, start_month):
    year = as_at.year if as_at.month >= start_month else as_at.year - 1
    return as_at.replace(year=year, month=start_month, day=1)


def gl_check(lines, opening, final, chart_export, mapping, conversion, start_month):
    """Pre-flight a General Ledger Detail file and roll the opening balances forward to the final Trial Balance.

    Accounts are keyed by code, or by account name when the code is blank (bank accounts)."""
    key_of = lambda code, name: code or name
    dates = [line["date"] for line in lines]
    by_journal = defaultdict(lambda: ZERO)
    for line in lines:
        by_journal[line["journal"] or f"@row-{line['row']}"] += line["debit"] - line["credit"]
    net, count, kinds, names, coded = defaultdict(lambda: ZERO), Counter(), {}, {}, set()
    for line in lines:
        key = key_of(line["code"], line["name"])
        net[key] += line["debit"] - line["credit"]
        count[key] += 1
        kinds.setdefault(key, line["type"])
        names.setdefault(key, line["name"])
        if line["code"]:
            coded.add(key)
    chart_codes = {a["code"] for a in chart_export["accounts"] if a["code"]} if chart_export else set()
    chart_names = {label(a["name"]) for a in chart_export["accounts"]} if chart_export else set()
    not_in_chart = sorted(
        (key for key in net if chart_export and (
            key not in chart_codes if key in coded else label(key) not in chart_names)), key=str)

    def tb_net(trial):
        rows = {}
        for row in (trial["rows"] if trial else []):
            key = key_of(row["code"], row["name"])
            rows[key] = (rows.get(key, (ZERO,))[0] + Decimal(row["debit"]) - Decimal(row["credit"]), row)
        return rows

    start, end = tb_net(opening), tb_net(final)
    for key, (_, row) in {**start, **end}.items():
        kinds.setdefault(key, row["type"])
        names.setdefault(key, row["name"])
    result = {
        "from": min(dates).isoformat(), "to": max(dates).isoformat(), "lineCount": len(lines),
        "journalCount": len(by_journal),
        "unbalancedJournals": sorted(k for k, v in by_journal.items() if v != ZERO),
        "linesWithoutJournalId": sum(1 for line in lines if not line["journal"]),
        "importLimits": {"maxLines": 20000, "withinLineLimit": len(lines) <= 20000,
                         "note": "Split by financial year if over 20,000 lines or 10 MB."},
        "accountsNotInChart": not_in_chart,
        "bankAccounts": sorted({names[key] for key in net if kinds[key].casefold() == "bank"}),
        "trackingTransferLines": sum(1 for line in lines if "trackingtransfer" in label(line["name"])),
    }
    if conversion:
        result["linesOnOrAfterConversion"] = sum(1 for line in lines if line["date"] >= conversion)
        result["gstLinesOnOrAfterConversion"] = sum(
            1 for line in lines if line["date"] >= conversion and line["gst"] != ZERO)
    targets = dict(mapping or {})
    for source, target in list(targets.items()):  # accept Trial Balance row keys such as "@row-22"
        for _, row in list(start.values()) + list(end.values()):
            if row["key"] == source and source != key_of(row["code"], row["name"]):
                targets.setdefault(row["name"], target)
    result["importAccounts"] = [
        {"glKey": key, "name": names[key], "type": kinds[key], "lines": count[key],
         "net": format(net[key], "f"), "target": targets.get(key) or targets.get(names[key])}
        for key in sorted(net, key=str)
    ]
    result["accountsWithoutTarget"] = (
        [a["glKey"] for a in result["importAccounts"] if not a["target"]] if mapping else None)
    if not (opening and final):
        result["rollForward"] = None
        return result

    open_date, final_date = date_of(opening["asAt"]), date_of(final["asAt"])
    fy_start = financial_year_start(final_date, start_month)
    is_pl = lambda key: kinds.get(key, "").casefold() in PL_TYPES
    retained = None
    if chart_export:
        for account in chart_export["accounts"]:
            if account["type"].casefold() == "retained earnings":
                retained = key_of(account["code"], account["name"])
    if retained is None:
        retained = next((k for k in {**start, **end} if "retainedearnings" in label(names.get(k, ""))), None)
    same_year = open_date >= fy_start
    expected = {}
    for key in set(start) | set(end) | set(net):
        if key == retained:
            continue
        opening_amount = start.get(key, (ZERO,))[0]
        if is_pl(key) and not same_year:
            expected[key] = sum((l["debit"] - l["credit"] for l in lines
                                 if key_of(l["code"], l["name"]) == key and l["date"] >= fy_start), ZERO)
        else:
            expected[key] = opening_amount + net.get(key, ZERO)
    if retained:
        opening_re = start.get(retained, (ZERO,))[0] + net.get(retained, ZERO)
        if not same_year:
            # Closed years' profit and loss, including the opening year's result, rolls into retained earnings.
            pl_open = sum((v for k, (v, _) in start.items() if is_pl(k)), ZERO)
            pl_gl = sum((v for k, v in net.items() if is_pl(k)), ZERO)
            pl_final_year = sum((v for k, v in expected.items() if is_pl(k)), ZERO)
            opening_re += pl_open + pl_gl - pl_final_year
        expected[retained] = opening_re
    differences = []
    for key in sorted(expected, key=str):
        actual = end.get(key, (ZERO,))[0]
        delta = actual - expected[key]
        if delta != ZERO:
            differences.append({
                "glKey": key, "name": names.get(key),
                "kind": "retained earnings" if key == retained else (
                    "profit and loss" if is_pl(key) else "balance sheet"),
                "expected": format(expected[key], "f"), "finalTrialBalance": format(actual, "f"),
                "difference": format(delta, "f")})
    only_pl_and_re = bool(differences) and all(d["kind"] != "balance sheet" for d in differences)
    moved = sum((Decimal(d["difference"]) for d in differences), ZERO)
    result["rollForward"] = {
        "openingDate": open_date.isoformat(), "finalDate": final_date.isoformat(),
        "financialYearStart": fy_start.isoformat(), "retainedEarningsKey": retained,
        "accountsCompared": len(expected), "differences": differences, "isTied": not differences,
        "note": ("Differences only move amounts between profit and loss and retained earnings. "
                 "Check year-end currency revaluations or closed-year adjustments.")
        if only_pl_and_re and moved == ZERO else None,
    }
    return result


def date_of(value):
    return datetime.strptime(value, "%Y-%m-%d").date()


def report_categories(report, group, find):
    """Compact view of a saved list_report_categories result."""
    report = report.get("data", report) if isinstance(report, dict) else report
    groups = {g["id"]: g for g in report["groups"]}
    categories = [{"key": c["key"], "name": c["name"],
                   "groups": [groups[i]["key"] for i in c.get("allowedGroupIds", []) if i in groups],
                   "defaultGroup": groups[c["defaultGroupId"]]["key"] if c.get("defaultGroupId") in groups else None}
                  for c in report["categories"]]
    if group:
        categories = [c for c in categories if group in c["groups"]]
    if find:
        words = find.casefold().split()
        categories = [c for c in categories if all(w in c["name"].casefold() or w in c["key"] for w in words)]
    return {
        "groups": [{"key": g["key"], "name": g["name"], "assignable": g.get("isAssignable"),
                    "groupOnly": g.get("allowGroupOnly")} for g in report["groups"]],
        "categoryCount": len(categories), "categories": categories if (group or find) else [],
    }


def json_text(value):
    """Encode Decimal amounts as exact JSON numbers for numeric MCP input fields."""
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, list):
        return "[" + ",".join(map(json_text, value)) + "]"
    if isinstance(value, dict):
        return "{" + ",".join(f"{json.dumps(k)}:{json_text(v)}" for k, v in value.items()) + "}"
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    commands = {}
    for name in ("trial-balance", "register", "chart", "check-chart-template", "match-accounts", "build-journal",
                 "build-comparatives", "compare", "gl-check", "categories", "code-map"):
        command = sub.add_parser(name)
        command.add_argument("file", type=Path)
        command.add_argument("--out", type=Path, help="New output file; print a summary only")
        commands[name] = command
    commands["trial-balance"].add_argument("--credit-positive", action="store_true")
    commands["register"].add_argument("--balance-date", type=day, required=True)
    check = commands["check-chart-template"]
    check.add_argument("proposal", type=Path, help="Saved propose_chart_template JSON")
    check.add_argument("template_pages", type=Path, nargs="+", help="Saved get_chart_template JSON pages")
    check.add_argument("--report-mappings", type=Path, help="Saved list_xero_report_mappings JSON")
    check.add_argument("--code-map", type=Path, help="Code map file from the chart template skill (optional)")
    match = commands["match-accounts"]
    match.add_argument("--trial", type=Path, action="append", default=[],
                       help="Another saved trial-balance JSON in the plan, such as a comparative year end")
    match.add_argument("--ledger", type=Path, help="General Ledger Detail export (xlsx or csv), when history is in scope")
    target = match.add_mutually_exclusive_group(required=True)
    target.add_argument("--template-pages", type=Path, nargs="+", help="Saved get_chart_template JSON pages")
    target.add_argument("--chart-accounts", type=Path, nargs="+", help="Saved list_chart_accounts JSON pages")
    cmap = commands["code-map"]
    cmap.add_argument("--entity", required=True, help="This client's entity name, as in the Chart of Accounts export")
    cmap.add_argument("--chart", type=Path, help="Saved chart JSON, to find accounts added after the file was written")
    cmap.add_argument("--template-pages", type=Path, nargs="+", help="Saved get_chart_template JSON pages")
    cmap.add_argument("--trial", type=Path, help="Saved trial-balance JSON, to seed the opening-balance mapping")
    journal = commands["build-journal"]
    journal.add_argument("mapping", type=Path)
    journal.add_argument("--entity-id", required=True)
    journal.add_argument("--tax-rate-id", required=True)
    journal.add_argument("--dimension-option-id", action="append")
    journal.add_argument("--narration")
    comparatives = commands["build-comparatives"]
    comparatives.add_argument("mapping", type=Path)
    comparatives.add_argument("--entity-id", required=True)
    comparatives.add_argument("--tax-rate-id", required=True)
    comparatives.add_argument("--dimension-option-id", action="append")
    comparatives.add_argument("--retained-earnings", help="Prosaic code of retained earnings, if not found by name")
    comparatives.add_argument("--fy-start-month", type=int, default=4, help="Financial year start month (default 4)")
    comparatives.add_argument("--cutoff", type=Path,
                              help="Day-before-C Trial Balance when conversion is mid-year, appended as the final period")
    ledger = commands["gl-check"]
    ledger.add_argument("--opening-tb", type=Path, help="Saved trial-balance JSON at the opening balance date")
    ledger.add_argument("--final-tb", type=Path, help="Saved trial-balance JSON at the day before the conversion date")
    ledger.add_argument("--chart", type=Path, help="Saved chart JSON")
    ledger.add_argument("--mapping", type=Path, help="Account code or bank name to Prosaic code, as JSON")
    ledger.add_argument("--conversion-date", type=day, help="Conversion date C")
    ledger.add_argument("--fy-start-month", type=int, default=4, help="Financial year start month (default 4)")
    cats = commands["categories"]
    cats.add_argument("--group", help="Only categories allowed under this group key")
    cats.add_argument("--find", help="Words to find in category names or keys")
    comparison = commands["compare"]
    comparison.add_argument("report", type=Path)
    comparison.add_argument("--mapping", type=Path, help="Required for raw trial-balance JSON")
    comparison.add_argument("--tolerance", default="0.00")
    args = parser.parse_args()
    try:
        if args.command == "trial-balance":
            result = trial_balance(args.file, args.credit_positive)
        elif args.command == "chart":
            result = chart(args.file)
        elif args.command == "register":
            result = register(args.file, args.balance_date)
        elif args.command == "check-chart-template":
            result = check_chart_template(
                read_json(args.file), read_json(args.proposal), template_accounts(args.template_pages),
                read_json(args.report_mappings) if args.report_mappings else None,
                read_code_map(args.code_map) if args.code_map else None,
            )
        elif args.command == "match-accounts":
            result = match_accounts(
                [read_json(path) for path in [args.file, *args.trial]],
                gl_lines(args.ledger) if args.ledger else None,
                template_accounts(args.template_pages) if args.template_pages else chart_accounts(args.chart_accounts))
        elif args.command == "code-map":
            result = code_map_check(
                read_code_map(args.file), args.entity,
                read_json(args.chart) if args.chart else None,
                template_accounts(args.template_pages) if args.template_pages else None,
                read_json(args.trial) if args.trial else None)
        elif args.command == "gl-check":
            if not 1 <= args.fy_start_month <= 12:
                raise ValueError("--fy-start-month must be 1 to 12")
            result = gl_check(
                gl_lines(args.file),
                read_json(args.opening_tb) if args.opening_tb else None,
                read_json(args.final_tb) if args.final_tb else None,
                read_json(args.chart) if args.chart else None,
                read_json(args.mapping) if args.mapping else None,
                args.conversion_date, args.fy_start_month)
        elif args.command == "categories":
            result = report_categories(read_json(args.file), args.group, args.find)
        elif args.command == "build-comparatives":
            if not 1 <= args.fy_start_month <= 12:
                raise ValueError("--fy-start-month must be 1 to 12")
            args.cutoff_trial = read_json(args.cutoff) if args.cutoff else None
            result = build_comparatives(read_json(args.file), read_json(args.mapping), args)
        elif args.command == "build-journal":
            result = build_journal(read_json(args.file), read_json(args.mapping), args)
        else:
            source = read_json(args.file)
            if args.mapping:
                _, source, _ = prepare_mapping(source, read_json(args.mapping))
            else:
                source = source["comparison"]
            tolerance = money(args.tolerance, "Tolerance")
            if tolerance < ZERO:
                raise ValueError("Tolerance must be non-negative")
            result = compare(source, read_json(args.report), tolerance)
        if args.out:
            with args.out.open("x", encoding="utf-8") as handle:
                handle.write(json_text(result) + "\n")
            extra = {}
            if "wrongTemplate" in result:
                extra["wrongTemplateStop"] = result["wrongTemplate"]["stop"]
            for key in ("isTrusted", "codeMapUsed", "fallback", "counts"):
                if key in result:
                    extra[key] = result[key]
            result = {
                **extra,
                "output": str(args.out),
                **{key: result[key] for key in ("asAt", "layout", "isBalanced", "hasReportCodeColumn", "coverage",
                                                  "lineCount", "matched", "totals", "isTied")
                   if key in result},
                **{key + "Count": len(result[key]) for key in ("rows", "accounts", "bankRows", "fxRows",
                                                              "excluded", "warnings", "differences",
                                                              "missing", "ambiguous", "extra", "placementDiffs",
                                                              "placementUnverified", "taxMismatches", "taxUnverified",
                                                              "missingRoles", "newInXero", "expectedCustom", "expectedCheck", "matches",
                                                              "unresolvedRows", "suggested", "unmatched",
                                                              "customRows", "checkRows", "bankRows", "mappingSeed")
                   if key in result},
            }
        print(json_text(result))
    except ImportError as error:
        parser.exit(2, f"error: the XLSX reader needs openpyxl in this Python environment ({error})\n")
    except (OSError, ValueError, TypeError, KeyError, BadZipFile, InvalidOperation) as error:
        parser.exit(2, f"error: {error}\n")


if __name__ == "__main__":
    main()

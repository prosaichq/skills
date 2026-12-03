#!/usr/bin/env python3
"""Group Xero charts of accounts into shared chart templates.

Usage:
  python3 -I group_charts.py CHARTS_FOLDER --out analysis.json [--clients clients.csv]
                             [--decisions decisions.json] [--maps-dir maps]

Reads chart CSVs under CHARTS_FOLDER (one chart per entity), performs no network
requests and leaves inputs untouched. Prints counts only; details go to --out.
"""
import argparse
from collections import Counter, defaultdict
import csv
import json
from pathlib import Path
import re
import unicodedata

# Xero's default NZ chart. An entity that matches most of it never chose a chart.
XERO_DEFAULT = {
    "260": "other revenue", "270": "interest income", "310": "cost of goods sold", "400": "advertising",
    "404": "bank fees", "408": "cleaning", "412": "consulting and accounting", "416": "depreciation",
    "420": "entertainment", "425": "freight and courier", "429": "general expenses", "433": "insurance",
    "437": "interest expense", "441": "legal expenses", "445": "light power heating",
    "449": "motor vehicle expenses", "453": "office expenses", "461": "printing and stationery", "469": "rent",
    "473": "repairs and maintenance", "477": "salaries", "485": "subscriptions", "489": "telephone and internet",
    "493": "travel national", "494": "travel international", "505": "income tax expense",
}
# Xero system account types, as they appear in the standard (non practice) export.
SYSTEM_TYPES = {
    "accounts receivable": "Current Asset", "prepayment": "Current Asset", "inventory": "Current Asset",
    "accounts payable": "Current Liability", "unpaid expense claims": "Current Liability",
    "wages payable": "Current Liability", "gst": "Current Liability", "historical": "Current Liability",
    "rounding": "Current Liability", "tracking": "Current Liability", "retained earnings": "Equity",
    "depreciation": "Expense", "non-current asset": "Non-current Asset",
}
TYPE_ROOT = {"sales": "REV", "revenue": "REV", "other income": "REV", "direct costs": "EXP", "expense": "EXP",
             "overhead": "EXP", "equity": "EQU"}
ACCOUNT_CODE = re.compile(r"[0-9]+(?:\.[0-9]+)*")
FORM_HINTS = (("Trust", r"beneficiar|settl|trustee"), ("Company", r"shareholder|dividend|ordinary shares|share capital"),
              ("Sole trader / partnership", r"proprietor|partner|drawings|funds introduced"))
# Legal form words in the entity's own name outrank its account names.
ENTITY_HINTS = {"Company": r"\b(ltd|limited)\b", "Trust": r"\btrust\b"}
STOP = {"the", "of", "on", "and", "less", "for", "to", "a", "in", "at", "account", "accounts", "expense", "expenses",
        "costs", "cost", "fees", "fee", "paid", "received", "xero"}


def text(value):
    return " ".join(str(value or "").split())


def entity_name(value):
    return unicodedata.normalize("NFC", value.strip())


def entity_decisions(decisions, key):
    entries = {}
    for name, value in decisions.get(key, {}).items():
        canonical = entity_name(name)
        if canonical in entries:
            raise SystemExit(f"error: {key} contains entity names that normalise to {canonical!r}")
        entries[canonical] = value
    return entries


def label(value):
    return re.sub(r"[^a-z0-9]", "", text(value).lower())


def norm(name):
    return re.sub(r"[^a-z0-9]+", " ", name.lower().replace("&", " and ")).strip()


def tokens(name):
    words = re.findall(r"[a-z]+", re.sub(r"\(\d+\)", " ", name.lower()))
    return frozenset(w[:-1] if len(w) > 4 and w.endswith("s") else w for w in words if w not in STOP)


def root(row):
    """Top-level class of an account: ASS, LIA, EQU, REV or EXP."""
    if row["report"]:
        return row["report"].split(".")[0]
    kind = row["type"].lower()
    return TYPE_ROOT.get(kind) or ("ASS" if "asset" in kind or kind == "bank" else "LIA")


def load(folder):
    """Return {entity: [row]} with one normalised row per non-bank account, plus bank row counts."""
    files = sorted(path for path in folder.rglob("*.csv") if path.is_file()
                   and not any(part.startswith(".") or part == "__MACOSX"
                               for part in path.relative_to(folder).parts))
    alone = Counter(path.parent for path in files)
    charts, banks = {}, {}
    for path in files:
        stem = re.sub(r"\s*-\s*chart of accounts.*$", "", path.stem, flags=re.I)
        entity = entity_name(path.parent.name if alone[path.parent] == 1 and path.parent != folder else stem)
        if entity in charts:
            raise SystemExit(f"error: two chart names normalise to {entity!r}; keep one chart per entity")
        with path.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            cols = {label(name): name for name in reader.fieldnames or []}
            def pick(row, *aliases):
                return next((row.get(cols[a]) or "" for a in aliases if a in cols), "")
            if not any(a in cols for a in ("reportcode",)):
                raise SystemExit(f"error: {path.name} has no Report Code column; ask for the practice export")
            rows = []
            for number, raw in enumerate(reader, 2):
                # The practice export puts the description on later lines of the name cell.
                first, _, rest = str(pick(raw, "accountname", "name")).partition("\n")
                kind = text(pick(raw, "type", "accounttype"))
                row = {"row": number, "code": text(pick(raw, "accountcode", "code")), "name": text(first),
                       "type": SYSTEM_TYPES.get(kind.lower(), kind), "tax": text(pick(raw, "taxrate", "taxcode")),
                       "report": text(pick(raw, "reportcode")).upper(),
                       "description": text(pick(raw, "description") or rest)}
                if row["name"]:
                    rows.append(row)
        banks[entity] = sum(r["type"].lower() == "bank" for r in rows)
        charts[entity] = [r for r in rows if r["type"].lower() != "bank"]
    if len(charts) < 2:
        raise SystemExit("error: supply a folder with at least two chart exports")
    return charts, banks


def client_list(path, entities):
    """Read the optional client list: entity, legal form, industry, GST registered. Any column may be absent."""
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        cols = {label(name): name for name in reader.fieldnames or []}
        pick = lambda row, *names: next((text(row.get(cols[n])) for n in names if n in cols), "")
        known = defaultdict(list)
        for entity in entities:
            known[label(entity)].append(entity)
        listed, unknown = {}, []
        seen = set()
        for row in reader:
            name = entity_name(next((row.get(cols[key]) or "" for key in ("entity", "client", "name", "clientname", "entityname")
                                    if key in cols), ""))
            if not name:
                continue
            if name in seen:
                raise SystemExit(f"error: client list contains names that normalise to {name!r}")
            seen.add(name)
            form = pick(row, "legalform", "form", "businessstructure", "structure", "entitytype", "type").lower()
            form = ("company" if re.search(r"compan|limited|\bltd\b", form) else "trust" if "trust" in form
                    else "partnership" if "partner" in form else "sole trader" if re.search(r"sole|individual", form)
                    else form)
            gst = pick(row, "gstregistered", "gst").lower()
            entry = {"legalForm": form or None, "industry": pick(row, "industry", "industrycode", "bic") or None,
                     "gstRegistered": True if gst in ("yes", "y", "true", "1") else False if gst in ("no", "n", "false", "0") else None}
            matches = [name] if name in entities else known.get(label(name), [])
            if len(matches) > 1:
                raise SystemExit(f"error: client name {name!r} matches more than one chart; use the exact name")
            if matches:
                if matches[0] in listed:
                    raise SystemExit(f"error: two client list rows match {matches[0]!r}")
                listed[matches[0]] = entry
            else:
                unknown.append(name)
    return listed, unknown


def families(charts, threshold):
    """Single-linkage groups on code+name overlap. Chains of drifting versions stay together."""
    pairs = {e: {(r["code"], norm(r["name"])) for r in rows if r["code"]} for e, rows in charts.items()}
    parent = {e: e for e in charts}
    def find(e):
        while parent[e] != e:
            parent[e] = parent[parent[e]]
            e = parent[e]
        return e
    names = sorted(charts)
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            union = len(pairs[a] | pairs[b])
            if union and len(pairs[a] & pairs[b]) / union >= threshold:
                parent[find(a)] = find(b)
    groups = defaultdict(list)
    for e in names:
        groups[find(e)].append(e)
    return sorted(groups.values(), key=lambda g: (-len(g), g[0]))


def consensus(charts, members, unregistered=()):
    """Per code: how many members have it and the most common name, type, tax and report code."""
    by_code = defaultdict(list)
    for e in members:
        for r in charts[e]:
            if r["code"]:
                by_code[r["code"]].append((e, r))
    out = {}
    for code, pairs in by_code.items():
        rows = [r for _, r in pairs]
        taxed = [r for e, r in pairs if e not in unregistered] or rows
        top = lambda key, source=rows: Counter(r[key] for r in source).most_common(1)[0][0]
        entities = {e for e, _ in pairs}
        out[code] = {"code": code, "name": top("name"), "type": top("type"), "taxName": top("tax", taxed),
                     "reportCode": top("report"), "root": Counter(root(r) for r in rows).most_common(1)[0][0],
                     "members": len(entities), "share": round(len(entities) / len(members), 3),
                     "names": len({norm(r["name"]) for r in rows}),
                     "description": next((r["description"] for r in rows if r["description"]), "")}
    return out


def check_pair_targets(pairs, accounts, context):
    claimed = {}
    for source, target in pairs.items():
        if target not in accounts:
            raise SystemExit(f"error: {context}: source {source!r} has missing target code {target!r}")
        if target in claimed:
            raise SystemExit(f"error: {context}: source codes {claimed[target]!r} and {source!r} both claim {target!r}")
        claimed[target] = source


def default_pairs(rows_by_code, reviewed, entity_overrides):
    pairs, review = {}, []
    for source, pair in reviewed.items():
        rows = rows_by_code.get(source, [])
        expected = entity_name(pair["sourceName"]).casefold()
        if source in entity_overrides or not rows:
            continue
        if len(rows) == 1 and entity_name(rows[0]["name"]).casefold() == expected:
            pairs[source] = pair["targetCode"]
        else:
            review.append({"sourceCode": source, "expectedName": pair["sourceName"],
                           "actualNames": [row["name"] for row in rows], "targetCode": pair["targetCode"]})
    return pairs, review


def apply_account_edits(accounts, template_name, decisions):
    renamed = decisions.get("rename", {}).get(template_name, {})
    overridden = decisions.get("override", {}).get(template_name, {})
    for code in sorted(renamed.keys() | overridden.keys()):
        if code not in accounts:
            raise SystemExit(f"error: {template_name!r} has no row for missing source code {code!r}")
        edits = overridden.get(code, {})
        allowed = {"description", "reportCode", "taxName", "type"}
        if (not isinstance(edits, dict) or set(edits) - allowed
                or not all(isinstance(value, str) for value in edits.values())):
            raise SystemExit(f"error: override for {template_name!r} code {code!r} must use text fields {', '.join(sorted(allowed))}")
        changes = dict(edits)
        if "reportCode" in changes:
            changes["reportCode"] = changes["reportCode"].strip().upper()
        if "type" in changes:
            changes["type"] = changes["type"].strip()
            if not changes["type"]:
                raise SystemExit(f"error: override for {template_name!r} code {code!r} needs a type")
        if code in renamed:
            name = renamed[code]
            if not isinstance(name, str) or not name.strip():
                raise SystemExit(f"error: rename for {template_name!r} code {code!r} needs a name")
            changes["name"] = name.strip()
        account = {**accounts[code], **changes}
        if "type" in changes or "reportCode" in changes:
            account["root"] = root({"type": account["type"], "report": account["reportCode"]})
        account["reviewedChanges"] = sorted(set(account.get("reviewedChanges", [])) | changes.keys())
        accounts[code] = account


def verified_accounts(source_accounts, rows, context):
    """Rebuild matching rows from the verified payload, keyed by their source codes."""
    if not isinstance(rows, list) or not rows:
        raise SystemExit(f"error: {context} needs at least one verified account")
    accounts, saved_codes = {}, set()
    for index, row in enumerate(rows, 1):
        fields = ("code", "name", "type", "taxName", "reportCode", "description")
        where = f"{context} row {index}"
        if (not isinstance(row, dict) or "sourceCode" not in row
                or not all(isinstance(row.get(field), str) for field in fields)):
            raise SystemExit(f"error: {where} needs sourceCode and text fields {', '.join(fields)}")
        code, source = row["code"], row["sourceCode"]
        if not ACCOUNT_CODE.fullmatch(code) or not row["name"].strip() or not row["type"].strip():
            raise SystemExit(f"error: {where} needs a valid saved code, name and type")
        if source is not None and (not isinstance(source, str) or source not in source_accounts):
            raise SystemExit(f"error: {where} refers to missing source code {source!r}")
        if code in saved_codes:
            raise SystemExit(f"error: {where} contains duplicate saved code {code!r}")
        key = code if source is None else source
        if key in accounts:
            raise SystemExit(f"error: {where} contains duplicate source code {key!r}")
        saved_codes.add(code)
        accounts[key] = {
            **(source_accounts[source] if source is not None else {"addedFrom": "review"}),
            **{field: row[field] for field in fields},
            "code": key,
            "savedCode": code,
            "root": root({"type": row["type"], "report": row["reportCode"]}),
        }
    return accounts


def fit(rows, template, trust_codes, approved, needs_review):
    """Match one entity's accounts to a template: approved pairs, then code (only if trusted), exact name, similar name."""
    by_name = defaultdict(list)
    for account in template.values():
        by_name[norm(account["name"])].append(account)
    token_index = [(account, tokens(account["name"])) for account in template.values()]
    by_report = defaultdict(list)
    for account in template.values():
        by_report[account["reportCode"]].append(account)
    used, result, mapping, later, links = set(), Counter(), {}, [], []
    detail = {"checkAccounts": [], "customAccounts": []}
    source_counts = Counter(row["code"] for row in rows)
    pending = []
    for r in rows:
        target = template.get(approved.get(r["code"]))
        if target and source_counts[r["code"]] == 1 and target["code"] not in used:
            result["recoded"] += 1
            used.add(target["code"])
            mapping[r["code"]] = target["code"]
            links.append((r, target))
        else:
            pending.append(r)
    for r in pending:
        account = template.get(r["code"]) if trust_codes and source_counts[r["code"]] == 1 else None
        if (account and account.get("addedFrom") != "review"
                and account["code"] not in used and account["root"] == root(r)):
            result["same" if norm(account["name"]) == norm(r["name"]) else "renamed"] += 1
            used.add(account["code"])
            mapping[r["code"]] = account["code"]
            links.append((r, account))
        else:
            later.append(r)
    for r in later:
        names = [a for a in by_name.get(norm(r["name"]), []) if a["root"] == root(r) and a["code"] not in used]
        if len(names) == 1 and r["code"] not in needs_review and (not r["code"] or source_counts[r["code"]] == 1):
            match = names[0]
            result["recoded"] += 1
            used.add(match["code"])
            links.append((r, match))
            if r["code"]:
                mapping[r["code"]] = match["code"]
            continue
        words, best, score = tokens(r["name"]), None, 0.0
        for account, account_words in token_index:
            if account["code"] in used or account["root"] != root(r) or not words or not account_words:
                continue
            overlap = len(words & account_words) / len(words | account_words)
            if overlap > score:
                best, score = account, overlap
        # A specific report code that one free template account shares is a strong hint, but not proof.
        twins = [a for a in by_report.get(r["report"], []) if a["code"] not in used] if r["report"].count(".") >= 2 else []
        basis = "report code" if len(twins) == 1 else "name" if score >= 0.45 else None
        kind = "check" if basis else "custom"
        result[kind] += 1
        entry = {"code": r["code"], "name": r["name"], "reportCode": r["report"], "type": r["type"], "tax": r["tax"]}
        if basis:
            pick = twins[0] if basis == "report code" else best
            entry.update(candidate={"code": pick["code"], "name": pick["name"]}, basis=basis)
        detail[kind + "Accounts"].append(entry)
    total = max(len(rows), 1)
    return {"accounts": len(rows), **{k: result[k] for k in ("same", "renamed", "recoded", "check", "custom")},
            "linkedShare": round((result["same"] + result["renamed"] + result["recoded"]) / total, 3),
            "templateUnused": len(set(template) - used), **detail, "map": mapping,
            "links": links, "unusedCodes": sorted(set(template) - used)}


def analyse(charts, banks, args, decisions, listed=None):
    entities = sorted(charts)
    listed = listed or {}
    entity_matches = entity_decisions(decisions, "match")
    entity_assignments = entity_decisions(decisions, "assign")
    for key, entries in (("match", entity_matches), ("assign", entity_assignments)):
        unknown = entries.keys() - charts.keys()
        if unknown:
            raise SystemExit(f"error: {key} refers to unknown chart {sorted(unknown)[0]!r}")
    pl = lambda e: [r for r in charts[e] if root(r) in ("REV", "EXP")]
    unregistered = {e for e in entities if pl(e) and sum(r["tax"].lower() == "no gst" for r in pl(e)) / len(pl(e)) > 0.9}
    default = {e for e in entities
               if sum(norm(r["name"]) == XERO_DEFAULT.get(r["code"]) for r in charts[e]) >= 0.6 * len(XERO_DEFAULT)}
    fams = families(charts, args.family_threshold)
    main = [f for f in fams if len(f) >= args.min_family and sum(e in default for e in f) < len(f) / 2]
    core = lambda members: {c for c, a in consensus(charts, members).items() if a["share"] >= 0.5}

    # Fold "base chart + extra block" families into their base family, and remember the block.
    blocks, tags, folded = {}, defaultdict(list), []
    for small in sorted(main, key=len):
        for big in sorted(main, key=len, reverse=True):
            if big is small or len(big) < len(small) or small in folded or big in folded:
                continue
            big_all, big_core, small_core = consensus(charts, big), core(big), core(small)
            if len(big_core & small_core) / max(len(big_core), 1) < 0.75:
                continue
            extra = sorted(c for c in small_core if big_all.get(c, {"share": 0})["share"] < 0.1)
            if len(extra) >= args.block_min:
                key = f"block-{len(blocks) + 1}"
                blocks[key] = extra
                for e in small:
                    if sum(r["code"] in set(extra) for r in charts[e]) >= 0.5 * len(extra):
                        tags[e].append(key)
            big.extend(small)
            folded.append(small)
            break
    main = [f for f in main if f not in folded]

    groups, native, pending = {}, {}, []
    for index, fam in enumerate(main, 1):
        fam_core = core(fam)
        members = [e for e in fam if len(fam_core & {r["code"] for r in charts[e]}) >= 0.5 * len(fam_core)]
        pending += [e for e in fam if e not in members]
        # Codes whose class differs between members force a split (company liability v. sole trader equity).
        roots = defaultdict(Counter)
        for e in members:
            for r in charts[e]:
                if r["code"] in fam_core:
                    roots[r["code"]][root(r)] += 1
        floor = max(2, round(0.05 * len(members)))
        clash = sorted(c for c, count in roots.items() if sum(n >= floor for n in count.values()) >= 2)
        split = defaultdict(list)
        for e in members:
            votes = Counter(root(r) for r in charts[e] if r["code"] in clash)
            split[votes.most_common(1)[0][0] if votes else "-"].append(e)
        if clash and "-" in split:
            pending += split.pop("-")
        for side, group_members in sorted(split.items(), key=lambda kv: -len(kv[1])):
            owner = " ".join(r["name"].lower() for e in group_members for r in charts[e]
                             if r["code"] in clash or root(r) == "EQU")
            hits = {name: len(re.findall(pattern, owner)) for name, pattern in FORM_HINTS}
            guess = max(hits, key=hits.get) if clash and any(hits.values()) else "Standard"
            key = f"family{index}-{side}".lower().rstrip("-")
            groups[key] = {"key": key, "family": index, "members": group_members, "clashCodes": clash,
                           "suggestedName": decisions.get("templateNames", {}).get(key, guess), "nameEvidence": hits}
            for e in group_members:
                native[e] = key

    # Base template for each group: accounts that half or more of its members have.
    full = {key: consensus(charts, g["members"], unregistered) for key, g in groups.items()}
    base = {key: {c: a for c, a in full[key].items() if a["share"] >= 0.5} for key in groups}
    for key, g in groups.items():  # keep sibling templates in step: add accounts a sibling has and 2+ members use
        for other, o in groups.items():
            if other != key and o["family"] == g["family"]:
                for c, a in base[other].items():
                    mine = full[key].get(c)
                    if mine and c not in base[key] and mine["members"] >= 2 and norm(mine["name"]) == norm(a["name"]):
                        base[key][c] = {**mine, "addedFrom": o["suggestedName"]}
    name_of = {key: g["suggestedName"] for key, g in groups.items()}
    for key in groups:
        for c in decisions.get("include", {}).get(name_of[key], []):
            if c in full[key]:
                base[key][c] = full[key][c]
        for c in decisions.get("exclude", {}).get(name_of[key], []):
            base[key].pop(c, None)
        for extra in decisions.get("add", {}).get(name_of[key], []):
            if extra["code"] in base[key]:
                raise SystemExit(f"error: code {extra['code']} is already in {name_of[key]}; choose a free code")
            row = {"report": extra.get("reportCode", ""), "type": extra["type"]}
            base[key][extra["code"]] = {"code": extra["code"], "name": extra["name"], "type": extra["type"],
                                        "taxName": extra.get("taxName", ""), "reportCode": extra.get("reportCode", ""),
                                        "root": root(row), "members": 0, "share": 0, "names": 0,
                                        "description": extra.get("description", ""), "addedFrom": "decision"}
    block_rows = {}
    for key, codes in blocks.items():
        tagged = [e for e, ts in tags.items() if key in ts]
        every = consensus(charts, tagged, unregistered)
        taken = set().union(*(set(b) for b in base.values())) if base else set()
        block_rows[key] = {c: every[c] for c in codes if c in every and c not in taken}
    block_name = lambda key: decisions.get("blockNames", {}).get(key, key)

    templates = {}
    for key in groups:
        apply_account_edits(base[key], name_of[key], decisions)
        templates[name_of[key]] = {"group": key, "block": None, "accounts": base[key]}
        for b in blocks:
            name = f"{name_of[key]} – {block_name(b)}"
            accounts = {**base[key], **block_rows[b]}
            apply_account_edits(accounts, name, decisions)
            templates[name] = {"group": key, "block": b, "accounts": accounts}

    firm_matches = decisions.get("xeroDefaultMap", {})
    approved_accounts = decisions.get("approvedAccounts")
    if approved_accounts is not None and not isinstance(approved_accounts, dict):
        raise SystemExit("error: approvedAccounts must contain rows by template")
    for key in ("rename", "override", "xeroDefaultMap", "approvedAccounts"):
        if key == "approvedAccounts" and approved_accounts is None:
            continue
        unknown = decisions.get(key, {}).keys() - templates.keys()
        if unknown:
            raise SystemExit(f"error: {key} refers to unknown template {sorted(unknown)[0]!r}")
    for name, rows in (approved_accounts or {}).items():
        templates[name]["accounts"] = verified_accounts(templates[name]["accounts"], rows, f"approvedAccounts for {name!r}")
    for name, matches in firm_matches.items():
        if not isinstance(matches, dict):
            raise SystemExit(f"error: xeroDefaultMap for {name!r} must contain pairs by source code")
        for source, pair in matches.items():
            if (not source.strip() or not isinstance(pair, dict) or set(pair) != {"sourceName", "targetCode"}
                    or not all(isinstance(value, str) and value.strip() for value in pair.values())):
                raise SystemExit(f"error: xeroDefaultMap for {name!r} needs sourceName and targetCode for {source!r}")
        check_pair_targets({source: pair["targetCode"] for source, pair in matches.items()},
                           templates[name]["accounts"], f"xeroDefaultMap for {name!r}")

    def form_votes(e):
        """Evidence for each group's legal form in a chart that does not use the family's codes."""
        votes = Counter()
        for key, g in groups.items():
            pattern = dict(FORM_HINTS).get(g["suggestedName"])
            if not pattern:
                continue
            votes[key] = sum(bool(re.search(pattern, r["name"].lower())) for r in charts[e] if root(r) in ("EQU", "LIA"))
            if re.search(ENTITY_HINTS.get(g["suggestedName"], r"$^"), e.lower()):
                votes[key] += 100
        return votes

    def listed_group(e):
        """The group that matches the legal form on the client list, if the list gives one."""
        form = (listed.get(e) or {}).get("legalForm")
        words = {"company": "compan", "sole trader": "sole", "partnership": "partner", "trust": "trust"}.get(form)
        return next((k for k, g in groups.items() if words and words in g["suggestedName"].lower()), None)

    report, assigned = [], Counter()
    for e in entities:
        scores, reviewed_pairs, review_by_template = {}, {}, {}
        manual = entity_matches.get(e, {})
        if not isinstance(manual, dict) or not all(source and isinstance(target, str) and target
                                                   for source, target in manual.items()):
            raise SystemExit(f"error: match for {e!r} needs a non-empty source and target code for each pair")
        rows_by_code = defaultdict(list)
        for row in charts[e]:
            rows_by_code[row["code"]].append(row)
        for name, template in templates.items():
            accounts = template["accounts"]
            approved, review = {}, []
            if e in default:
                reviewed = firm_matches.get(name, firm_matches.get(name_of[template["group"]], {}))
                approved, review = default_pairs(rows_by_code, reviewed, manual)
            # Keep the entity override when it intentionally changes a firm pair.
            pairs = {**approved, **manual}
            reviewed_pairs[name], review_by_template[name] = pairs, review
            scores[name] = fit(charts[e], accounts, e not in default and native.get(e) == template["group"], pairs,
                               {item["sourceCode"] for item in review})
        if e in native:
            wanted = [n for n, t in templates.items() if t["group"] == native[e]
                      and t["block"] == (tags[e][0] if tags.get(e) else None)]
            choice = wanted[0]
        else:
            # A bigger template always links more, so pick the legal form from the owner accounts first.
            votes = Counter({listed_group(e): 1000}) if listed_group(e) else form_votes(e)
            top = max(votes.values(), default=0)
            allowed = lambda t: ((t["block"] is None or t["block"] in tags.get(e, []))
                                 and (not top or votes.get(t["group"], 0) == top))
            choice = max((n for n, t in templates.items() if allowed(t)), key=lambda n: scores[n]["linkedShare"])
        choice = entity_assignments.get(e, choice)
        if choice not in templates:
            raise SystemExit(f"error: assign for {e!r} refers to unknown template {choice!r}")
        if approved_accounts is not None and choice not in approved_accounts:
            raise SystemExit(f"error: assigned template {choice!r} for {e!r} needs verified rows in approvedAccounts")
        check_pair_targets(reviewed_pairs[choice], templates[choice]["accounts"], f"match for {e!r} on {choice!r}")
        for source in manual:
            if len(rows_by_code.get(source, [])) != 1:
                raise SystemExit(f"error: match for {e!r} needs one source row with code {source!r}")
        best = scores[choice]
        tier = ("xero-default" if e in default else "native" if e in native
                else "recoded" if best["linkedShare"] >= 0.7 else "other")
        partial = {block_name(b): sum(r["code"] in set(codes) for r in charts[e])
                   for b, codes in blocks.items() if b not in tags.get(e, [])}
        ranked = sorted(scores, key=lambda n: -scores[n]["linkedShare"])
        report.append({"entity": e, "template": choice, "tier": tier, "bankAccounts": banks[e],
                       "likelyNotGstRegistered": e in unregistered, **best,
                       **({"xeroDefaultMapReview": review_by_template[choice]} if review_by_template[choice] else {}),
                       "runnerUp": next(({"template": n, "linkedShare": scores[n]["linkedShare"]}
                                         for n in ranked if n != choice), None),
                       "formEvidence": {name_of[k]: v for k, v in form_votes(e).items()} if e not in native else None,
                       "formUnclear": e not in native and len(groups) > 1 and not listed_group(e) and (
                           not max(form_votes(e).values(), default=0)
                           or list(form_votes(e).values()).count(max(form_votes(e).values())) > 1),
                       "listed": listed.get(e),
                       # The list names a legal form that this entity's template was not built for.
                       "formConflict": bool((listed.get(e) or {}).get("legalForm")) and
                                       listed_group(e) != templates[choice]["group"],
                       "gstConflict": (listed.get(e) or {}).get("gstRegistered") is not None and
                                      listed[e]["gstRegistered"] == (e in unregistered),
                       "partialBlocks": {k: v for k, v in partial.items() if v >= 5}})
        assigned[choice] += 1

    # The same idea added by hand in several charts, usually under different codes.
    repeats = defaultdict(list)
    for item in report:
        for r in item["customAccounts"]:
            key = " ".join(sorted(tokens(r["name"]))) + "|" + (r["reportCode"].split(".")[0] if r["reportCode"] else "")
            repeats[key].append((item["entity"], item["template"], r))
    recurring = []
    for hits in repeats.values():
        who = sorted({e for e, _, _ in hits})
        if len(who) >= args.repeat_min:
            recurring.append({"name": Counter(r["name"] for _, _, r in hits).most_common(1)[0][0], "entities": len(who),
                              "codes": sorted({r["code"] for _, _, r in hits}),
                              "reportCode": Counter(r["reportCode"] for _, _, r in hits).most_common(1)[0][0],
                              "byTemplate": dict(Counter(t for _, t, _ in {(e, t, 0) for e, t, _ in hits}))})
    recurring.sort(key=lambda x: -x["entities"])

    # Sibling templates: what they share, where the same code clashes, and where shared accounts have drifted.
    relations = []
    keys = sorted(groups)
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            both = set(base[a]) & set(base[b])
            same = [c for c in both if base[a][c]["root"] == base[b][c]["root"]]
            drift = [{"code": c, "field": f, name_of[a]: base[a][c][f], name_of[b]: base[b][c][f]}
                     for c in sorted(same) for f in ("name", "type", "taxName", "reportCode")
                     if (norm(base[a][c][f]) if f == "name" else base[a][c][f]) !=
                        (norm(base[b][c][f]) if f == "name" else base[b][c][f])]
            relations.append({"a": name_of[a], "b": name_of[b], "sameFamily": groups[a]["family"] == groups[b]["family"],
                              "shared": len(same), "clash": sorted(both - set(same)),
                              "onlyA": len(set(base[a]) - both), "onlyB": len(set(base[b]) - both), "drift": drift})

    minority = {name_of[k]: [a for a in sorted(full[k].values(), key=lambda a: a["code"])
                             if a["code"] not in base[k] and a["members"] >= 2] for k in groups}
    listed = lambda accounts: [{k: a[k] for k in ("code", "name", "type", "taxName", "reportCode", "description",
                                                  "members", "share", "names") if k in a}
                               | {k: a[k] for k in ("addedFrom", "reviewedChanges") if k in a}
                               for a in sorted(accounts.values(), key=lambda a: a["code"])]
    # Prosaic gives a new numeric code to a Xero code with letters or slashes. Carry the saved codes into the maps.
    codes = decisions.get("codes", {})
    saved_codes = {
        name: ({code: row["savedCode"] for code, row in template["accounts"].items()}
               if approved_accounts is not None and name in approved_accounts
               else codes.get(name, codes.get(name_of[template["group"]], {})))
        for name, template in templates.items()
    }
    fits = lambda code: bool(re.fullmatch(r"[A-Za-z0-9./-]{1,10}", code))
    for item in report:
        saved = lambda code, name=item["template"]: saved_codes[name].get(code, code)
        item["map"] = {k: saved(v) for k, v in item["map"].items()}
        links = item.pop("links")
        item["unusedCodes"] = [saved(c) for c in item["unusedCodes"]]
        for check in item["checkAccounts"]:
            check["candidate"]["code"] = saved(check["candidate"]["code"])
        item["codeMap"] = {
            "version": 1, "entity": item["entity"],
            "template": {"name": decisions.get("savedTemplateNames", {}).get(item["template"], item["template"]),
                         "id": decisions.get("templateIds", {}).get(item["template"])},
            "tier": item["tier"], "legalFormUnclear": item["formUnclear"],
            "likelyNotGstRegistered": item["likelyNotGstRegistered"], "map": item["map"],
            "names": [{"code": saved(a["code"]), "templateName": a["name"], "xeroName": r["name"]}
                      for r, a in links if norm(r["name"]) != norm(a["name"])],
            "mappedCodes": [{"code": saved(a["code"]), "xeroCode": r["code"], "fitsMappedCode": fits(r["code"])}
                            for r, a in links if r["code"] and r["code"] != saved(a["code"])],
            "check": item["checkAccounts"], "custom": item["customAccounts"], "unused": item["unusedCodes"]}
    needs_new_code = {name: sorted(c for c in t["accounts"] if not re.fullmatch(r"[0-9.]+", c))
                      for name, t in templates.items() if assigned[name]}
    total = sum(i["accounts"] for i in report)
    linked = sum(i["same"] + i["renamed"] + i["recoded"] for i in report)
    return {
        "summary": {"entities": len(entities), "accounts": total, "bankAccounts": sum(banks.values()),
                    "linkedShare": round(linked / total, 3), "check": sum(i["check"] for i in report),
                    "custom": sum(i["custom"] for i in report), "templatesUsed": dict(assigned),
                    "tiers": dict(Counter(i["tier"] for i in report))},
        "families": [{"members": f, "kind": "xero-default" if sum(e in default for e in f) >= len(f) / 2
                      else "template" if f in main else "other"} for f in fams if f not in folded],
        "groups": list(groups.values()),
        "blocks": [{"key": k, "name": block_name(k), "accounts": len(block_rows[k]),
                    "entities": sorted(e for e, ts in tags.items() if k in ts),
                    "sample": [a["name"] for a in list(block_rows[k].values())[:12]]} for k in blocks],
        "templates": [{"name": n, "group": t["group"], "block": t["block"] and block_name(t["block"]),
                       "entities": assigned[n], "accountCount": len(t["accounts"]),
                       "listedForms": dict(Counter(i["listed"]["legalForm"] for i in report
                                                   if i["template"] == n and i["listed"] and i["listed"]["legalForm"])),
                       "listedIndustries": dict(Counter(i["listed"]["industry"] for i in report
                                                        if i["template"] == n and i["listed"] and i["listed"]["industry"])),
                       "accounts": listed(t["accounts"])} for n, t in templates.items() if assigned[n]],
        "blockAccounts": {block_name(k): listed(v) for k, v in block_rows.items()},
        "codesProsaicWillReplace": needs_new_code, "minorityAccounts": minority, "relations": relations, "recurringCustom": recurring, "entityReport": report,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--out", type=Path, required=True, help="New output file for the full analysis")
    parser.add_argument("--clients", type=Path, help="Optional CSV: entity, legal_form, industry, gst_registered")
    parser.add_argument("--decisions", type=Path,
                        help="JSON with template names, account edits, assignment and matching decisions")
    parser.add_argument("--maps-dir", type=Path, help="Write one code map file per entity")
    parser.add_argument("--family-threshold", type=float, default=0.45)
    parser.add_argument("--min-family", type=int, default=3)
    parser.add_argument("--block-min", type=int, default=20)
    parser.add_argument("--repeat-min", type=int, default=3)
    args = parser.parse_args()
    decisions = json.loads(args.decisions.read_text(encoding="utf-8")) if args.decisions else {}
    charts, banks = load(args.folder)
    listed, unknown = client_list(args.clients, charts) if args.clients else ({}, [])
    result = analyse(charts, banks, args, decisions, listed)
    if args.clients:
        result["summary"]["clientList"] = {"matched": len(listed), "chartsNotOnList": sorted(set(charts) - set(listed)),
                                           "listedWithoutChart": unknown}
    code_maps = [item.pop("codeMap") for item in result["entityReport"]]
    map_paths = []
    if args.maps_dir:
        used_names = set()
        for payload in code_maps:
            safe = re.sub(r"[^\w.-]+", "_", payload["entity"])
            if safe.casefold() in used_names:
                raise SystemExit(f"error: more than one entity has map filename {safe + '.json'!r}")
            used_names.add(safe.casefold())
            map_paths.append(args.maps_dir / f"{safe}.json")
    with args.out.open("x", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False)
    if args.maps_dir:
        args.maps_dir.mkdir(parents=True, exist_ok=True)
        for path, payload in zip(map_paths, code_maps):
            path.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    summary = result["summary"].copy()
    if "clientList" in summary:
        counts = summary["clientList"]
        summary["clientList"] = {
            "matched": counts["matched"],
            "chartsNotOnList": len(counts["chartsNotOnList"]),
            "listedWithoutChart": len(counts["listedWithoutChart"]),
        }
    print(json.dumps({"output": args.out.name, **summary,
                      "groups": [{"key": g["key"], "suggestedName": g["suggestedName"], "members": len(g["members"]),
                                  "clashCodes": len(g["clashCodes"])} for g in result["groups"]],
                      "blocks": [{**{k: b[k] for k in ("key", "name", "accounts")}, "entityCount": len(b["entities"])}
                                 for b in result["blocks"]],
                      "recurringCustom": len(result["recurringCustom"]),
                      "codesProsaicWillReplace": {k: len(v) for k, v in result["codesProsaicWillReplace"].items()}},
                     ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()

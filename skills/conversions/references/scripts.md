# Read the Xero exports with code

Run from the skill folder. The TypeScript balance commands require Node 22.18 or newer. Run `corepack yarn install --immutable` once to install their pinned dependencies. The chart, asset, and ledger commands below still use Python 3. Their XLSX reader uses `openpyxl` in the same Python environment. Use a private working directory for generated files. `--out` writes a new file and prints counts and totals only. Use a fresh output path when rerunning.

## Read the source files

```sh
node scripts/xero-balances-cli.ts trial-balance "Trial Balance.xlsx" --out trial.json
python3 -I scripts/read_xero_exports.py chart "Firm template.csv" --out chart.json
python3 -I scripts/read_xero_exports.py register "Fixed assets.csv" --balance-date 2026-03-31 --out register.json
```

| Command | Use this output |
| --- | --- |
| `trial-balance` | `asAt`, suggested next-day conversion date, `layout`, `rows` with code, name, type, source row key and debit/credit strings, `totals`, `isBalanced`, `bankRows`, `fxRows`, `fxRates`, currency when present, and year-to-date profit (loss if negative). Amounts are calculated from rows. With comparison columns it adds `periods`: each date's rows, totals, `isBalanced` and result, oldest first, ending with the **As at** date. Comparison columns are signed, debit positive. |
| `chart` | For a firm's template export only, never a client's chart. `hasReportCodeColumn`, `accounts` for the proposal, counts by type and row numbers for blank or unsupported codes, duplicates, bank rows and blank report codes. |
| `register` | Registered `rows` through the cutoff, `excluded` with reasons, `warnings`, distinct `assetTypes` and totals for cost, accumulated depreciation and opening value. Use the day before **C** for the cutoff, including history conversions. |

Each workbook should contain one Trial Balance. The only extra columns allowed are Xero's dated comparison columns. A signed Xero balance is read as debit-positive. Use `--credit-positive` only if the export uses that convention. If the column layout or sign convention is unclear, ask for a standard Xero export or confirmation before proposing a journal. Codes stay as text, including leading zeros. Dates are returned as ISO calendar dates. Compare the source rows and dates for any exception. Use only explicit FX row markers. Marked rows are already in the report currency, so post the amounts shown. Check that the export's `reportCurrency` matches the entity's `currency`, and ask the accountant only if they differ or the export does not state one.

## Match the accounts with balances

Run this before Approval 1 to check the firm's standard chart for this client, and again after the entity exists to build the opening-balance mapping. It reads only the accounts in the Trial Balance and, when history is in scope, the General Ledger. Unused client accounts are not in those exports, so they drop out.

```sh
python3 -I scripts/read_xero_exports.py match-accounts trial.json \
  --template-pages template-page-1.json template-page-2.json --out match.json
python3 -I scripts/read_xero_exports.py match-accounts trial.json --trial final-trial.json \
  --ledger "General Ledger Detail.xlsx" --chart-accounts chart-accounts.json --out match.json
```

Give the first Trial Balance as the file. Add `--trial` for each other Trial Balance in the plan and `--ledger` for the General Ledger Detail. Compare with the saved template before the entity exists (`--template-pages`, every page from `get_chart_template`, with the fields in step 2 below), or with the entity's chart after it exists (`--chart-accounts`, saved `list_chart_accounts` pages).

| Output | Meaning |
| --- | --- |
| `coverage` | Accounts with balances, how many matched, and bank rows set aside |
| `mappingSeed` | Trial Balance row key to chart code, for every matched account. Start the opening-balance mapping from it. With more than one Trial Balance, keys that are only unique inside one export (such as `@row-35`) are stored as `asAt:@row-35`. |
| `matches` | Matched accounts, with `basis`: `code` or `mappedCode` |
| `suggested` | Same name under another code. Confirm each one before using it. |
| `unmatched`, `ambiguous` | Accounts the accountant must place: an existing chart account, or an entity-only account. `inLedgerOnly` marks accounts with movement but no balance in any Trial Balance. |
| `bankRows` | Bank rows deduped by name, mapped through [bank setup](posting.md#bank-accounts) |
| `wrongTemplate` | `stop` is true when 3 or more matched owner accounts are equity on one side and a liability on the other. Ask the one-question stop in [the code map guide](code-map.md#how-each-stage-uses-it). |
| `missingRoles` | Required system roles the chart lacks. Only checked properly against template pages. |

## Check a saved Charts V2 template

Batch planning uses this check, which compares a full chart export with a saved template. A single-entity conversion uses the [match command](#match-the-accounts-with-balances) instead.

1. Before Approval 1, pass the full `chart.json` account list in source order to `propose_chart_template` with the workspace country. Save the response JSON privately as `proposal.json`.
2. Save each page from `get_chart_template` for the same chart ID and page size. Request `fields: ["templateUpdatedAt", "code", "name", "mappedCode", "systemRole", "isSystem", "isIncluded", "taxCodeValue", "reportGroupKey", "reportCategoryKey"]`. Use `includeLookups: false` when advertised. Keep the response envelope with its pagination and template version.
3. If available, save `list_xero_report_mappings` as `report-mappings.json`. When the tool accepts `codes`, send the distinct nonblank report codes from the export in upper case. This comparison can flag a raw report-code difference even if the proposal could not use that placement. Omit `--report-mappings` if the lookup is unavailable. Use the saved proposal and template JSON payloads directly, including the `data` wrapper when present.

```sh
python3 -I scripts/read_xero_exports.py check-chart-template \
  chart.json proposal.json template-page-1.json template-page-2.json \
  --report-mappings report-mappings.json --out template-check.json
```

Add `--code-map FILE` after checking the [code map file](code-map.md). Explicit pairs keep first claim on their targets. Check and custom rows appear in `expectedCheck` and `expectedCustom`. A stale target or unlisted Xero-default row appears in `missing`. When `wrongTemplate.stop` is true, ask the one-question stop in [the code map guide](code-map.md#how-each-stage-uses-it).

Pass every page. The command checks that all pages belong to the same template version. Where automatic matching is allowed, it tries exact code and then unique `mappedCode`. Review coverage, missing and ambiguous accounts, extra accounts, missing required system roles, tax mismatches and report placement differences. Treat `placementUnverified` and `taxUnverified` as open review items. Raw report-code placements and fallbacks are review evidence. Confirm which differences to keep and which to correct before approval. Keep the full report private.

If the proposal tool is unavailable, compare coverage, roles and report placements from the saved template and workspace mapping lookup when available. Record which checks need manual review.

## Build the approved opening journal

Create a private JSON object keyed by each trial balance row's `key`. It usually equals the Xero code. Rows without a unique code, such as banks with blank codes, have keys such as `@row-35`. Give each key the actual approved Prosaic account code after any bank account creation. Include every source row. For an approved combination, give those rows the same target and show the combination in the review.

```json
{"010":"080","416":"416","@row-35":"090"}
```

```sh
node scripts/xero-balances-cli.ts build-journal trial.json mapping.json \
  --entity-id "$ENTITY_ID" --tax-rate-id "$NO_GST_RATE_ID" --out opening.json
```

Add `--dimension-option-id ID` for each required option that applies to every line. Add `--narration` if the accountant approved different wording. The output's `journal` is the `create_journal` input with numeric amounts, date, `autoPost: true`, No GST tax mode, and compact receipt fields. Omit `fields` if the available connector has the older schema. Check `lineCount` and `totals` against the approved table. The command fails if a row lacks a mapping, the journal is unbalanced, or there are no lines to post. Zero lines stay out of the journal.

`comparison` is the input fragment for `compare_trial_balance`. It contains decimal-string source amounts and an explicit mapping to Prosaic codes. For approved combinations it nets those source rows to one comparison row per target and records the original keys in `combinations`. The posted journal keeps the individual source lines.

## Build the comparative journals

Use this instead of `build-journal` when the Trial Balance has comparison columns. It uses the same approved mapping.

```sh
node scripts/xero-balances-cli.ts build-comparatives trial.json mapping.json \
  --entity-id "$ENTITY_ID" --tax-rate-id "$NO_GST_RATE_ID" --out comparatives.json
node scripts/xero-balances-cli.ts build-comparatives year-end.json mapping.json \
  --cutoff cutoff.json --entity-id "$ENTITY_ID" --tax-rate-id "$NO_GST_RATE_ID" --out comparatives.json
```

It posts the earliest date in full, then one movement journal for each later date. Profit and loss accounts carry the full year (or year-to-date at a mid-year cutoff). Other accounts carry the change since the previous date. Retained earnings leaves out the previous year's profit, because Prosaic rolls that in at the year end, so it only carries other entries. Lines are netted per Prosaic account. When conversion falls mid-year, pass the day-before-**C** Trial Balance as `--cutoff` so the last movement reaches the conversion cutoff.

| Output | Use |
| --- | --- |
| `createJournals` | The `create_journals` input: every journal, `autoPost: true`, No GST, compact receipt fields and an `idempotencyKey` to reuse on a retry. |
| `journals` | Each date with `kind` (opening or movement), `lineCount` and debit and credit totals, for the approval table. |
| `retainedEarnings` | The Prosaic code treated as retained earnings. |
| `comparisons` | One `compare_trial_balance` fragment per date, for the tie-out at each balance date. |

Every date except the last must be a financial year end, and consecutive year ends must be one financial year apart. The last date may be a mid-year cutoff within the financial year after the previous year end (`--cutoff`). Use `--fy-start-month` for a year that does not start in April. The command finds retained earnings by its Xero name. Pass `--retained-earnings CODE` when the client calls it something else. It fails on an unbalanced year, a mapping gap, or a Prosaic account that takes both profit and loss and balance sheet rows.

## Check an approved mapping against Prosaic

Prefer the connector comparison. As a fallback save the ungrouped Prosaic trial balance JSON for the same basis and dates, including zero balances and at least `accountCode`, `debitBalance` and `creditBalance` inside `accountGroups[].accounts`.

```sh
node scripts/xero-balances-cli.ts compare opening.json prosaic-trial-balance.json --out tie-out.json
node scripts/xero-balances-cli.ts compare trial.json prosaic-trial-balance.json \
  --mapping mapping.json --out tie-out-from-source.json
```

Read `differences`, `missingInProsaic`, `extraInProsaic` and side totals before reporting a tie. Compare report placement separately. Use `--tolerance 0.01` only for an approved tolerance. A balanced export is a prerequisite, not evidence that the Prosaic accounts match. Use test data when rehearsing writes, and ask separately before cleaning up any temporary entity.

## Check a code map file

Run this when a code map file is attached. It covers checks 1, 3 and 4 of [the code map guide](code-map.md#checks-before-the-file-is-trusted), and seeds the opening-balance mapping.

```sh
python3 -I scripts/read_xero_exports.py code-map "Example Entity.json" \
  --entity "Example Entity" \
  --template-pages template-page-1.json template-page-2.json \
  --trial trial.json --out code-map-check.json
```

`--entity` is this client's name. All other options are optional, and a check is skipped when its input is missing.

| Output | Meaning |
| --- | --- |
| `checks` | Version and entity name checks, `templateId`, `tier`, `legalFormUnclear`, `likelyNotGstRegistered`, and any `templateCodesClaimedTwice` or `templateCodesMissing` when detected |
| `fallback` | Reasons the file cannot be trusted. Empty when it can |
| `newInXero` | With `--chart` only: non-bank accounts in a chart export that the file does not list. A conversion uses `unresolvedRows` instead. |
| `counts` | Linked, to check, custom, unused, own names, mapped codes, and mapped codes that do not fit |
| `mappingSeed` | Trial Balance row key to template code, for usable pairs in this client's `map`. Pass the template pages to check whether each target still exists. |
| `customRows`, `checkRows`, `unresolvedRows`, `bankRows` | Trial Balance rows still needing the created custom account, a reviewed `check` decision, a decision for an account absent from the file, or the bank mapping. Do not auto-match `checkRows` by code. |
| `isTrusted` | True when `fallback` and `newInXero` are both empty |

Check 2 (the template exists) needs `get_chart_template`. Run it separately.

## Check a General Ledger before import

Run this before the accountant imports history. It reads the General Ledger Detail export (xlsx or csv), checks it, and rolls the opening Trial Balance forward through the ledger to the final Trial Balance. A tied roll-forward means the tie-out after import should pass.

```sh
python3 -I scripts/read_xero_exports.py gl-check "General Ledger Detail.xlsx" \
  --opening-tb opening-trial.json --final-tb final-trial.json \
  --mapping mapping.json \
  --conversion-date 2026-04-01 --fy-start-month 4 --out gl-check.json
```

`--opening-tb` is the Trial Balance at **B**, and `--final-tb` is the one at the day before **C**, both read with `trial-balance`. `--mapping` is the approved mapping (Xero code or bank name to Prosaic code, bank rows by name too). All options except the file are optional. Leave out what you do not have yet, and the matching checks are skipped. `--fy-start-month` is the client's financial year start month (default 4 for NZ).

| Output | Meaning |
| --- | --- |
| `from`, `to`, `lineCount`, `journalCount` | Date range and size. Over 20,000 lines or 10 MB means split by financial year (`importLimits`). |
| `unbalancedJournals`, `linesWithoutJournalId` | Both should be empty or zero. |
| `accountsNotInChart` | With `--chart` only. A conversion uses `accountsWithoutTarget` instead. |
| `bankAccounts` | Bank rows have a blank Account Code in the ledger. Map them by name. |
| `gstLinesOnOrAfterConversion` | Should be 0. |
| `trackingTransferLines` | Lines on Xero's Tracking Transfers account. More than 0 means the client uses tracking categories. See [tracking categories](convert-entity.md#tracking-categories). |
| `importAccounts`, `accountsWithoutTarget` | Every ledger account with its line count, net amount and mapped target. List the unmapped ones for the accountant. |
| `rollForward` | Opening balance plus ledger movement against the final Trial Balance, per account. Retained earnings includes closed-year profit and loss. `differences` should be empty or explained, and `isTied` is true when they are. |

A difference that only moves amounts between profit and loss and retained earnings, and nets to zero, is usually a year-end currency revaluation. Show it to the accountant, record it, and accept it only on their approval. The console summary prints counts only. Keep the JSON private.

## Read report categories

Prefer [connector filters and fields](posting.md#look-up-report-categories). If those options are unavailable, save the full `list_report_categories` response privately and read it with code:

```sh
python3 -I scripts/read_xero_exports.py categories report-categories.json --find software
python3 -I scripts/read_xero_exports.py categories report-categories.json --group exp.operating
```

`--find` matches words in category names or keys. `--group` shows only categories allowed under that group key. Each matched category lists its allowed groups and default group. With neither filter, the script prints the groups and the category count.

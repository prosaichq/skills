# Posting through the connector

Use the advertised schema for each tool. Read [tools and fallbacks](setup-and-handoffs.md#tools-and-fallbacks) when a tool or parameter is absent.

## Approvals

- Show the full accounting effect and all writes before asking. For `update_entity` show old and new values. For a shared template edit show affected entities and get explicit approval for propagation.
- For journals show all lines and totals. Use `autoPost: true` once approved, or `false` if the accountant wants a draft to post in Prosaic. Check saved journals before retrying a timed-out single create. Correct a wrong posting in Prosaic.
- For `delete_entity` require a specific request and a separate approval naming the entity and its accounting data. Only offer this for a redundant entity created in this run, after verifying it has no posted journals, other accounting data or active use. Treat it as permanent. The API queues deletion and returns `data.jobId`. That is a receipt for the request. Check the entity is gone before reporting completion. Keep existing or posted entities for correction or a handoff to Prosaic.

## Entity

Call `get_current_workspace` before looking up clients, entities or templates. Keep the returned ID, name and country. If the accountant named a different workspace, ask them to reconnect to it. If the destination is unclear and `otherWorkspaceCount` is positive or missing, ask which workspace to use. If the count is zero and they did not name a workspace, show the connected workspace in Approval 1.

Before creating setup records, check that each create tool you need exposes `expectedWorkspaceId`. If the workspace tool or a required field is missing, refresh the tool list or reconnect. If either is still missing, hand off the setup in Prosaic. Verify the workspace again if the connection changes after review. If the destination changes, redo the workspace-specific lookups and get approval for the new setup.

1. **Clients and entity.** Use `list_clients` by exact email, then check names and already-linked accounts. Note that `create_client` returns an existing client with the same email without saying so, and the email filter on `list_clients` can return nothing for it. If the returned client's name is not the one expected, stop and ask the accountant before using it. Show any email mismatch. For a new client include `create_client` and the `sendInvite` choice in Approval 1. Confirm the returned client's identity before continuing. Use `list_entities({clientId})` to identify a suitable existing entity. Confirm names and IDs when there are multiple clients or entities.
2. **Chart.** Every workspace uses Charts V2. Do not check for it. Use the firm's standard chart chosen in [Choose a template](template-selection.md). If the accountant supplied a [code map file](code-map.md), use its template. Never create a template for this entity. An existing entity can have a template applied in the app if it needs one. Use the entity's saved chart for posting.
3. **Industry code.** A recognised Business Industry Classification code is required for every `create_entity`. For a NZ business with a known 13-digit NZBN use `get_nzbn({nzbn})`. Otherwise use `search_nzbn({query})` with the legal name, disambiguate the result, then fetch details if needed. Show the matched business and code in Approval 1. A match the accountant has confirmed (an NZBN they gave, or an approved proposal that shows it) needs no second confirmation of the code. Use `search_industry_codes({query})` with the business activity or known code when the NZBN record is missing or inconclusive. The NZBN endpoints accept a business name or NZBN, so use these even if you know the GST or IRD number. The shared NZBN limit is 30 requests per workspace per minute. Respect a 429 and any retry time. If a lookup is unavailable, obtain a confirmed valid code from the accountant or complete the setup in Prosaic.
4. **Write the approved setup.** Create the client and template only if needed, then call `create_entity` with `expectedWorkspaceId`, `name`, `type`, `accountTemplateId`, `industryCode`, confirmed `clientIds`, and `conversionDate: C`. Include confirmed `nzbn` and applicable `isGstRegistered`, `gstNumber`, `gstPeriod`, `gstFilingStartDate` and `autoCreateGstReturns`. The GST start date must follow the agreed filing calendar and be on or after **C** for this workflow. Set `autoCreateGstReturns` from the accountant's explicit answer. Never default it. Enable it only with complete approved settings (GST number, period and filing start date). Use real GST details. A placeholder number can lead to filing errors. Pass the verified workspace ID as `expectedWorkspaceId` to each `create_client`, `create_chart_template` and `create_entity` call. On `WORKSPACE_MISMATCH`, stop the setup and verify the approved destination and the connection before retrying. Check which earlier setup writes succeeded before resuming.
5. **Read back and correct.** Call `list_entities({entityId})`. Compare `currentTemplateId`, clients, name, dates, registration, GST number, `gstPeriodMonths` (a number on reads), `autoCreateGstReturns`, industry code and NZBN. Check currency and the 1–12 financial-year start month for reporting. Use `settingsUrl` for a handoff. `update_entity` patches only supplied fields: `name`, `conversionDate` (date or null to clear), `gstFilingStartDate` (date), `gstNumber`, `isGstRegistered`, `gstPeriod` (string), `autoCreateGstReturns`, `industryCode` and `nzbn`. Changing the conversion date changes the bank activity cutoff. Check the effect on existing books and show it for approval. A `GST_FILING_SETTINGS_CONFLICT` can mean the new schedule overlaps a finalised return. Give the safe start date from the error if supplied, and hand off any decision about returning finalised periods to draft. For `ENTITY_SETTINGS_CONFLICT` reread and propose any remaining difference. For unpaid invoices, use the accountant's confirmation of the source basis.

For both new and existing entities, read `list_dimensions` for required journal and asset dimensions, and check existing journals, fixed assets and invoices as relevant before proposing duplicates. Resolve the No GST tax rate from the entity's `taxRates` in `list_entities` using the entity's country and rate code. Keep the returned ID for journal lines.

## Import a firm template

Use this only to bring one of the firm's own standard templates into Prosaic, from its Xero Practice Manager export. Never use it for one client's chart. The app's **Charts → New template → Import from Xero** does the same job and is the simpler route.

1. Read the firm's template export with the [`chart` command](scripts.md#read-the-source-files). Use its Report Code column when present. For `propose_chart_template` send `{country, accounts}` with the workspace country (`NZ` or `AU`) and rows in source order. Each input row has `name` and `type`, with `code`, `taxName`, `reportCode` and `description` when present. The call is read-only. It returns proposed rows with `sourceCode`, `code`, `mappedCode`, group/category keys, machine `taxCode`, role, `isBank` and placement `source` (`endpoint`, `fallback` or `none`). Use `exceptions.accounts` and `exceptions.missingRequiredRoles` to drive the review. Without a Report Code column, every placement needs review, so ask whether the firm can export it with report codes.
2. If the proposal tool is missing, use `list_xero_report_mappings` for the workspace's country and match trimmed, uppercased report codes. Validate against `list_report_categories` and show any uncovered or incompatible assignments for the accountant to decide. If the lookup or validated write is unavailable, use the [app handoff](setup-and-handoffs.md#charts-v2-app-handoff).
3. Review every included row. When placements need the accountant's decision, put them in the [placement spreadsheet](placement-review.md) and use only that for the review. Flag all fallback or missing placements, unknown GST labels, blanks, duplicates and role conflicts. Use the required roles from the current proposal, reporting choices and write validation. The current required set is GST, Accounts Receivable, Retained Earnings, Historical Adjustment and Rounding. Add approved missing system accounts from a suitable current template. Use the account's original non-numeric code as `mappedCode` where needed. Leave bank rows out of the template. Each entity gets its own bank accounts.
4. After approval call `create_chart_template` with the verified `expectedWorkspaceId` and the approved name, description and included accounts. Set `isIncluded: true` and supply the target `code`, `name`, `groupKey`, explicit `categoryKey` (null only where allowed), machine `taxCode` and any `systemRole`, `description` and `mappedCode`. For NZ, examples include GST on income `NZ_GST_15_INC`, GST on expenses `NZ_GST_15_EXP`, No GST `NZ_GST_0_NONE`, and zero-rated `NZ_GST_0_ZERO`. Check the jurisdiction and label against the allowed tax codes.
5. Verify the saved chart and record its ID as one of the firm's standard charts. The validated save can be used immediately. Give the optional editor link `https://app.prosaic.works/charts/{chartId}` using the returned ID on production, or the corresponding app origin for other environments. It opens in the template's owning workspace for an authorised user. Check that the write response’s `data.workspace.id` matches the approved workspace before using `data.id` for the entity.

For placement validation, use [Look up report categories](#look-up-report-categories).

Read `get_chart_template` rows through all pages for a review. Here `taxCode` is the display label and `taxCodeValue` is the machine code to send as `taxCode` in a write. For a version-only read use `fields: ["templateUpdatedAt"]`. For a full replacement use `get_chart_template({chartId, editable: true})` and base `update_chart_template` on the complete `editable` object, keeping the template and row versions, stable IDs, and all included rows. If `editable` is null, use the editor or a supported single-account tool. Where possible, use `add_template_account` or `update_template_account` for a single-row change with the current expected version and applicable row or reporting expectations. Valid saves propagate through the same rules as the app, including locked accounts. Reread after a conflict and show any material change before retrying.

### Look up report categories

- Omit `entityId` when preparing a workspace template. Pass it when reviewing an existing entity.
- Find categories with `{find: "software", fields: ["key", "name"]}`. Use `group: "exp.operating"` for eligible categories or `keys: ["exp.software"]` for exact keys. Filters combine. Check `data.warnings` for unknown keys.
- For the full placement sheet, request `fields: ["groups", "key", "name", "allowedGroupIds", "defaultGroupId"]`. Match the category's group IDs to `data.groups[].id` and check `isAssignable` and `allowGroupOnly`.
- If the connector lacks these options, save the full response privately and use the [categories command](scripts.md#read-report-categories).

## Bank accounts

- Use `list_client_bank_accounts` and the entity's `bankAccounts[].entityAccount` from `list_entities` to find matches. Offer to link an unassigned account with `link_bank_accounts`. Flag accounts attached to another entity. Confirm the source bank row and owner before using an account.
- After Approval 2, use `create_bank_account` for a confirmed unconnected NZ account. Supply `entityId`, `clientId` and the full NZ `accountNumber` (bank, branch, seven-digit account and two- or three-digit suffix, format `BB-bbbb-aaaaaaa-SS`). `name`, `institution` and an approved `mappedCode` are optional. Pass `name` only, and leave `institution` out. The chart account is named from institution plus name, so passing both can repeat the institution name. Mask numbers in review output. Use the returned `chartAccountCode` as `entityAccountCode` on journal lines. Use the returned `chartAccountName` for read-back and `chartAccountId` for ID-based tools. If the connector response lacks the code, match `chartAccountId` to the saved chart. If a separate lookup is needed, request `id`, `code` and `name` from `list_chart_accounts`.
- A later Akahu feed can attach in place for the same client when the normalised full number has a unique eligible match. A foreign-currency row can go straight to a confirmed linked account. The create tool accepts a full NZ account number and has no currency input. If the account uses foreign details or the number is unavailable, show the approved suspense fallback and record a reclass journal dated **B** once the target exists. Keep the balance in the export's base currency, with the FX note from the file.

## Map Xero accounts to the entity chart

Map only the accounts in the Trial Balance and, for history, the General Ledger. Use the entity chart as it stands after approved saves. With `list_chart_accounts`, request `id`, `code`, `name`, `type`, `taxCode`, `systemRole`, `mappedCode`, `reportGroupKey` and `reportCategoryKey`, and save every page privately. If a verified [code map file](code-map.md) is available, start with its `mappingSeed` and resolve the rows it leaves for review. Otherwise run the [match command](scripts.md#match-the-accounts-with-balances) with `--chart-accounts`. It matches the exact code, then a unique `mappedCode`, and offers name matches as suggestions only. Flag multiple candidates or unresolved names. Map bank rows to the linked chart accounts, including blank-code rows. Use saved system roles for special accounts. Keep one approved mapping per export and refresh it after chart edits.

Use the parser's unique row `key` as the mapping key and the actual Prosaic posting code as the value. For example, Xero `SALES` may map to Prosaic `410` when it carries `mappedCode: "SALES"`. Use the same approved mapping for journal construction and tie-out. The script records intentional combinations and handles bank row keys without inventing a source account code in the ledger.

## Balances

1. Build the journal with [the script](scripts.md) from the checked export, approved mapping, entity ID, and No GST rate ID. Use its debit and credit totals for approval and its exact lines for posting. Include required dimension option IDs. Date the opening journal at **B** when there are no earlier comparatives, or at the earliest approved comparative date.
2. Use `create_journal` with `autoPost: true` and `taxMode: "NO_TAX"`. Every money line carries the entity's No GST `taxRateId`. Post the full profit and loss balance in the file. Report its year-to-date result and how the result rolls into Retained Earnings at the financial-year boundary. Use the amounts shown for marked FX rows. For the history option, only post balances through **B**, then bring the rest across with the history import.
3. For comparative years, run the [comparatives command](scripts.md#build-the-comparative-journals) instead of `build-journal`. It posts the earliest year end in full, then one movement journal per later year end: the full year for profit and loss accounts, and the change for other accounts. When the day before **C** is not a year end, pass that Trial Balance as `--cutoff` so the final movement brings balances from the last year end to the conversion cutoff. Prosaic rolls each year's profit into retained earnings itself, so the retained earnings line carries only other entries, such as dividends posted straight to it. Show any such line for review. Post its `createJournals` input with `create_journals` and reuse the same `idempotencyKey` on a retry of the same set. Read back the receipts and tie out each balance date with its `comparisons` entry.

## When an account doesn't match

- If a suitable account exists, propose `update_chart_account` for its name, description, mapped code, tax code or reporting. Set `reporting: {groupKey, categoryKey, expected}` only for an approved reporting change. `expected` is the saved pair or null if unassigned. Reread and show the revised proposal after a stale edit.
- For a client-only account, use `create_chart_account` with a supported unique code, validated tax code, the approved report pair and the Xero code as `mappedCode`. The code must not clash with a template account. Change the shared template only when the firm wants the account for every client on it, and then use the versioned template tools and verify propagation. If no supported write is available use the [app handoff](setup-and-handoffs.md#charts-v2-app-handoff).
- For a bank row offer [bank setup](#bank-accounts) first. If the right account cannot be created, show the proposed suspense or approved combination and the later reclass needed.

## Fixed assets

1. Check the parsed register. Include Registered assets through the day before **C** (through **B** for a simple conversion). A later purchase is a normal purchase after conversion, even if Draft. For a real pre-cutoff draft, have the accountant register it in Xero and re-export. For depreciating assets, resolve unmatched `DepreciationToDate` before writing. A new export may also be needed for history. Check fractional lives, unsupported methods, and any cost limit with the accountant.
2. Match the parsed asset type and derived settings to `list_fixed_asset_types`. Name each type by asset class ("Computer Equipment"), not by a Xero type label or an item name. For a missing type, confirm the method, rate or whole-year life, and the cost, accumulated depreciation, expense and optional private-use accounts. Default the accumulated depreciation account to the one the Xero chart already uses for that class and do not ask about it. Ask only if the chart has no suitable account. If the type has conflicting settings across source rows, show the difference and agree the default. Create only missing types with `create_fixed_asset_type`.
3. Check for duplicate asset numbers with `list_fixed_assets`. Map the register rows to draft fields and show the full import and separate activation as part of Approval 2 when possible.

| Prosaic input | Source |
| --- | --- |
| `name`, `assetNumber`, `description` | AssetName, AssetNumber, Description |
| `purchaseDate`, `purchasePrice` | Original purchase date and original cost |
| `startDate`, `accumulatedDepreciationAsAt` (bulk) | **C**, and its preceding day for the amount already claimed |
| `initialAccumulatedDepreciation`, `residualValue` | AccumulatedDepreciation and Book_ResidualValue |
| `depreciationMethod`, `depreciationRate` or `usefulLifeYears` | Straight Line → `straight_line`, Diminishing Value → `diminishing_value`, No depreciation → `none`. Send the rate as a percent or whole years. Omit both for `none`. |
| `entityFixedAssetTypeId`, `dimensionOptionIds` | Confirmed type and required dimension options |

4. Use `import_fixed_assets` with mapped `assets` (up to 100 at once) and optional `filename`. It takes structured rows. Handle each `created`, `exists` or `error` result individually. Verify an existing asset belongs to this import before reusing its ID. If the bulk tool is absent, use `create_fixed_asset` as a draft for each approved row and check with `get_fixed_asset`. Correct verified drafts with `update_fixed_asset` after approval. Halt on unresolved errors instead of activating unverified rows.
5. Call `activate_fixed_assets({entityId, assetIds})` with approved drafts, at most 100 per call. Check each result. Imported opening cost and depreciation are already in the ledger, so activation with those inputs posts no purchase or opening depreciation journal. If activation is unavailable, use **Fixed Assets → Bulk actions → Activate**. For individual activation leave **Create Purchase Journal** off. Read the active assets and use the [schedule check](#tie-out).

## Unpaid invoices and bills

Creating invoices and bills through the connector keeps each line's tax code, the source document number and the link to the contact. Invoices and bills follow the same steps. Confirm the accountant has verified the Xero payments basis before importing either.

1. **Check for doubles:** compare the export with `list_invoices` or `list_bills`, so nothing is created twice.
2. **Match contacts:** use `list_contacts`. Every invoice needs a customer and every bill a supplier. Show any missing ones, and create them with `create_contact` once approved.
3. **Show the proposal:** one row per document with number, contact, issue date, due date, amount due, tax and account. For a part-paid document, use one line for the balance owing, and ask them to confirm its tax treatment.
4. **Pilot one of each:**
   - Invoice: after approval, call `create_invoice` with its Xero `invoiceNumber`, `contactId`, `taxMode`, and lines carrying `taxRateCode`, `taxRate` and `entityAccountId`. The invoice isn't emailed to the recipient.
   - Bill: after approval, call `create_bill` with its `issueDate`, `dueDate`, `contactId`, Xero number as `supplierInvoiceNumber`, `taxMode`, and lines carrying `taxRateCode`, `taxRate` and `entityAccountId`. This saves a draft. Then call `approve_bill`, which posts it.
5. **Verify the pilot:** check the amount due with `get_invoice` or `list_bills`, and confirm it posted to Accounts Receivable or Accounts Payable on its issue date with `get_general_ledger_entries`. If an invoice posted nothing, the beta isn't on: stop, ask them to void the invoice in Prosaic, and hand off to Prosaic support. If `approve_bill` refuses because the entity has no Accounts Payable account, leave the draft, and hand off the chart fix before going on.
6. **Create the rest:** after a further yes, create them one by one, approving each bill as you go, and report each result. If one fails, stop and show what succeeded, so nothing is created twice on a retry.
7. **Post the reversals:** build them from the documents you created, using the rules in Stage 6. Check that the credits to Accounts Receivable total the invoices' amount due, and the debits to Accounts Payable the bills' amount due, then post them as for journals.

Done when the open invoices' total amount due equals the Accounts Receivable balance, and the open bills' total the Accounts Payable balance, at the day before `C`.

## GL import

Run this pre-flight before they upload the file. Start with `gl-check` ([usage](scripts.md#check-a-general-ledger-before-import)), which covers steps 1 and 2 below, the import limits and the roll-forward:

1. Confirm the dates run from the day after `B` to the day before `C`, with no GST-coded lines on or after `C`.
2. Use [the approved entity mapping](#map-xero-accounts-to-the-entity-chart) for every distinct account in the file.
3. For accounts with no match, use [When an account doesn't match](#when-an-account-doesnt-match).
4. If Tracking Transfers appears and the chart has no suspense account, propose creating one.

Upload the original file so Prosaic can check Xero’s totals. Start with **Account code** for a template that preserved Xero codes, or **Mapped code** for an alias-based template. The importer checks one field at a time. Use the approved mapping to verify automatic matches and assign the remaining rows.

Afterwards, run [Tie-out](#tie-out) at the day before `C`. Check `get_general_ledger_entries` if a line does not match.

## Tie-out

1. For each approved date, call `compare_trial_balance` with `entityId`, `reportMode: "cumulative"`, `asOfDate`, and the script's `comparison.rows` and `comparison.mapping`. Each row has a unique source `code` and decimal-string `debit` and `credit`, or one signed `balance` (debit positive). Request `includeReportPlacement: true` and compare the returned assignments with the approved ones. Start at zero tolerance. Ask for approval to accept any rounding difference and record the exact amount.
2. Supply all approved pairs, including codes that stayed the same. With `mapping` present, an omitted source row appears in `unmappedXero` and prevents a tie. If the target is absent, `missingInProsaic` gives the requested code. The tool reports `differences`, `extraInProsaic`, `ambiguous`, matched count and separate debit and credit totals. Use the script's grouped rows for approved combinations, since multiple source entries claiming one target would be ambiguous. Retain the original lines in the private tracker. Monetary equality and the placement check are separate checks.
3. For an all-zero Prosaic report against non-zero Xero amounts, the connector retries once after 30 seconds if it confirms that recently posted journal lines are missing from the report. If it returns `TRIAL_BALANCE_NOT_READY`, mark the as-at tie-out pending and verify the journal ID, date and posted status with `list_journals`. Repeat the same comparison once the report has caught up. If the error persists, give the entity, journal and as-at dates to Prosaic through an approved support channel. If the periods are comparable, check the financial-year movement through the as-at date separately. Use `reportMode: "movement"` with `from` and `to`, and calculate the start from the entity's financial year. A movement match leaves the as-at tie-out open.
4. If the compare tool is absent, get an ungrouped `get_trial_balance` with `includeZeroBalances: true` and save it privately. Compare with the [script](scripts.md#check-an-approved-mapping-against-prosaic). Use report keys or saved chart assignments for placement. At the asset cutoff compare the register with the balance sheet and the converted asset rows in `get_depreciation_schedule({entityId, startDate: C, endDate: C})`. Compare cost and `openingValue`, and check opening accumulated depreciation as cost less opening value, or against `accumulatedDepreciation` when there's no subsequent depreciation. Inspect exceptions and keep differences separate from the ledger.
5. Compare each bank statement and, if applicable, Aged Receivables and Aged Payables at the cutoff. Sum the amount due from `list_invoices` against Accounts Receivable, and from `list_bills` against Accounts Payable. Use the app for reports the connector cannot see. If the bank statement balance differs by the net movement from the history import while the ledger agrees, note the possible batch journal difference for Prosaic to check. Offer `upload_file` for the approved exports and give one list of remaining actions.

Example comparison inputs for one approved source-to-target pair:

```json
{
  "entityId": "<entity-id>",
  "reportMode": "movement",
  "from": "2025-04-01",
  "to": "2026-03-31",
  "rows": [{"code":"010","debit":"125.00","credit":"0.00"}],
  "mapping": {"010":"080"},
  "includeReportPlacement": true
}
```

Use the complete trial balance in a real tie-out. Use the movement form only for a comparable movement period.

## Response fields and large results

Use opt-in `fields` where advertised. Select only the fields needed and retain pagination for full reviews. Field selection applies to the MCP result. It does not change the input or the accounting work.

| Tool | Useful fields |
| --- | --- |
| `list_chart_accounts` | `id`, `code`, `name`, `type`, `taxCode`, `systemRole`, `mappedCode`, `reportGroupKey`, `reportCategoryKey` |
| `get_chart_template` | Add `taxCodeValue` and `isIncluded` for review, or request only `templateUpdatedAt` for version. Use `editable: true` for the complete write payload. |
| `get_trial_balance` | `accountCode`, `debitBalance`, `creditBalance`. Add `reportGroupKey` and `reportCategoryKey` for review. |
| `list_journals`, `create_journal`, `create_journals` | `id`, `status`, `date`, `lineCount`, `totalDebits` and `totalCredits` for receipts. Request `lines` only for individual postings. For bulk, requesting lines or derived totals fetches the saved lines upstream. |
| `get_ledger`, `get_general_ledger_entries` | `journalId`, `debit`, `credit` plus `entityAccountId` for ledger entries, or `date` and `account` for the general ledger report. |

Use compact receipts in chat. Save large results privately and summarise with code, including when the connector has no `fields` option. Keep raw customer data out of chat and public artifacts. Request the full rows only to verify details or diagnose a difference. Count results over 15,000 characters in the conversion tracker.

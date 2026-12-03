---
name: prosaic-xero-conversion
description: Guide an accountant through a Xero-to-Prosaic conversion using exported files and the Prosaic connector. Use for opening balances, chart and entity setup, fixed assets, optional history or unpaid invoices, and conversion tie-out.
---

# Convert a client from Xero to Prosaic

Work on one client conversion at a time. Use the attached Xero exports as source data and the Prosaic connector for reads and approved writes. When resuming a conversion, check earlier receipts and continue at the first incomplete checkpoint. [Conversion guide](https://help.prosaic.works/article/126-converting-a-client-from-xero-to-prosaic)

## Stage 1 · Get the files and agree the dates

1. The first reply asks for everything, so the accountant answers once.
   - **Always ask the scope in this first reply** (see the scope table below), as a multi-select question with the four scope options, even when the accountant's request seems to imply one. Opening balances and the asset register are the default. Asking later means new exports and a re-plan.
   - If the host has a question tool, use it for every decision with a fixed set of answers: scope, GST period (for a GST-registered client), whether GST returns should be created automatically (`autoCreateGstReturns`, no default), and whether to send the client an invite. Never put a free-text item (names, emails, numbers, file requests) inside a question-tool call. Ask those in the chat text of the same reply. Use plain text for everything when there is no question tool.
   - Ask in text for: each client's full name and email; the GST number; the NZBN if the accountant knows it; the institution, name and full NZ account number of every bank account, or that there are none. Expect these in any format: a list, a table, a pasted statement header, a screenshot. Do not require a particular layout. Also ask for a **Trial Balance** Excel export for one date with no comparisons (Reporting → All reports), a **Chart of Accounts** CSV with a **Report Code** column, and the **fixed asset register** CSV or confirmation there are no assets. A standard single-organisation Xero chart export often has no Report Code column, so tell the accountant to export it from the client's chart template in Xero HQ or Xero Practice Manager ([export guide](https://help.prosaic.works/article/163-how-do-i-export-a-xero-chart-of-accounts-with-report-codes)).
   - Do not ask what the business does. If the accountant gave an NZBN, or `search_nzbn` on the legal name returns exactly one registered match, take the industry code from that NZBN record and show the match in the proposal. Treat the NZBN as confirmed once the accountant has given it or approved the proposal that shows it, and do not ask again about the industry code. Ask about the business only when the NZBN match is missing or ambiguous.
   - Request the files for every chosen scope together (see Stage 3), so the accountant exports once. If the firm ran the bulk chart template skill, ask them to attach this client's [code map file](references/code-map.md) with the exports.
2. Read the exports with [the script](references/scripts.md). Show the table below from its output. Keep client data and detailed mapping tables private.

| Show | Derive from |
| --- | --- |
| Balance date **B**, proposed conversion date **C** | Trial Balance **As at** date and the next calendar day |
| Column layout, debits, credits and difference | Trial Balance headers and calculated totals |
| Bank rows, FX rows and quoted rates | Account type **Bank**, row markers **[FX]** and the footer |
| Depreciation through the day before **C** | Register **DepreciationToDate** |
| Asset types, methods and rows acquired after the cutoff | Register type, rate or life, and purchase dates |
| Chart exceptions | Missing **Report Code** column, blank, non-numeric and duplicate codes, and Trial Balance codes or bank names without chart counterparts |

3. Ask only for unresolved decisions. Group up to four topics in one question call if available, or one message. Confirm the client and dates. Do not ask about choices that have a safe default. Match each Xero bank row to the accountant's bank details. Where the name or the account number matches exactly, use it. Otherwise use judgement (institution, currency, the words in the names), show your best guess for each such row in the proposal marked as a guess, and ask the accountant to confirm the pairings in the approval question. Ask a separate question only when you cannot form a guess, and never post a guessed pairing without that confirmation. State the other defaults in the proposal and change it only if the accountant objects, for example that Xero GST returns are filed through the day before **C**, that bank rows without usable account details post to Suspense for a later reclass, and that foreign-currency rows post at the base-currency amount shown. If the client is GST registered, ask whether Prosaic should create a GST return automatically for each period (`autoCreateGstReturns`). It needs the GST number, period and filing start date. Explain it in plain words, and make clear that it only creates the returns. Do not default it. Ask for any intake item still missing, such as the actual GST number or full NZ bank account numbers, in the same message. If the scope includes unpaid invoices, confirm the Xero GST accounting basis solely for that decision. Ask for any remaining setup details in one final round before the first write. Use the recommended option for an omitted optional choice, and say which one. Required facts, the automatic GST return choice and write approvals need an explicit answer.

| Scope | What comes across |
| --- | --- |
| 1. Opening balances | Entity, chart, bank accounts, one trial balance and the asset register |
| 2. Comparatives | Earlier year-end trial balances, in addition to opening balances |
| 3. Unpaid invoices | Open sales invoices for a client on Xero's payments basis, if requested |
| 4. Transaction history | An earlier balance date and a General Ledger Detail import until the day before **C** |

Choose any combination of extras. For scope 4, agree **B** as the earlier opening balance date and **C** from the day after the last day of Xero history. The register and final trial balance are as at the day before **C**. For comparatives record each additional balance date. If the accountant wants to export from Prosaic instead, use [the export guide](https://help.prosaic.works/article/125-exporting-client-data-to-another-ledger).

**Checkpoint** Confirm scope, clients and dates before any Prosaic write. Use code to cross-check the parsed Trial Balance codes and bank names against the chart export. Show any coverage gaps and confirm both exports belong to the conversion. Resolve unbalanced or unclear exports first. For Charts V2 setup, request a fresh chart export if the Report Code column is missing, and send the [export guide](https://help.prosaic.works/article/163-how-do-i-export-a-xero-chart-of-accounts-with-report-codes) with that request.

## Stage 2 · Set up the entity

Check the available Prosaic tools, allowing for connector prefixes. Load the schemas for every tool the scope will need in one ToolSearch call, and use the parameter names they list instead of guessing. For opening balances plus the asset register that is: `get_current_workspace`, `list_clients`, `create_client`, `list_entities`, `create_entity`, `search_nzbn`, `get_nzbn`, `search_industry_codes`, `list_chart_templates`, `get_chart_template`, `list_xero_report_mappings`, `propose_chart_template`, `create_chart_template`, `list_dimensions`, `list_gst_returns`, `create_bank_account`, `list_chart_accounts`, `create_journal`, `compare_trial_balance`, `get_trial_balance`, `list_journals`, `list_fixed_asset_types`, `create_fixed_asset_type`, `import_fixed_assets`, `list_fixed_assets`, `activate_fixed_assets` and `get_depreciation_schedule`. Add the tools for any extra scope in the same call. Read [tool availability and handoffs](references/setup-and-handoffs.md#tools-and-fallbacks) and give a one-line summary of any manual work needed for the chosen scope. If the connector is absent or signed out, use [Connecting Prosaic](references/setup-and-handoffs.md#connecting-prosaic).

For Charts V2 setup or review, include `list_report_categories` in the same ToolSearch call.

Follow [Entity](references/posting.md#entity). Verify the destination workspace before looking up clients or templates. Then look up the clients, take the industry code from the confirmed NZBN match, as in Stage 1. Before Approval 1, prepare a new template or run the [saved template check](references/scripts.md#check-a-saved-charts-v2-template) when reusing a Charts V2 template. When the proposal has accounts without a report placement, or the accountant wants to review the placements, use the [placement spreadsheet](references/placement-review.md). Do not build an HTML page or a chat table for this. After the entity exists, run `list_gst_returns` for a GST-registered client to confirm the filing calendar.

**Approval 1** Show one proposal covering the destination workspace, the client and any invite, the chart template, and the entity settings. Include the entity name, conversion date, GST filing start date, GST number when applicable, GST registration and period, whether GST returns are created automatically (`autoCreateGstReturns`) and industry code. Include before and after values for an existing entity. After approval, save in dependency order and read the entity back with `list_entities`. Show any correction before asking to write it. Give the settings link for a refused or unsupported edit.

**Checkpoint** The entity read-back agrees with the approved setup. A validated Charts V2 save is eligible for provisioning straight away. Give the chart editor link for optional inspection. Carry the proposed bank accounts into Approval 2. When the journal totals do not depend on bank codes still to be assigned, show Approval 2 together with Approval 1 so the accountant approves once, and make the writes in dependency order.

## Stage 3 · Collect any extra exports

Stage 1 already collected the opening Trial Balance, Chart of Accounts and register. Request only files still needed. In Xero, reports are under **Reporting → All reports**.

| File | Export | When |
| --- | --- | --- |
| Trial Balance at each earlier balance date | Trial Balance, no comparison columns | Comparatives |
| Trial Balance at the day before **C** | Trial Balance for final tie-out | History |
| Fixed asset register at the day before **C** | Fixed assets page, CSV | If the initial register uses a different cutoff |
| Sales invoices awaiting payment | Invoices → Awaiting Payment | Unpaid invoices |
| General Ledger Detail | Day after **B** to day before **C**, all columns including Account Code and Journal ID, grouping set to None | History |

**Checkpoint** Every required file has been checked for its date and scope.

## Stage 4 · Map and post balances

Follow [bank accounts and balances](references/posting.md#bank-accounts). Show the mapping and any exceptions, including the named destination for each blank-code bank row, any suspense or combined postings, and the FX amounts in the export's base currency. Include the full profit and loss balances shown in Xero and explain the year-to-date result and financial-year rollover when applicable.

If the accountant supplied a [code map file](references/code-map.md), use its Stage 4 instructions before deriving the opening-balance mapping. Look up `preview_chart_changes` and `apply_chart_changes` when it proposes entity chart edits.

**Approval 2** Show the bank links or placeholders, any chart changes, the opening journal and any comparatives, and the fixed asset types, drafts and activation if the details are ready. Put the debit and credit totals side by side. For a bank chart account that will be assigned on save, show the confirmed account and mark its code as pending. After approval, create or link the bank accounts, use their saved chart codes, build and check the journal with code, and post only if it still matches the approved proposal. Under scope 4, the final Trial Balance is for checking the imported history.

**Checkpoint** Journal receipts match the approved postings. Check each posted balance date using the [tie-out workflow](references/posting.md#tie-out) before relying on it.

## Stage 5 · Bring across the register

If there are assets, follow [Fixed assets](references/posting.md#fixed-assets). Name asset types by asset class (for example "Computer Equipment", "Furniture and Fittings"), not by the Xero type name or an item name. Use the accumulated depreciation account the Xero chart already uses for that class, and do not ask about it. Import registered assets at original cost with depreciation through the day before **C**. Leave later purchases for normal entry. Activate the verified drafts with `activate_fixed_assets` after approval, using the in-app steps only when needed.

**Checkpoint** The expected assets are active and the schedule and ledger agree with the source register, or differences are recorded.

## Stage 6 · Bring across unpaid invoices

Use this stage only when requested and the accountant confirms the Xero payments basis. Ask the accountant before enabling the workspace-wide [Accounts Receivable beta](https://help.prosaic.works/article/143-accounts-receivable-beta).

Follow [Unpaid invoices](references/posting.md#unpaid-invoices), including the pilot. After posting, make a No GST reversal for each issue year to offset the duplicate balances. Date it at year-end, or the day before **C** for the current year. Debit the sales amounts excluding GST and the GST amount, then credit Accounts Receivable for the total. Unpaid bills stay as balances. Ask the accountant or Prosaic how to handle GST that needs to be claimed on payment.

**Checkpoint** Open invoices agree with Xero and Accounts Receivable at the conversion cutoff.

## Stage 7 · Import transaction history in Prosaic

For the history option, check dates, Account Code, Journal ID, and the import limits of 20,000 lines and 10 MB per file. Run the [pre-flight](references/posting.md#gl-import) with the `gl-check` command ([usage](references/scripts.md#check-a-general-ledger-before-import)). It checks the file and rolls the opening balances forward to the final Trial Balance, so the tie-out result is known before the accountant imports. Have the accountant open **Journals → Import → History from another system**, select **Import GST on line items** when appropriate, upload the original file, apply the approved mapping, and check totals before **Post batch**. [History import guide](https://help.prosaic.works/article/149-importing-ledger-transactions-from-xero)

**Checkpoint** The accountant confirms the batch was posted.

## Stage 8 · Tie out and hand over

Run [Tie-out](references/posting.md#tie-out) using the approved account mapping. Compare the ledger with Xero by account, verify Charts V2 report placement, tie out asset cost and depreciation, and check bank statements and any unpaid invoices. If the tool returns `TRIAL_BALANCE_NOT_READY`, follow the pending-report steps in Tie-out. Show differences and unresolved checks in one table.

Give one list of remaining handoffs, such as suspense reclasses, bank feeds, depreciation runs, later purchases, or inaccessible settings. Offer to attach the exports in Files and include the journal, asset and invoice IDs in the close-out. Ask the accountant to sign off on the verified checks and any agreed exceptions.

## Rules for every stage

- Show each proposed write and wait for approval. One approval can cover every item shown. Post the full plan or review in chat first, then ask a short question such as "Approve the above plan?" with the host's question control. Never put the plan, tables or free-text items inside the question call. Use a private artifact only for a large review, and use the placement spreadsheet for template placements.
- Use the script for exports and calculate totals with code. Read [response fields and large results](references/posting.md#response-fields-and-large-results) before loading full reports. Investigate differences before posting and keep an audit trail for approved combinations.
- Aim for six accountant turns and at most two app handoffs for opening balances, and about eight turns when history is in scope. Record every re-plan and why. Ask each question once. Keep these targets subordinate to missing facts, approvals, and corrections.
- Also record what the scripts cannot see: app handoffs, first tie-out differences, corrected writes, and provisional mappings with their reason. Keep the metrics with the private conversion tracker.

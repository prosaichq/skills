# Convert an entity to Prosaic

Work on one client conversion at a time. Use the attached Xero exports as source data and the Prosaic connector for reads and approved writes. When resuming a conversion, check earlier receipts and continue at the first incomplete checkpoint. [Conversion guide](https://help.prosaic.works/article/126-converting-a-client-from-xero-to-prosaic)

## Stage 1 · Agree the plan, then get the files

The firm's standard chart decides the accounts. Do not ask for the client's Chart of Accounts export. The Trial Balance, and the General Ledger Detail when history is in scope, hold every account with a balance or movement. Those are the only accounts the conversion maps. A client chart with many unused accounts is cleaned up this way: the unused accounts never come across. Before this stage, check that the firm has a standard chart ([Choose a template](template-selection.md), step 1).

1. **Ask the plan questions first, all in the first reply.** The answers decide which files to export, so ask them before asking for any file. Carry forward any answer the accountant already gave. If the host has a question tool, use it for the questions with fixed answers. Never put a free-text item (names, emails, numbers, dates, file requests) inside a question-tool call. Ask those in the chat text of the same reply. Use plain text for everything when there is no question tool.

| # | Question | Answers | What it changes |
| --- | --- | --- | --- |
| a | What is the conversion date **C**? | A date, in text | The first day Prosaic owns. Recommend the first day of a GST period, ideally the first day of a financial year. Every other date follows from it. |
| b | How much history as balances? | One opening balance (recommended) · Opening balance and comparative years | Comparatives come from the same Trial Balance export, with one comparison column for each earlier year end. Ask how many years. |
| c | Bring across transaction detail (General Ledger)? | No (recommended) · Yes | Yes moves the opening balance date **B** back to an earlier year end, and adds a General Ledger Detail import from the day after **B** to the day before **C**. |
| d | Does the client have unpaid sales invoices or bills at **C**? | None · Invoices · Bills · Both | See [invoices and bills](#invoices-and-bills). |
| e | Are fixed assets depreciated in Xero to the day before **C**? | Yes · No · No fixed assets | No means stop the register until depreciation is run in Xero and the register is exported again. Balances can go ahead. |
| f | Does the client use Xero tracking categories? | No · Yes | Yes means [tracking categories](#tracking-categories) do not come across. |

2. **Work out the dates and the files from the answers.** Show this table back with the actual dates.

| Answer | Opening balance date **B** | Files to export from Xero |
| --- | --- | --- |
| One opening balance, no General Ledger | The day before **C** | Trial Balance at **B** |
| Comparative years | The earliest year end in the plan | One Trial Balance at the day before **C**, compared with the previous year end and each one back to **B** (Compare with: one period per extra year, period 1 year) |
| General Ledger | An earlier year end, usually the one before the last full year | Trial Balance at **B**, Trial Balance at the day before **C** for the tie-out, and General Ledger Detail from the day after **B** to the day before **C** |
| Fixed assets | — | Fixed asset register CSV, with depreciation to the day before **C** |
| Unpaid sales invoices | — | Invoices → Awaiting Payment, at the day before **C** |
| Unpaid bills | — | Bills → Awaiting Payment, at the day before **C** |

   When comparative years and General Ledger both apply, set **B** from the General Ledger answer and export the union of both file lists. Each Trial Balance is an Excel export (Reporting → All reports). Add comparison columns only for comparative years, and only when the day before **C** is a financial year end: Xero dates each comparison on the same day in earlier years. When **C** falls part way through a financial year, ask for one export at the last year end with the comparison columns, plus one at the day before **C** with none. For the General Ledger Detail, tick every column, including Account Code and Journal ID, and set grouping to None.

3. **Ask for the setup facts in the same reply, in text.** Each client's full name and email; the GST number and GST period; the NZBN if the accountant knows it; the institution, name and full NZ account number of every bank account, or that there are none. Expect these in any format: a list, a table, a pasted statement header, a screenshot. Do not require a particular layout. For a GST-registered client, ask whether Prosaic should create a GST return automatically for each period (`autoCreateGstReturns`, no default) and whether to send the client an invite.
   - Do not ask what the business does. If the accountant gave an NZBN, or `search_nzbn` on the legal name returns exactly one registered match, take the industry code from that NZBN record and show the match in the proposal. Treat the NZBN as confirmed once the accountant has given it or approved the proposal that shows it, and do not ask again about the industry code. Ask about the business only when the NZBN match is missing or ambiguous.
   - If the firm made a [code map file](code-map.md) for this client in an earlier session, accept it with the exports. Do not ask a separate question for it.
4. **Read the exports with [the script](scripts.md).** Show the table below from its output. Keep client data and detailed mapping tables private.

| Show | Derive from |
| --- | --- |
| Each Trial Balance date against the plan | Trial Balance **As at** date and each comparison column's date (`periods`). Stop if a date does not match the agreed plan. |
| Column layout, debits, credits and difference | Trial Balance headers and calculated totals |
| Bank rows, FX rows and quoted rates | Account type **Bank**, row markers **[FX]** and the footer |
| Depreciation through the day before **C** | Register **DepreciationToDate** |
| Asset types, methods and rows acquired after the cutoff | Register type, rate or life, and purchase dates |

5. **Ask only for unresolved decisions.** Group up to four topics in one question call if available, or one message. Do not ask about choices that have a safe default. Match each Xero bank row to the accountant's bank details. Where the name or the account number matches exactly, use it. Otherwise use judgement (institution, currency, the words in the names), show your best guess for each such row in the proposal marked as a guess, and ask the accountant to confirm the pairings in the approval question. Ask a separate question only when you cannot form a guess, and never post a guessed pairing without that confirmation. State the other defaults in the proposal and change them only if the accountant objects, for example that Xero GST returns are filed through the day before **C**, that bank rows without usable account details post to Suspense for a later reclass, and that foreign-currency rows post at the base-currency amount shown. Explain `autoCreateGstReturns` in plain words: it only creates the returns. It needs the GST number, period and filing start date. Ask for any remaining setup details in one final round before the first write. Use the recommended option for an omitted optional choice, and say which one. Required facts, the automatic GST return choice and write approvals need an explicit answer.

If the accountant wants to export from Prosaic instead, use [the export guide](https://help.prosaic.works/article/125-exporting-client-data-to-another-ledger).

### Invoices and bills

Unpaid sales invoices and bills come across one by one only for a client on Xero's payments basis, using [Stage 6](#stage-6--bring-across-unpaid-invoices-and-bills). Both follow the same steps: create each document on its issue date, then post a reversal so the amounts already in the balances are not counted twice. Confirm the Xero GST basis for this decision only.

For a client on the invoice or hybrid basis, or one that is not GST registered, the balances stay in Accounts Receivable and Accounts Payable. The client codes each payment received to Accounts Receivable and each payment made to Accounts Payable.

### Tracking categories

Prosaic does not bring across Xero tracking categories. If the client uses them, say so in the first proposal. Balances and history come across at account level only, with no tracking split. In a General Ledger import, any **Tracking Transfers** lines post to a suspense account. Ask whether to go ahead on that basis or hold the conversion and contact Prosaic. Do not try to rebuild tracking with Prosaic dimensions.

**Checkpoint** Confirm the plan, clients and dates before any Prosaic write. Every file matches the plan's dates and scope. Resolve unbalanced or unclear exports first.

## Stage 2 · Set up the entity

Check the available Prosaic tools, allowing for connector prefixes. Load the schemas for every tool the scope will need in one ToolSearch call, and use the parameter names they list instead of guessing. For opening balances plus the asset register that is: `get_current_workspace`, `list_clients`, `create_client`, `list_entities`, `create_entity`, `search_nzbn`, `get_nzbn`, `search_industry_codes`, `list_chart_templates`, `get_chart_template`, `preview_chart_changes`, `apply_chart_changes`, `create_chart_account`, `list_report_categories`, `list_dimensions`, `list_gst_returns`, `create_bank_account`, `list_chart_accounts`, `create_journal`, `compare_trial_balance`, `get_trial_balance`, `list_journals`, `list_fixed_asset_types`, `create_fixed_asset_type`, `import_fixed_assets`, `list_fixed_assets`, `activate_fixed_assets` and `get_depreciation_schedule`. Add the tools for any extra scope in the same call. Read [tool availability and handoffs](setup-and-handoffs.md#tools-and-fallbacks) and give a one-line summary of any manual work needed for the chosen scope. If the connector is absent or signed out, use [Connecting Prosaic](setup-and-handoffs.md#connecting-prosaic).

Follow [Entity](posting.md#entity). Verify the destination workspace before looking up clients or templates. Then look up the clients, take the industry code from the confirmed NZBN match, as in Stage 1. Before Approval 1, follow [Choose a template](template-selection.md): confirm the firm's standard chart and run the [match command](scripts.md#match-the-accounts-with-balances) against it. Never create a template for this entity. Show the counts of matched, suggested and unmatched accounts with balances, and propose a place for each unmatched one. When many entity-only accounts need a report placement, use the [placement spreadsheet](placement-review.md). Do not build an HTML page for this. After the entity exists, run `list_gst_returns` for a GST-registered client to confirm the filing calendar.

**Approval 1** Show one proposal covering the destination workspace, the client and any invite, the firm's standard chart and how the accounts with balances fit it, and the entity settings. Include the entity name, conversion date, GST filing start date, GST number when applicable, GST registration and period, whether GST returns are created automatically (`autoCreateGstReturns`) and industry code. Include before and after values for an existing entity. After approval, save in dependency order and read the entity back with `list_entities`. Show any correction before asking to write it. Give the settings link for a refused or unsupported edit.

**Checkpoint** The entity read-back agrees with the approved setup. Carry the proposed bank accounts into Approval 2. When the journal totals do not depend on bank codes still to be assigned, show Approval 2 together with Approval 1 so the accountant approves once, and make the writes in dependency order.

## Stage 3 · Check any late files

Stage 1 asked for every file the plan needs. If a file arrives later, or the plan changes, check the new file's date and scope against the plan table before using it. A plan change after export usually means new exports. Record the re-plan and why.

**Checkpoint** Every required file has been checked for its date and scope.

## Stage 4 · Map and post balances

Follow [bank accounts and balances](posting.md#bank-accounts). Build the mapping from the [match command](scripts.md#match-the-accounts-with-balances) run against the saved entity chart, plus the decisions agreed in Approval 1. Create any approved entity-only accounts first, with `apply_chart_changes` after a preview, or `create_chart_account`. Show the mapping and any exceptions, including the named destination for each blank-code bank row, any suspense or combined postings, and the FX amounts in the export's base currency. Include the full profit and loss balances shown in Xero and explain the year-to-date result and financial-year rollover when applicable.

If the accountant supplied a [code map file](code-map.md), use its Stage 4 instructions before deriving the opening-balance mapping. Look up `preview_chart_changes` and `apply_chart_changes` when it proposes entity chart edits.

For comparative years, build the opening journal and one movement journal per later year end with the [comparatives command](scripts.md#build-the-comparative-journals). When the day before **C** is not a year end, pass that Trial Balance as `--cutoff` so the last movement brings balances to the conversion cutoff. Show each date's totals and any retained earnings line it reports.

**Approval 2** Show the bank links or placeholders, any chart changes, the opening journal and any comparatives, and the fixed asset types, drafts and activation if the details are ready. Put the debit and credit totals side by side. For a bank chart account that will be assigned on save, show the confirmed account and mark its code as pending. After approval, create or link the bank accounts, use their saved chart codes, build and check the journal with code, and post only if it still matches the approved proposal. When the General Ledger is in scope, the final Trial Balance is for checking the imported history.

**Checkpoint** Journal receipts match the approved postings. Check each posted balance date using the [tie-out workflow](posting.md#tie-out) before relying on it.

## Stage 5 · Bring across the register

If there are assets, follow [Fixed assets](posting.md#fixed-assets). Name asset types by asset class (for example "Computer Equipment", "Furniture and Fittings"), not by the Xero type name or an item name. Use the accumulated depreciation account the Xero chart already uses for that class, and do not ask about it. Import registered assets at original cost with depreciation through the day before **C**. Leave later purchases for normal entry. Activate the verified drafts with `activate_fixed_assets` after approval, using the in-app steps only when needed.

**Checkpoint** The expected assets are active and the schedule and ledger agree with the source register, or differences are recorded.

## Stage 6 · Bring across unpaid invoices and bills

Use this stage only when requested and the accountant confirms the Xero payments basis. For invoices, ask the accountant before enabling the workspace-wide [Accounts Receivable beta](https://help.prosaic.works/article/143-accounts-receivable-beta). Bills need no beta.

Follow [Unpaid invoices and bills](posting.md#unpaid-invoices-and-bills), including the pilot. After creating them, make a No GST reversal for each issue year to offset the duplicate balances. Date it at year-end, or the day before **C** for the current year.

- **Invoices:** debit each sales account with its amount excluding GST and debit GST with the GST amount, then credit Accounts Receivable for the total.
- **Bills:** debit Accounts Payable for the total, then credit each expense account with its amount excluding GST and credit GST with the GST amount.

Use one journal per issue year covering both when the client has invoices and bills.

**Checkpoint** Open invoices agree with Xero and Accounts Receivable, and open bills with Accounts Payable, at the conversion cutoff.

## Stage 7 · Import transaction history in Prosaic

For the history option, check dates, Account Code, Journal ID, and the import limits of 20,000 lines and 10 MB per file. Run the [pre-flight](posting.md#gl-import) with the `gl-check` command ([usage](scripts.md#check-a-general-ledger-before-import)). It checks the file and rolls the opening balances forward to the final Trial Balance, so the tie-out result is known before the accountant imports. Have the accountant open **Journals → Import → History from another system**, select **Import GST on line items** when appropriate, upload the original file, apply the approved mapping, and check totals before **Post batch**. [History import guide](https://help.prosaic.works/article/149-importing-ledger-transactions-from-xero)

**Checkpoint** The accountant confirms the batch was posted.

## Stage 8 · Tie out and hand over

Run [Tie-out](posting.md#tie-out) using the approved account mapping. Compare the ledger with Xero by account, verify Charts V2 report placement, tie out asset cost and depreciation, and check bank statements and any unpaid invoices and bills. If the tool returns `TRIAL_BALANCE_NOT_READY`, follow the pending-report steps in Tie-out. Show differences and unresolved checks in one table.

Give one list of remaining handoffs, such as suspense reclasses, bank feeds, depreciation runs, later purchases, or inaccessible settings. Offer to attach the exports in Files and include the journal, asset, invoice and bill IDs in the close-out. Ask the accountant to sign off on the verified checks and any agreed exceptions.

## Rules for every stage

- Show each proposed write and wait for approval. One approval can cover every item shown. Post the full plan or review in chat first, then ask a short question such as "Approve the above plan?" with the host's question control. Never put the plan, tables or free-text items inside the question call. Use a private artifact only for a large review, and use the placement spreadsheet for template placements.
- Use the script for exports and calculate totals with code. Read [response fields and large results](posting.md#response-fields-and-large-results) before loading full reports. Investigate differences before posting and keep an audit trail for approved combinations.
- Aim for six accountant turns and at most two app handoffs for opening balances, and about eight turns when history is in scope. Record every re-plan and why. Ask each question once. Keep these targets subordinate to missing facts, approvals, and corrections.
- Also record what the scripts cannot see: app handoffs, first tie-out differences, corrected writes, and provisional mappings with their reason. Keep the metrics with the private conversion tracker.

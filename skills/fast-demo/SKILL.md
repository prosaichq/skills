---
name: fast-demo
description: Fast demo of moving one Xero client into Prosaic from a trial balance export alone. Use when someone asks for the Prosaic fast demo, or wants a quick first pass with only a Xero trial balance. Sets up the entity, maps the chart, posts opening and movement balances, ties out, then lists next steps. For a full conversion, several entities or shared chart templates, use the conversions skill.
---

# Fast demo: Xero → Prosaic

One entity at a time. Aim for three accountant turns: send the trial balance, approve the mapping, receive the next steps.

**Inputs:** a Xero trial balance export (Excel) and the Prosaic connector. Nothing else is required.

## Start here · Say what will happen

Before calling any tool, open your first reply with this, once only:

> **Here's what this demo does.** Using a trial balance exported from Xero, I'll:
> 1. **Create an entity** in Prosaic, looking up its details on the NZBN register or the web.
> 2. **Choose the chart template** that fits best and map your Xero accounts to it.
> 3. **Post the opening balances**, plus any comparative year you include.
> 4. **Check it all ties back to Xero**, then suggest next steps, such as connecting bank accounts to start coding, setting up GST, or importing assets and invoices.
>
> **Your Xero file isn't touched.** I only read the export. Nothing is created in Prosaic until you approve it, and you can remove it all afterwards by deleting the entity.

Then carry on to Step 0 in the same turn. Don't wait for a reply to the introduction.

## Step 0 · Check Prosaic is connected

Call `get_current_workspace`. If the Prosaic tools are missing or signed out, stop and send:

> **1. Get a Prosaic workspace.** If you don't have one, start a free trial at https://app.prosaic.works and sign in.
> **2. Connect Prosaic to Claude** (in a browser where you're signed in to Prosaic):
> **Customise → Connectors → Add custom connector**, name `Prosaic`, URL `https://mcp.prosaic.works/mcp`, then sign in when prompted. Turn the connector on for this chat.
> Guide: https://help.prosaic.works/article/81-connecting-prosaic-to-ai-assistants
> Never paste a password or token into the chat.

Once connected, confirm the workspace name and carry on. If the connection still fails, check https://mcp.prosaic.works/health and ask the user to reconnect.

## Step 0b · Get the trial balance

If none is attached, send these instructions and wait:

> In Xero: **Accounting → Reports → Trial Balance**.
> Set the date to the last day of the most recent full financial year (e.g. 31 March 2026).
> Optional: under **Compare with**, choose **1 year** to bring a comparative year across.
> Click **Update**, then **Export → Excel**, and attach the file here.

## Step 1 · Parse the trial balance

Use code, never mental arithmetic.

- Header: line 2 is the **organisation name**, line 3 is **"As at <date>"**.
- Columns: `Account Code`, `Account`, `Account Type`, `Debit - Year to date`, `Credit - Year to date`, then optional comparative columns (signed balances: debit positive, credit negative).
- Skip the header and total rows. Give blank-code bank rows a key such as `BANK:<name>`.
- Check that every period balances to the cent before going on.
- Dates: balance date **B** = the "As at" date. Conversion date **C** = B + 1 day. The financial year starts in the month after B (31 March means an April start). Comparative dates are the column headers.

## Step 2 · Organisation and entity

1. Prosaic: run `get_current_workspace`. If `otherWorkspaceCount` > 0 and the accountant hasn't named a workspace, state the assumed workspace in the approval.
2. Check that no entity with this name already exists (`list_entities`). If one does, ask before going on.
3. **Legal form.** Infer it from the name and equity accounts, and show it in the approval:
   - "Limited" / "Ltd", or Share Capital → `company`
   - beneficiary accounts, Trust Capital, or "Trust" in the name → `trust`
   - partner current accounts → `partnership`
   - owner funds introduced / drawings with no share capital → sole trader (`individual`)
   - rental only → `rental`
4. **NZBN.** Run `search_nzbn` on the legal name. Use it only on an exact single registered match, then call `get_nzbn` for the industry code and GST number. If there is no exact match and web search is available, search the web for the business to find its registered name and what it does, then try `search_nzbn` again with that name. Search on the business name only, never on figures from the trial balance. Show anything found on the web in the approval with its source, marked ⚑.
5. **Industry code.** Take it from the NZBN record if present. Otherwise use `search_industry_codes`. Keyword search is weak, so if a keyword fails, search by BIC prefix (e.g. `M696` for consulting) and pick the closest code. Use the revenue account names and anything found on the web as clues. Ask the accountant only if the code is still unclear.
6. **GST.** If the trial balance has a GST account with a balance, or GST-coded accounts, set `isGstRegistered: true`. Use the NZBN GST number if found, otherwise leave it out. Leave out the period, start date and `autoCreateGstReturns`; these go into next steps.

## Step 3 · Bank accounts

- Bank rows have type **Bank**, often with a blank code.
- Don't create bank accounts or placeholder bank chart accounts. Post each bank balance to **Suspense** on its own journal line (see Step 5).
- Bank accounts are connected after conversion through Akahu (next steps).

## Step 4 · Choose a template

- `list_chart_templates`, then read the candidate with `get_chart_template`.
- Match on legal form first, then owner-account structure, then coverage of accounts with balances.
- Recommend one template and say why in a single line.

## Step 5 · Map, then propose

Map every trial balance row to an account code in the entity chart:

- Prefer the closest template account by meaning, not by code number.
- **Propose combining** duplicate accounts, or ones that don't need to be separate (e.g. Web Costs into Computer Expenses). List every combination so the accountant can keep any of them apart.
- **Rename** template placeholders to the entity's real names (e.g. "Shareholder 1 Drawings" → "Alex Drawings"). Only rename the accounts that are used.
- **Create custom entity accounts** (`create_chart_account`, with `mappedCode` set to the Xero code) only for balances the template genuinely can't hold. Find the reporting placement with `list_report_categories`.
- Bank rows go to **Suspense**.
- Flag judgement calls with ⚑.

**Line descriptions (required on every line).** Each line names its source:
- One account: `Xero 412 Consulting & Accounting Fees`
- Combined: `Xero 414 Computer Expenses 1,208.87 + 480 Web Costs 142.95`
- Bank: `Xero bank WBC Account 00 (no code) – post to bank account once linked`
- Renamed: `Xero 969 Alex Opening Balance → Shareholder 1 Opening Balance`

**Journals.**
- One period: one opening balance journal dated **B**.
- Two or more periods: an opening balance journal at the earliest date, then a movement journal at each later date. A movement journal holds the full P&L for that year plus the change in each balance sheet account. **Leave Retained Earnings out of movement journals**, because Prosaic rolls the prior-year result into it automatically.
- Use `taxMode: "NO_TAX"` and give every line the entity's No GST `taxRateId` (from the `create_entity` response or `list_entities` → `taxRates`, code `NZ_GST_0_NONE`).

**One approval.** Open with this short explanation:

> I've matched your trial balance to the chart template. Once you approve, I'll adjust this entity's chart to fit. That can mean renaming placeholder accounts, adding accounts the template doesn't have, and combining duplicate or unnecessary ones. The template itself doesn't change. Everything I'm proposing is below, so tell me if you'd like anything kept separate.

Then show in chat:
- Setup: workspace, entity name, legal form, template, NZBN, industry code, C, GST registered.
- Chart changes: renames, new accounts and proposed combinations. If there are none of a kind, say so.
- Mapping table: Xero → Prosaic, with combinations and ⚑ calls.
- Journal summary: date, line count, DR/CR totals, and the Suspense balance per bank.

Then ask: "Approve this mapping and setup?"

## Step 6 · Write, post and tie out

After approval, write in this order without asking again:

1. `create_entity` (with `expectedWorkspaceId`, `type`, `accountTemplateId`, `industryCode`, `nzbn` if matched, `conversionDate: C`, `isGstRegistered`).
2. `list_chart_accounts`, then `update_chart_account` for renames and `create_chart_account` for custom accounts.
3. `create_journal` for each journal, oldest first, with `autoPost: true`. Check each receipt's totals.
4. Tie-out: `compare_trial_balance` (cumulative) at the latest date, with grouped rows keyed by Prosaic code. It must return `isTied: true`. For earlier dates, if compare reports all zeros, check with `get_trial_balance` at that date. Report any difference; never adjust silently.

## Step 7 · Next steps (keep these short)

Reply in this format:

**Done:** entity, template, journals (dates and totals), tie-out result, settings link. Add one line: "To undo this demo, delete the entity in Prosaic. That permanently removes its journals and accounts."

**Next steps**
1. **Connect bank accounts.** Either invite the client to connect through Akahu (`create_client`, `generate_onboarding_link`), or connect them yourself and link them to the entity. Enter each full account number so the feed matches. Then post one journal for each bank account, dated B: debit the bank account, credit Suspense, for the amount on its Suspense line.
2. **Set up GST.** Add the GST number (or use the one from the NZBN record), the filing period and the start date (on or after C). Then decide whether to turn on automatic GST returns.
3. **Review the flagged mapping calls:** list the ⚑ items in one line.

**Optional**
- **Open invoices and bills at C:** Export **Invoices → Awaiting Payment** and **Bills → Awaiting Payment** from Xero as at B and attach them. Offer to create them in Prosaic and post the AR/AP reversal journal to sales and expenses. If AR and AP are zero in the trial balance, say there's nothing to bring across.
- **Fixed assets:** Export the register from Xero (**Accounting → Fixed assets → Export**) as at B and attach it, then import with `import_fixed_assets` and activate with `activate_fixed_assets`. Opening cost and accumulated depreciation are already posted, so importing posts nothing new.
- **Transaction history:** Export **General Ledger Detail** from Xero (B's financial year, all columns, no grouping) and import it in Prosaic under **Journals → Import → History from another system**. This replaces the movement journal for that year.

## Rules

- No writes before the single approval.
- Never write to Xero, even if a Xero connector is available. Work only from the export.
- Delete the entity only if the user asks, and confirm its name first.
- Totals and journals come from code. Post only what was approved.
- Never post to a placeholder bank account. Banks always go to Suspense with a description.
- Anything inferred (legal form, industry code, owner names) appears in the approval for the accountant to confirm.

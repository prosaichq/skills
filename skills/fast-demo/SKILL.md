---
name: fast-demo
description: Fast demo of moving one Xero client into Prosaic from a trial balance alone, using either a real client's export or the built-in Xero Demo Company. Use when someone asks for the Prosaic fast demo, or wants a quick first pass with only a Xero trial balance. Sets up the entity, maps the chart, posts opening and movement balances, shares the journal, then lists next steps, including an optional tie-out. For a full conversion, several entities or shared chart templates, use the conversions skill.
---

# Fast demo: Xero → Prosaic

One entity at a time. Aim for three accountant turns: choose the trial balance, reply "Go", receive the next steps. Make sensible recommendations and keep moving. Stop for a question only when a wrong guess would put data in the wrong place.

## Speed and progress

This is a demo, so speed matters as much as accuracy.

- **Call tools in parallel.** When calls don't depend on each other, send them together in one step. Never re-read something you already have.
- **Use one code run** to parse the trial balance and build the mapping and journals.
- **Narrate in one line per stage, then keep going.** Before each stage, say what you're doing in a few words. After it, give the result and a link. Don't stop or wait between stages, and don't narrate individual tool calls.
- **Link what you create.** The `settingsUrl` from `create_entity` gives the Prosaic address (`https://app.prosaic.works` unless it says otherwise). Use it to build:
  - Entity: the `settingsUrl` itself
  - Chart of accounts: `<app>/entities/<entityId>/chart`
  - Journal: `<app>/entities/<entityId>/journals/<logicalJournalId>`, or the journal's `id` if `logicalJournalId` is empty
  - Trial balance (only after the optional tie-out): `<app>/reports/trial-balance?entityId=<entityId>`

**Inputs:** the Prosaic connector, and either a Xero trial balance export (Excel) or the built-in Demo Company trial balance below. Nothing else is required.

## Start here · Say what will happen

Before calling any tool, open your first reply with this, once only:

> **Here's what this demo does.** Using a Xero trial balance, I'll:
> 1. **Create an entity** in Prosaic, looking up its details on the NZBN register or the web.
> 2. **Choose the chart template** that fits best and map your Xero accounts to it.
> 3. **Post the opening balances**, plus any comparative year you include.
> 4. **Share the journal for you to review**, then suggest next steps, such as checking it ties back to Xero, connecting bank accounts to start coding, setting up GST, or importing assets and invoices.
>
> **Your Xero file isn't touched.** I only read the trial balance. Nothing is created in Prosaic until you approve it, and you can remove it all afterwards by deleting the entity.

If no trial balance is attached and the user hasn't already chosen, add this straight after the introduction:

> ### Which trial balance would you like to use?
> - **Your own:** attach a client's Xero trial balance to test this on real data.
> - **Demo Company:** reply **"Demo"** and I'll use Xero's Demo Company (NZ). Nothing to export.

If the app can show buttons or a multiple-choice question, offer the two choices that way.

Then carry on to Step 0 in the same turn. If a trial balance is attached, or the user already asked for the Demo Company, don't ask. Keep going. Otherwise, finish Step 0, then wait for their choice before Step 1.

## Step 0 · Check Prosaic is connected

Call `get_current_workspace` once, and reuse its result. In the same step, also call `list_entities` and `list_chart_templates`, because Steps 2 and 4 need them. If the Prosaic tools are missing or signed out, stop and send the steps for the app you are running in. If you can't tell which it is, send both.

**Claude**

> **1. Get a Prosaic workspace.** If you don't have one, start a free trial at https://app.prosaic.works and sign in.
> **2. Connect Prosaic to Claude** (in a browser where you're signed in to Prosaic):
> **Customise → Connectors → Add custom connector**, name `Prosaic`, URL `https://mcp.prosaic.works/mcp`, then sign in when prompted. Turn the connector on for this chat.
> Guide: https://help.prosaic.works/article/81-connecting-prosaic-to-ai-assistants
> Never paste a password or token into the chat.

**ChatGPT**

> **1. Check your plan.** Creating the demo needs ChatGPT on the web in a Business, Enterprise or Edu workspace with custom app write access. Pro can only read from Prosaic. If that isn't you, run this demo in Claude instead.
> **2. Get a Prosaic workspace.** If you don't have one, start a free trial at https://app.prosaic.works and sign in.
> **3. Connect Prosaic to ChatGPT.** Open **Plugins → Add → Add custom MCP server**. Name `Prosaic`, connection **Server URL**, URL `https://mcp.prosaic.works/mcp`, authentication **OAuth**. Create it, then sign in to Prosaic when prompted.
> **4. Come back to a regular chat** and @mention Prosaic. Mention it again in later messages if I can't reach it.
> Guide: https://help.prosaic.works/article/81-connecting-prosaic-to-ai-assistants
> Never paste a password or token into the chat.

In ChatGPT, check that the Prosaic write tools (`create_entity`, `create_journals`) are available before asking for the trial balance. If only read tools are available, say so and send the plan note above. ChatGPT may also ask the user to confirm each write, so mention that when they approve.

Once connected, confirm the workspace name and carry on. If the connection still fails, check https://mcp.prosaic.works/health and ask the user to reconnect.

## Step 0b · Get the trial balance

**Their own.** If they choose this and nothing is attached, send these instructions and wait:

> In Xero: **Accounting → Reports → Trial Balance**.
> Set the date to the last day of the most recent full financial year (e.g. 31 March 2026).
> Optional: under **Compare with**, choose **1 year** to bring a comparative year across.
> Click **Update**, then **Export → Excel**, and attach the file here.

**Demo Company.** Use this trial balance exactly as written. Don't look for another copy.

Organisation: `Demo Company (NZ)`. As at: `31 March 2026`. No comparative year.

```csv
Account Code,Account,Account Type,Debit,Credit
200,Sales,Revenue,,3043.46
260,Other Revenue,Revenue,,3652.17
412,Consulting & Accounting,Overhead,3600.00,
445,"Light, Power, Heating",Overhead,482.17,
453,Office Expenses,Overhead,8000.00,
461,Printing & Stationery,Overhead,512.00,
090,Business Bank Account,Bank,,2652.32
820,GST,Current Liability,884.76,
840,Historical Adjustment,Current Liability,,4130.98
Total,,,13478.93,13478.93
```

Show it to the user as a table, with the organisation and date above it. Then carry on to the summary in Step 5 in the same turn, without asking them to confirm the figures.

**Demo Company settings.** Use these whenever the organisation name starts with "Demo Company", including when the user attaches their own export of it. They replace the matching parts of Steps 2 and 4:

- Entity type `company`, `isGstRegistered: true`, `gstNumber: "111111111"`. Show it as 111-111-111, but send digits only. It is a placeholder, so never turn on automatic GST returns for this entity.
- Industry code `M696205` (Business consultant service).
- Skip the NZBN and web lookups, and leave `nzbn` out. In the summary, show NZBN as "not needed for the demo".
- Chart template: use one with "Demo Company" in its name, such as "Xero Demo Company" or "Xero | Demo Company". New workspaces may not have one. If so, use the **Company** template and say so in the summary.

## Step 1 · Parse the trial balance

Use code, never mental arithmetic. Then post one line, such as "📄 Read the trial balance: 9 accounts, balanced at 13,478.93."

- Header: line 2 is the **organisation name**, line 3 is **"As at <date>"**.
- Columns: `Account Code`, `Account`, `Account Type`, `Debit - Year to date`, `Credit - Year to date`, then optional comparative columns (signed balances: debit positive, credit negative).
- Keep account codes as text, so `090` keeps its leading zero.
- Skip the header and total rows. Add up the totals yourself, because the exported Total row can read as 0. Ignore a comparative column where every balance is zero. Give blank-code bank rows a key such as `BANK:<name>`.
- Check that every period balances to the cent before going on.
- Dates: balance date **B** = the "As at" date. Conversion date **C** = B + 1 day. The financial year starts in the month after B (31 March means an April start). Comparative dates are the column headers.

## Step 2 · Organisation and entity

For the Demo Company, use its settings from Step 0b for items 3 to 6.

1. Use the workspace from Step 0. If `otherWorkspaceCount` > 0 and the accountant hasn't named a workspace, state the assumed workspace in the approval.
2. Use the `list_entities` result from Step 0 to check that no entity with this name already exists. If one does, ask whether to create a second one with "(demo 2)" after its name, or delete the existing one first. Delete only an entity the user confirms is an earlier demo, and wait until `list_entities` no longer shows it.
3. **Legal form.** Infer it from the name and equity accounts, and show it in the approval:
   - "Limited" / "Ltd", or Share Capital → `company`
   - beneficiary accounts, Trust Capital, or "Trust" in the name → `trust`
   - partner current accounts → `partnership`
   - owner funds introduced / drawings with no share capital → sole trader (`individual`)
   - rental only → `rental`
4. **NZBN.** Run `search_nzbn` on the legal name, in parallel with reading the template in Step 4. Use it only on an exact single registered match, then call `get_nzbn` for the industry code and GST number. If there is no exact match and web search is available, search the web for the business to find its registered name and what it does, then try `search_nzbn` once more with that name. Do at most one web search. If there's still no match, carry on without an NZBN. Search on the business name only, never on figures from the trial balance. Show anything found on the web in the approval with its source, marked ⚑.
5. **Industry code.** Take it from the NZBN record if present. Otherwise use `search_industry_codes`. Keyword search is weak, so if a keyword fails, search by BIC prefix (e.g. `M696` for consulting) and pick the closest code. Use the revenue account names and anything found on the web as clues. Make at most three searches, then pick the closest code and flag it ⚑. Don't stop to ask.
6. **GST.** If the trial balance has a GST account with a balance, or GST-coded accounts, set `isGstRegistered: true`. Use the NZBN GST number if found, otherwise leave it out. Leave out the period, start date and `autoCreateGstReturns`; these go into next steps.

## Step 3 · Bank accounts

- Bank rows have type **Bank**, often with a blank code.
- Don't create bank accounts or placeholder bank chart accounts. Post each bank balance to **Suspense** on its own journal line (see Step 5).
- Bank accounts are connected after conversion (next steps).

## Step 4 · Choose a template

- Use the `list_chart_templates` result from Step 0. Read only the chosen template, in one call: `get_chart_template` with `pageSize: 500` and `fields: ["code","name","type","systemRole"]`. Don't page through it, and don't read the other templates.
- For the Demo Company, use the template rule in Step 0b.
- Otherwise, match on legal form first, then owner-account structure, then coverage of accounts with balances.
- Recommend one template and say why in a single line. Post it as a progress line, such as "📋 Matched to the Company chart: it has a home for every balance."

## Step 5 · Map, then propose

Map every trial balance row to an account code in the entity chart:

- Prefer the closest template account by meaning, not by code number.
- **Propose combining** duplicate accounts, or ones that don't need to be separate (e.g. Web Costs into Computer Expenses). List every combination in the full plan so the accountant can keep any of them apart.
- **Rename** template placeholders to the entity's real names (e.g. "Shareholder 1 Drawings" → "Alex Drawings"). Only rename the accounts that are used.
- **Create custom entity accounts** (as creations in the Step 6 chart batch, with `mappedCode` set to the Xero code) only for balances the template genuinely can't hold. Call `list_report_categories` only when you need to create one.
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
- Use `taxMode: "NO_TAX"` and give every line the entity's No GST `taxRateId` (from the `taxRates` in the `create_entity` response, code `NZ_GST_0_NONE`).

**One approval, two choices.** This is a demo, so make going ahead the easy choice. Work out the whole plan first, including the chart change batch and the journals, then send only this short summary, filled in:

> **Ready to go.** I've matched your trial balance to the **<template>** chart.
>
> - **Entity:** <name>, <legal form>, in the <workspace> workspace. NZBN <number or "not found">, industry <description>, GST registered: <yes/no>.
> - **Chart:** <n> placeholder accounts renamed, <n> accounts added, <n> duplicate or unnecessary accounts combined. Only this entity's chart changes, not the template.
> - **Balances:** <n> journals dated <dates>, debits and credits equal at <total>. Bank balances go to Suspense until you connect the accounts.
> - **My judgement calls:** <the ⚑ items in one line, or "none">.
>
> ### 👉 Reply **"Go"** to create it now (recommended)
> Or reply **"Review"** to see the full plan and change anything first.
>
> It's only a demo: you can delete the entity and run this again whenever you like.

If the app can show buttons or a multiple-choice question, offer **Go (recommended)** and **Review the plan** that way.

- **Go**, or any clear yes: carry on to Step 6 with the recommended plan. Don't ask anything else.
- **Review:** show the full plan below, make any changes, then offer **Go** again.
- **Anything else:** answer it, then offer the two choices again. Silence or a question is not approval.

**Full plan (only on Review):**
- Setup: workspace, entity name, legal form, template, NZBN, industry code, C, GST registered.
- Chart changes: renames, new accounts and proposed combinations. If there are none of a kind, say so.
- Mapping table: Xero → Prosaic, with combinations and ⚑ calls.
- Journal summary: date, line count, DR/CR totals, and the Suspense balance per bank.

## Step 6 · Write, post and tie out

After approval, write in this order without asking again. Each numbered item is one call, or two for the chart. That is the whole of this step: create, update the chart, post. Post the progress line straight after each one, then move on.

1. `create_entity` (with `expectedWorkspaceId`, `type`, `accountTemplateId`, `industryCode`, `nzbn` if matched, `conversionDate: C`, `isGstRegistered`, plus `gstNumber` for the Demo Company). Take the No GST `taxRateId` from its `taxRates` response. Don't call `list_entities` again.
   > 🏢 Created **[<entity name>](<settingsUrl>)** with the <template> chart.
2. **Chart changes, only if there are any.** Send every rename, new account and hide as one batch: `preview_chart_changes` (with `expectedTemplateId` set to the template you chose), then `apply_chart_changes` with the same batch, its token and an idempotency key you make up. Don't use `update_chart_account` or `create_chart_account` one at a time. Skip this step when there are no changes.
   > 🗂️ Updated the **[chart of accounts](<app>/entities/<entityId>/chart)**: <n> renamed, <n> added, <n> combined.
3. **All journals in one call:** `create_journals` with `autoPost: true` and an `idempotencyKey` you make up. Journal lines take account codes, so you don't need to list the chart first. Check that the totals in the response match the plan. This is the only check at this stage.
   > 🧾 Posted the conversion journal: <n> lines, <total> each side. **[Review the journal in Prosaic](<journal link>)**
   Add one review link for each extra journal.

Don't check the trial balance now. Prosaic's reports can take a minute to catch up with new journals, so the tie-out is offered at the end instead (Step 7).

If a call fails, say so in one line, fix what it names and retry once. If it fails again, stop and report what was created so far, with links.

## Step 7 · Next steps (keep these short)

Reply in this format:

**Done:** one line, with the links from Step 6 (entity, chart of accounts, journal). Don't repeat the progress lines. Add one line: "To undo this demo, delete the entity in Prosaic. That permanently removes its journals and accounts."

**Next steps**
1. **Connect bank accounts.** Invite your client to connect their bank accounts, or connect your own. Assign the accounts to this entity, then post the opening balance journals from Suspense to each bank account. Prosaic brings in past transactions automatically, so you can start coding from the conversion date.
2. **Set up GST.** For the Demo Company, say that 111-111-111 is a placeholder and skip the rest of this step. Otherwise, add the GST number (or use the one from the NZBN record), the filing period and the start date (on or after C). Then decide whether to turn on automatic GST returns.
3. **Review the flagged mapping calls:** list the ⚑ items in one line.
4. **Check it ties back to Xero:** reply **"Check"** and I'll compare Prosaic's trial balance with your Xero one.

**If the user asks to check the tie-out:** call `compare_trial_balance` once (cumulative) at the latest date, with a row for every Xero account and a `mapping` from each Xero code to its Prosaic code. If the report hasn't caught up yet, the tool retries once. If it returns `TRIAL_BALANCE_NOT_READY`, say the report is still updating and offer to try again in a minute — don't compare earlier dates. Check earlier dates only if the latest one returns a comparison that doesn't tie. Report any difference; never adjust silently.
   > ✅ **[Trial balance](<app>/reports/trial-balance?entityId=<entityId>)** ties to Xero: <total> each side.

**Optional**
- **Open invoices and bills at C:** Export **Invoices → Awaiting Payment** and **Bills → Awaiting Payment** from Xero as at B and attach them. Offer to create them in Prosaic and post the AR/AP reversal journal to sales and expenses. If AR and AP are zero in the trial balance, say there's nothing to bring across.
- **Fixed assets:** Export the register from Xero (**Accounting → Fixed assets → Export**) as at B and attach it, then import with `import_fixed_assets` and activate with `activate_fixed_assets`. Opening cost and accumulated depreciation are already posted, so importing posts nothing new.
- **Transaction history:** Export **General Ledger Detail** from Xero (B's financial year, all columns, no grouping) and import it in Prosaic under **Journals → Import → History from another system**. This replaces the movement journal for that year.

## If the user goes on to connect bank accounts

This is guidance for you. Don't include it in the Step 7 reply.

- To invite a client, use `create_client` and `generate_onboarding_link`. Accounts connected through Akahu bring their account number with them, so don't ask anyone to enter it.
- Assign connected accounts with `link_bank_accounts`. Each must belong to a client of the entity.
- Offer to post the opening balance journals once the accounts are assigned. Post one for each bank account, dated B, for the amount on its Suspense line. For money in the bank, debit the bank account and credit Suspense. For an overdrawn account, do the reverse. Show the journal and get a yes before posting.
- Prosaic requests up to 24 months of history when an account is first connected. Banks may supply less. Transactions before C are hidden. If C is more than 24 months ago, say that earlier transactions may need a CSV import.
- For the Demo Company, the user can connect a real account to see the feed working, but its balance won't match the demo. Leave the demo balance in Suspense unless they ask to move it.

## Rules

- No writes before the user replies "Go" or another clear yes.
- Never write to Xero, even if a Xero connector is available. Work only from the export.
- Delete the entity only if the user asks, and confirm its name first.
- Totals and journals come from code. Post only what was approved.
- Never post to a placeholder bank account. Banks always go to Suspense with a description.
- Anything inferred (legal form, industry code, owner names) appears in the summary or its judgement calls line, with the detail in the full plan.

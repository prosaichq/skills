---
name: bulk-load
description: Bulk load a practice's client list into Prosaic. Reads a CSV or Excel list of clients and their entities, in any column layout, maps the columns, looks entities up on the NZBN register, picks a chart template for each entity, then creates the clients, entities and unconnected bank accounts after one approval. Use when an accountant wants to add many clients or entities at once, or uploads a client list. Never sends client invites.
---

# Bulk load clients and entities

One row per entity. A client with several entities appears on several rows with the same email. Aim for three accountant turns: upload the list, reply "Go", receive the results. Make sensible recommendations and keep moving. Stop for a question only when a wrong guess would put data in the wrong place.

**This skill never invites anyone.** Always call `create_client` with `sendInvite: false`, and never offer to send invites in bulk. The accountant invites each client from Prosaic when they are ready.

## Speed and progress

- **Call tools in parallel.** Lookups for different rows don't depend on each other, so send them together. NZBN lookups are the exception: keep them to the batches in Step 3. Create each client's entities in parallel once that client exists.
- **Use one code run** to read the file, map the columns and build the plan.
- **Narrate in one line per stage, then keep going.** Say what you're doing in a few words, then give the result. Don't narrate individual tool calls.
- **Link what you create.** `create_entity` returns a `settingsUrl` (an entity's page in Prosaic). Link each entity's name to it.

## Start here · Say what will happen

Before calling any tool, open your first reply with this, once only:

> **Here's what this does.** From your client list, I'll:
> 1. **Match your columns** to Prosaic's, so your headings don't need to match a template.
> 2. **Look up each entity** on the NZBN register for its NZBN, industry code and GST number.
> 3. **Choose a chart template** for each entity from the templates in your workspace.
> 4. **Create the clients, entities and bank accounts** once you say "Go".
>
> No client is invited or emailed. You can delete anything this creates by deleting the entity in Prosaic.

If no file is attached, ask for one and offer the blank template, `template.csv`, which sits beside this file. If the Prosaic connector isn't connected, say so and stop. The fast demo skill has the connection steps for Claude and ChatGPT.

## Step 1 · Read the file and match the columns

Read the first sheet (or the CSV). Header text varies, so match by meaning, ignoring case, spaces, `_`, `-` and `*`.

| Prosaic field | Required | Also accept, for example |
| --- | --- | --- |
| `client_name` | Yes | client, contact, contact name, full name, name |
| `client_email` | Yes | email, email address, contact email |
| `entity_name` | Yes | entity, business name, company name, organisation, legal name |
| `entity_type` | Yes | type, structure, business type, entity structure |
| `nzbn` | | business number |
| `industry_code` | | BIC, BIC code, industry, ANZSIC |
| `conversion_date` | | start date, go-live date |
| `gst_registered` | | GST, registered for GST |
| `gst_number` | | GST no, GST #, IRD number (only if the sheet says it is the GST number) |
| `gst_filing_start_date` | | GST start date, first GST period |
| `gst_filing_frequency` | | GST period, GST frequency, filing frequency |
| `chart_template` | | template, chart, chart of accounts |
| `bankNtype` | | bank N, bank N name (N = 1, 2, 3 …) |
| `bankNaccountname` | | bank N account name, account N name |
| `bankNaccountnumber` | | bank N account number, account N number |

- If no entity name column exists but every row is one entity per client, use the client name as the entity name and say so.
- A column you can't match is listed in the plan and otherwise ignored.
- Skip blank rows. Rows missing a required value are listed in the plan and not created.

**Normalise each value:**

- **Entity type:** `company`, `individual`, `trust`, `partnership`, `rental` or `other`. Map "Ltd", "Limited" and "company" to company; "sole trader", "self-employed" and "person" to individual; "rental property", "landlord" and "LTC rental" to rental. Anything else is `other`, flagged in the plan.
- **GST registered:** yes, y, true and 1 mean registered. If the column is missing or blank, the entity is registered when it has a GST number.
- **GST number:** digits only (drop dashes and spaces). An 8-digit number is a valid New Zealand GST/IRD number, including one whose leading zero was dropped: send it as 9 digits with a leading zero. 9 digits is a New Zealand GST number and 11 is an Australian ABN. Any other length is flagged and left off.
- **GST frequency:** m or monthly → `1`; 2m, two-monthly or bi-monthly → `2`; 6m or six-monthly → `6`. When registered and blank, use `2`.
- **Dates:** read day-first NZ dates (31/03/2026), and send `YYYY-MM-DD`.
- **Client email:** lower-case and trimmed. Rows with the same email belong to one client. If the same email carries two client names, use the first and flag it.

**Bank accounts.** A row may have any number of `bankN…` column groups. For each group with an account number:

- **Account number:** keep it as `BB-bbbb-AAAAAAA-SSS` (2, 4, 7, then 2 or 3 digits). Accept spaces or no separators and add the dashes. Flag any other shape and leave that account off.
- **Bank type:** the bank's name, matched loosely: ASB; ANZ; BNZ (Bank of New Zealand); Westpac (WBC); Kiwibank; TSB; Co-operative Bank; Heartland; Rabobank. If the type is blank, infer it from the number's first two digits: 01 or 06 ANZ, 02 BNZ, 03 Westpac, 12 ASB, 38 Kiwibank, 15 TSB.
- **Account name:** use it as given. If blank, use the bank and the last digits, for example "ASB 0458721-00".

## Step 2 · Choose a chart template

Call `get_current_workspace` and `list_chart_templates` in parallel. When the accountant has more than one workspace, name the connected workspace in the plan.

Choose each entity's template in this order:

1. **The `chart_template` column**, matched to a template name ignoring case and spaces. If it matches nothing, flag it and fall through.
2. **The entity type**, matched to a template whose name contains the type's word:
   - company → "Company"
   - individual → "Sole Trader" (or "Individual", "Self-employed")
   - partnership → "Partnership"
   - trust → "Trust"
   When several templates match, prefer the exact name ("Company" over "iFirm Company").
3. **The workspace's standard chart** for anything else, including rental and other: the template named exactly "Standard" or "Company". If neither exists, ask once which template to use as the default.

## Step 3 · Look up each entity

The shared NZBN limit is 30 requests per workspace per minute. `search_nzbn` and `get_nzbn` both count. Send them in batches of at most 30, and wait a minute before the next batch. On a 429, wait for the `Retry-After` time and retry that lookup once.

For every row that has no NZBN:

- Call `search_nzbn` with the entity name, except for individuals.
- Accept a result only if its name matches the entity name after ignoring case, "Limited"/"Ltd" and punctuation. Otherwise leave the row as it is, and don't guess.

For each accepted match, and each row that already has an NZBN, call `get_nzbn` to read the industry code and GST number. Values in the file win over values from the register.

`create_entity` needs an industry code. For every row still without one, call `search_industry_codes` with a few words describing the business (from its name and type), and choose the closest. Rentals use the residential property operator code. When nothing fits, use the closest general code and flag it.

## Step 4 · Show the plan and ask once

Keep it short:

> **Ready to create** in *Workspace name*: **6 clients, 10 entities, 13 bank accounts.** No invites will be sent.
>
> | Client | Entity | Type | Template | GST | Banks |
> | --- | --- | --- | --- | --- | --- |
> | … | … | … | … | 2-monthly from 1 Apr 2026 | ASB ×2 |
>
> **NZBN matches:** 4 found, 2 left blank. **Flags:** *(only if any)* rows skipped, bad account numbers, guessed types or industry codes, unmatched columns.
>
> **Reply "Go" to create them**, or tell me what to change.

Wait for "Go" before creating anything.

## Step 5 · Create

Say one line per stage, then keep going.

1. **Clients.** Call `list_clients` and match each email before creating. The email filter can miss an existing client, so when it returns nothing, match the full list. Reuse a client whose name matches and say "existing". If the name differs, skip that client and ask before linking anything to them. For everyone else, call `create_client` with `name`, `email`, `sendInvite: false` and `expectedWorkspaceId`. It returns an existing client with the same email without saying so, so if the returned name is not the name from the file, skip that client and ask before using them.
2. **Entities.** For each row, call `create_entity` with:
   - `name`, `type`, `accountTemplateId`, `clientIds: [clientId]`, `industryCode`, `expectedWorkspaceId`
   - `nzbn` and `conversionDate` when known
   - when GST registered: `isGstRegistered: true`, plus `gstNumber`, `gstPeriod` and `gstFilingStartDate` when known. Don't set `autoCreateGstReturns`.
   Before creating, call `list_entities` with the client's ID. If that client already has an entity with the same name, skip the row and say so, so a second run doesn't duplicate.
3. **Bank accounts.** For each account on the row, call `create_bank_account` with `entityId`, `clientId`, `accountNumber` and `name`, and leave `institution` out. The chart account is named from institution plus name, so passing both repeats the bank name. The account belongs to the row's client and is linked to its entity. If the client later connects the same account through their bank feed, Prosaic matches it on the account number.

If a call fails, carry on with the other rows and report the failure at the end. Don't retry the same call more than once.

## Step 6 · Results

> **Done.** Created 6 clients, 10 entities and 13 bank accounts in *Workspace name*. No one was invited.
>
> | Client | Entity | Template | Banks |
> | --- | --- | --- | --- |
> | Client name | [Entity name](settingsUrl) | Company | 2 |
>
> **Not created:** *(only if any)* each row and the reason.
>
> **Next steps:**
> - **Invite clients** one at a time from each client's page in Prosaic when you're ready, or ask me for an onboarding link for one client.
> - **Bank feeds:** when a client connects their bank, transactions flow into the matching account automatically.
> - **Opening balances:** run the fast demo or conversions skill for any entity you're moving from Xero.

## Rules

- Never send an invite, and never call `generate_onboarding_link` unless the accountant asks for one client.
- Never create anything before "Go".
- Don't invent NZBNs, GST numbers or account numbers. Leave a value blank rather than guess it.
- Keep client details in the conversation. Don't write them to files beyond what the accountant asks for.

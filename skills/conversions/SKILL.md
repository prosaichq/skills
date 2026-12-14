---
name: conversions
description: Move accounting records into Prosaic. Use when an accountant wants to convert one or several entities from Xero, or check that their firm's standard chart templates are ready for conversions. Maps only the accounts with balances to the firm's standard chart, then brings across opening balances, fixed assets, and optional comparatives, transaction history or unpaid invoices and bills.
---

# Conversions to Prosaic

Identify the source, entities, and requested outcome from the request and attached files. Ask together for facts that are still missing. Xero is the supported source. If the user names MYOB, QuickBooks, or another source for an import, explain the current limit and ask whether they want to plan the conversion. Use chart, tax and opening-balance rules only for the source they were verified against.

**Every conversion uses one of the firm's standard charts.** Never build a chart template for one client. A template made for one entity is a bespoke chart, not a template. Most firms already keep their standard charts as Xero Practice Manager (XPM) or MYOB templates, or use Xero's default charts. Those come into Prosaic once, before any client conversion. The conversion then maps only the accounts that carry a balance in the client's Trial Balance or General Ledger. Unused accounts in the client's own Xero chart never come across.

| User goal | Read and follow |
| --- | --- |
| Convert one entity | [Choose a template](references/template-selection.md) to confirm the firm's standard chart, then [Convert an entity](references/convert-entity.md). |
| Check the firm is ready for conversions, or set up its standard charts | [Choose a template](references/template-selection.md), step 1. Import the firm's existing Xero or MYOB templates first. |
| Convert multiple entities | [Batch conversion](references/batch-conversion.md). Each entity goes on one of the firm's saved standard charts. |
| The firm has no templates anywhere and wants them built from its clients' charts | [Bulk template creation](references/bulk-template-creation.md). This is a rare fallback. Offer it only after step 1 of [Choose a template](references/template-selection.md) finds no existing templates to import. |

Carry forward source files and decisions the accountant already supplied.

Verify the destination workspace before reading or writing in Prosaic. Keep exports, receipts, tracking files, and review pages private. A plan or template assignment approval does not approve writes. Show the proposed changes before a write, wait for approval, and read the result back. For bulk review, use a private review page first and a private CSV only if the host cannot open or host the page.

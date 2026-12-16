# Changelog

## v1.15.0

- **Fast demo** has a clearer heading for its introduction.

## v1.14.0

- **Conversions** uses TypeScript to group firm charts and produce verified code maps. All commands in the published skill now run on Node.

## v1.13.0

- **Conversions** uses TypeScript to prepare chart reviews, lock approvals to the exact reviewed rows, and verify saved templates.

## v1.12.0

- **Conversions** uses TypeScript to plan batch conversions and produce the private chart assignment review page.

## v1.11.0

- **Conversions** uses TypeScript for chart, fixed-asset and general ledger exports, account matching, and code map checks.

## v1.10.0

- **Conversions** uses TypeScript to read Xero trial balances, build opening and comparative journals, and compare posted balances. Prosaic AI can call the same accounting functions directly.

## v1.9.0

- **Conversions** reads comparative years from one Trial Balance export. Export the Trial Balance at the day before the conversion date with one comparison column for each earlier year end. The skill posts the earliest year end in full, then calculates a movement journal for each later year, so every year end ties to Xero.
- Unpaid bills now come across like unpaid invoices for clients on the payments basis. Each bill is created and approved on its issue date, then a reversal journal stops the amounts already in the balances counting twice.

## v1.8.0

- **Bulk load** is a new skill that adds a practice's client list to Prosaic: clients, their entities and unconnected bank accounts. It reads any column layout, looks entities up on the NZBN register, chooses each entity's chart template from the workspace, and never sends invites.

## v1.7.0

- **Fast demo** shares a link to review the conversion journal as soon as it is posted.
- The trial balance tie-out is now offered at the end, alongside the next steps, so the demo finishes sooner. Prosaic's reports can take a minute to catch up with new journals.

## v1.6.0

- **Fast demo** runs faster. It calls tools in parallel, reads the chart template once, writes chart changes and journals in single batches, and ties out once.
- Fast demo posts a short progress line at each stage, with links to the entity, chart of accounts, journal and trial balance it creates.

## v1.5.0

- **Conversions** now always uses the firm's standard chart templates. It no longer builds a new chart from one client's Xero chart. Import the firm's existing Xero Practice Manager or MYOB templates first. Building templates from client charts is now a last-resort fallback.
- A conversion no longer needs the client's Chart of Accounts export. It maps only the accounts in the Trial Balance, and the General Ledger when history is in scope, so unused client accounts never come across.
- The first reply now asks the plan questions before any export: conversion date, opening balance or comparatives, transaction detail, unpaid invoices or bills, fixed asset depreciation, and tracking categories. The list of files follows from the answers.
- Tracking categories are not brought across. The skill says so at the start and asks whether to go ahead at account level.

## v1.4.0

- **Fast demo** now starts with a choice: attach a real Xero trial balance, or use the built-in Xero Demo Company.
- Correct the bank account next steps. Accounts connected through Akahu bring their own account number, and past transactions come in automatically.

## v1.3.0

- **Fast demo** now starts by explaining what it will do, that it leaves Xero untouched, and how to remove the demo data.
- Approval is now a short summary with two choices: go ahead with the recommended plan, or review it in full first. It covers how the entity chart is adjusted.
- Fast demo includes ChatGPT connection steps and checks for write access before asking for a trial balance.
- Fast demo can look a business up on the web when the NZBN register has no exact match.

## v1.2.0

- Add **Fast demo** for Claude and ChatGPT. Move one Xero client into Prosaic from a trial balance export, with one approval before anything is written.

## v1.1.0

- Install one Conversions skill for Claude or ChatGPT. It routes between a single-entity conversion, shared chart template creation and batch planning.
- Check saved firm and standard charts before proposing new templates. Review batch assignments and missing inputs on a private page.
- Carry verified template IDs and code maps into an approved opening-balances and fixed-assets pilot, with a tracker for per-entity receipts and tie-out.

## v1.0.0

First shared release of the Prosaic skills. Both skills live under `skills/` and use Xero exports.

- **Convert entity** for Claude and ChatGPT. Convert one entity, including opening balances, fixed assets and tie-out. Use an optional account code map from bulk template creation to carry across reviewed mappings.
- **Bulk template creation** for Claude. Group charts into shared templates, review and save them, and export an account code map for each entity.

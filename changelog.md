# Changelog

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

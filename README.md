# Prosaic skills

Prosaic skills give Claude and ChatGPT step-by-step workflows to help accountants move their clients' books from Xero to Prosaic.

## List of skills

- **Conversions** · [Claude ZIP](https://github.com/prosaichq/skills/releases/download/v1.12.0/conversions-v1.12.0.zip) · [ChatGPT ZIP](https://github.com/prosaichq/skills/releases/download/v1.12.0/conversions-chatgpt-v1.12.0.zip)
- **Fast demo** · [Claude ZIP](https://github.com/prosaichq/skills/releases/download/v1.12.0/fast-demo-v1.12.0.zip) · [ChatGPT ZIP](https://github.com/prosaichq/skills/releases/download/v1.12.0/fast-demo-chatgpt-v1.12.0.zip) · [Read it](skills/fast-demo/SKILL.md)
- **Bulk load** · [Claude ZIP](https://github.com/prosaichq/skills/releases/download/v1.12.0/bulk-load-v1.12.0.zip) · [ChatGPT ZIP](https://github.com/prosaichq/skills/releases/download/v1.12.0/bulk-load-chatgpt-v1.12.0.zip) · [Read it](skills/bulk-load/SKILL.md)

## When to use Bulk load

Add a whole client list at once. Upload a CSV or Excel list of clients and their entities, in any column layout, with optional bank accounts for each entity. Bulk load matches the columns, looks each entity up on the NZBN register, picks a chart template from your workspace, and creates everything after one approval. It never invites clients. Start from the [blank template](skills/bulk-load/template.csv).

## When to use Fast demo

Try Prosaic with one client's Xero Trial Balance export, or with the built-in Xero Demo Company if you have nothing to export. Fast demo sets up the entity, maps the accounts for your approval, posts the balances and checks they tie out. Use Conversions for a full conversion.

## When to use Conversions

Conversions puts every client on one of your firm's standard chart templates. Before converting any client, import the chart templates your firm already keeps in Xero Practice Manager or MYOB, or use Xero's default charts. Conversions never builds a chart for one client.

- **Convert one entity.** Answer a few plan questions first: the conversion date, how much history, and whether to bring across transactions, unpaid invoices or bills, fixed assets and tracking. Then export only the files the plan needs, usually the Trial Balance and the fixed asset register. Only accounts with a balance or movement come across, mapped to your standard chart.
- **Check your firm is ready.** Check that your standard charts are in Prosaic, and get help importing them.
- **Convert several entities.** Review which of your saved standard charts fits each entity and flag exceptions. Start with an approved pilot for opening balances and fixed assets.
- **No templates at all.** As a last resort, build shared templates from a set of your clients' charts.

## Install

Download the skill ZIP for your platform, then upload it to Claude or ChatGPT.

See [Converting a client from Xero](https://help.prosaic.works/article/151-converting-a-client-from-xero-with-claude-or-chatgpt) for the Prosaic setup instructions. Use your accounting exports in a private conversion session. The Xero export commands use Node 22.18 or newer and dependencies installed with `corepack yarn install --immutable` from the extracted skill folder.

## Maintaining and releasing skills

Each skill lives in `skills/<name>/`. Its `SKILL.md` describes when to use it and links to the detailed guides in `references/`. Keep scripts and files needed at runtime in that skill’s `scripts/` and `assets/` folders.

1. Enable the pre-commit check in your checkout with `git config --local core.hooksPath .githooks`. It checks the Git index, which contains the exact content staged for commit. Review the actual diff for personal information as well.
2. Update [changelog.md](changelog.md) with a heading matching the new tag, such as `## v1.1.0`. Both skills share one release version. Use a minor version bump for routine releases. Reserve major bumps for substantial changes to workflows or compatibility. Update the ZIP links above to match.
3. Stage the source changes and run `python3 scripts/release.py build` to check and build preview ZIPs in `dist/`. Update the package file list in [scripts/release.py](scripts/release.py) when adding a runtime file.
4. Merge the change into `main`. After checks pass, GitHub Actions uses the first version heading in the changelog to create the tag and release, with both platform ZIPs and the matching release notes. Versions with an existing GitHub release are skipped. To release a tagged commit manually, push its `vMAJOR.MINOR.PATCH` tag after the commit is on `main`.

Use fictional fixtures and leave the review page data empty. The hook and CI reject known sensitive patterns and files outside the approved source list. The ZIP builder reads staged file bytes directly and gives every entry the same date and permissions.

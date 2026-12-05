# Prosaic skills

Prosaic skills give Claude and ChatGPT step-by-step workflows to help accountants move their clients' books from Xero to Prosaic.

## List of skills

- **Conversions** · [Claude ZIP](https://github.com/prosaichq/skills/releases/download/v1.4.0/conversions-v1.4.0.zip) · [ChatGPT ZIP](https://github.com/prosaichq/skills/releases/download/v1.4.0/conversions-chatgpt-v1.4.0.zip)
- **Fast demo** · [Claude ZIP](https://github.com/prosaichq/skills/releases/download/v1.4.0/fast-demo-v1.4.0.zip) · [ChatGPT ZIP](https://github.com/prosaichq/skills/releases/download/v1.4.0/fast-demo-chatgpt-v1.4.0.zip) · [Read it](skills/fast-demo/SKILL.md)

## When to use Fast demo

Try Prosaic with one client's Xero Trial Balance export, or with the built-in Xero Demo Company if you have nothing to export. Fast demo sets up the entity, maps the accounts for your approval, posts the balances and checks they tie out. Use Conversions for a full conversion.

## When to use Conversions

Install Conversions for all of these scenarios. For each entity, export the Chart of Accounts from Xero with the **Report Code** column. For an entity conversion, also export the Trial Balance. If the entity has fixed assets, export its fixed asset register.

- **Convert one entity.** Use a suitable saved chart template or choose one before bringing across opening balances and fixed assets. You can also include comparatives, transaction history or eligible unpaid invoices.
- **Set up shared chart templates.** Review several clients’ charts together and decide which Prosaic standard templates to use and where the firm needs a new shared template.
- **Convert several entities when templates already exist.** Review which saved template fits each entity and flag exceptions. Start with an approved pilot for opening balances and fixed assets.
- **Set up templates and convert clients in a new workspace.** Review and save the shared templates first, then carry the approved assignments and account code maps into the batch conversion plan.

## Install

Download the skill ZIP for your platform, then upload it to Claude or ChatGPT.

See [Converting a client from Xero](https://help.prosaic.works/article/151-converting-a-client-from-xero-with-claude-or-chatgpt) for the Prosaic setup instructions. Use your accounting exports in a private conversion session.

## Maintaining and releasing skills

Each skill lives in `skills/<name>/`. Its `SKILL.md` describes when to use it and links to the detailed guides in `references/`. Keep scripts and files needed at runtime in that skill’s `scripts/` and `assets/` folders.

1. Enable the pre-commit check in your checkout with `git config --local core.hooksPath .githooks`. It checks the Git index, which contains the exact content staged for commit. Review the actual diff for personal information as well.
2. Update [changelog.md](changelog.md) with a heading matching the new tag, such as `## v1.1.0`. Both skills share one release version. Use a minor version bump for routine releases. Reserve major bumps for substantial changes to workflows or compatibility. Update the ZIP links above to match.
3. Stage the source changes and run `python3 scripts/release.py build` to check and build preview ZIPs in `dist/`. Update the package file list in [scripts/release.py](scripts/release.py) when adding a runtime file.
4. Merge the change into `main`. After checks pass, GitHub Actions uses the first version heading in the changelog to create the tag and release, with both platform ZIPs and the matching release notes. Versions with an existing GitHub release are skipped. To release a tagged commit manually, push its `vMAJOR.MINOR.PATCH` tag after the commit is on `main`.

Use fictional fixtures and leave the review page data empty. The hook and CI reject known sensitive patterns and files outside the approved source list. The ZIP builder reads staged file bytes directly and gives every entry the same date and permissions.

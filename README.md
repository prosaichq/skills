# Prosaic skills

Prosaic skills give Claude and ChatGPT step-by-step workflows to help accountants move their clients' books from Xero to Prosaic.

## List of skills

- **[Convert entity](https://github.com/prosaichq/skills/releases/download/v1.0.0/convert-entity-v1.0.0.zip)** (Claude) helps you convert one entity, from setting up its chart and posting opening balances to bringing across fixed assets and checking the balances against Xero. [ChatGPT ZIP](https://github.com/prosaichq/skills/releases/download/v1.0.0/convert-entity-chatgpt-v1.0.0.zip)
- **[Bulk template creation](https://github.com/prosaichq/skills/releases/download/v1.0.0/bulk-template-creation-v1.0.0.zip)** (Claude) helps you turn multiple Xero charts into shared Prosaic templates, review which template fits each entity, and export account code maps for later conversions.

## Install

Download the skill ZIP for your platform, then upload it to Claude or ChatGPT.

See [Converting a client from Xero](https://help.prosaic.works/article/151-converting-a-client-from-xero-with-claude-or-chatgpt) for the Prosaic setup instructions. Use your accounting exports in a private conversion session.

## Maintaining and releasing skills

Each skill lives in `skills/<name>/`. Its `SKILL.md` describes when to use it and links to the detailed guides in `references/`. Keep scripts and files needed at runtime in that skill’s `scripts/` and `assets/` folders.

1. Enable the pre-commit check in your checkout with `git config --local core.hooksPath .githooks`. It checks the Git index, which contains the exact content staged for commit. Review the actual diff for personal information as well.
2. Update [changelog.md](changelog.md) with a heading matching the new tag, such as `## v1.1.0`. Both skills share one release version. Use a minor version bump for routine releases. Reserve major bumps for substantial changes to workflows or compatibility. Update the ZIP links above to match.
3. Stage the source changes and run `python3 scripts/release.py build` to check and build preview ZIPs in `dist/`. Update the package file list in [scripts/release.py](scripts/release.py) when adding a runtime file.
4. Once the commit is on `main`, push the release tag. Use `vMAJOR.MINOR.PATCH`, for example `v1.1.0`. GitHub Actions builds all three ZIPs and publishes the changelog section as release notes.

Use fictional fixtures and leave the review page data empty. The hook and CI reject known sensitive patterns and files outside the approved source list. The ZIP builder reads staged file bytes directly and gives every entry the same date and permissions.

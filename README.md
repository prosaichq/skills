# Prosaic skills

Prosaic skills give Claude and ChatGPT step-by-step workflows to help accountants move their clients' books from Xero to Prosaic.

## Current skills

- **Xero conversion** helps you convert one entity, from setting up its chart and posting opening balances to bringing across fixed assets and checking the balances against Xero. [Download for Claude or ChatGPT](https://github.com/prosaichq/skills/releases/tag/prosaic-xero-conversion-v6)
- **Bulk chart templates** helps you turn multiple Xero charts into shared Prosaic templates, review which template fits each entity, and export account code maps for later conversions. [Download for Claude](https://github.com/prosaichq/skills/releases/tag/prosaic-xero-chart-templates-v3)

## Install

In the release's **Assets** section, download the named skill ZIP for your platform. GitHub's automatic source archives contain the whole repository.

See [Converting a client from Xero](https://help.prosaic.works/article/151-converting-a-client-from-xero-with-claude-or-chatgpt) for the Prosaic setup instructions. Use your accounting exports in a private conversion session.

## Maintaining and releasing skills

1. Enable the pre-commit check in your checkout with `git config --local core.hooksPath .githooks`. It checks the Git index, which contains the exact content staged for commit. Review the actual diff for personal information as well.
2. Update [changelog.md](changelog.md) with a heading matching the new tag, such as `## prosaic-xero-conversion-v7`. Update the download link above. The numbered source directories record the versions first imported into this repo. Git tags record later releases.
3. Stage the source changes and run `python3 scripts/release.py build` to check and build preview ZIPs in `dist/`. Update the package file list in [scripts/release.py](scripts/release.py) when adding a runtime file.
4. Once the commit is on `main`, push the release tag. Use `prosaic-xero-conversion-v<N>` or `prosaic-xero-chart-templates-v<N>`. GitHub Actions builds the matching assets and publishes the changelog section as release notes.

Use fictional fixtures and leave the review page data empty. The hook and CI reject known sensitive patterns and files outside the approved source list. The ZIP builder reads staged file bytes directly and gives every entry the same date and permissions.

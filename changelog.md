# Changelog

## v2.0.0

- The single-entity conversion skill is now `convert-entity`, and the shared chart template skill is now `bulk-template-creation`. Install the new ZIPs to use these skill names.
- Both skill folders now live under `skills/`. The conversion and template workflows still use Xero exports.

## v1.0.0

First release under a shared version for both skills. The workflows and supported platforms carry forward from the earlier standalone releases.

- **Xero conversion** for Claude and ChatGPT. Convert one entity, including opening balances, fixed assets and tie-out. Use an optional account code map from bulk chart templates to carry across reviewed mappings.
- **Bulk chart templates** for Claude. Group Xero charts into shared templates, review and save them, and export an account code map for each entity.

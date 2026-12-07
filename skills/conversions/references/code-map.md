# Use a code map file

[Bulk template creation](bulk-template-creation.md) reads the Xero charts of a whole firm, creates a few shared chart templates in Prosaic, and writes one **code map file** for each entity. The file says which template the entity uses and how each of its Xero accounts lines up with that template. Shared templates matter because entities on one template share transaction history and rules, so a template made from one client's chart loses that.

The file is optional. Never require it, and never ask a separate question for it. The first message only says: "If you already created shared templates for this firm, attach this client's code map file."

| Situation | What to do |
| --- | --- |
| The accountant gives a code map file for this client | Use it, after the checks below |
| No file | Use the firm's standard chart from [Choose a template](template-selection.md) and run the [match command](scripts.md#match-the-accounts-with-balances) |

The file is an input, not an authority. Every write still needs the accountant's approval. One file is for one entity, so never apply it to another client. Keep it private with the other working files. Use the supplied file or the matching file from this run’s verified template handover. Match the entity explicitly.

## The file

A JSON file with these fields (version 1). Template codes are the codes Prosaic saved, which can differ from the Xero code when the Xero code had letters or a slash.

| Field | Meaning |
| --- | --- |
| `version` | Format version, 1 |
| `entity` | The client's entity name |
| `template` | `name` and `id` (the saved chart ID, or null if not created yet) |
| `tier` | `native`, `recoded`, `xero-default` or `other` |
| `legalFormUnclear` | The legal form could not be worked out, so the template may be wrong |
| `likelyNotGstRegistered` | Almost every account is No GST |
| `map` | Xero code to template code, one target per source account. Bank accounts are not in it |
| `names` | Linked accounts where the Xero name differs from the template name |
| `mappedCodes` | The entity's original Xero codes for linked accounts whose saved codes differ. `fitsMappedCode` is true for 1–10 letters, digits, dots, slashes or hyphens. |
| `check` | Xero accounts with a possible match nobody confirmed (`basis`: `name` or `report code`) |
| `custom` | Xero accounts with no template counterpart |
| `unused` | Template codes this entity never had in Xero |

## Checks before the file is trusted

Run the `code-map` command ([usage](scripts.md#check-a-code-map-file)). It covers checks 1, 3 and 4. Check 2 needs the connector.

1. `version` is 1 and `entity` is this client.
2. `template.id` is set and the template exists (`get_chart_template`, version-only read). If `id` is null, find the template by name with `list_chart_templates` and confirm it with the accountant.
3. Every target in `map` exists in the saved template and is claimed by one source account. A missing target means the template changed after the file was written.
4. Every non-bank account in the Trial Balance appears in `map`, `check` or `custom`. The command lists accounts in none of them in `unresolvedRows`. Those were added in Xero after the file was written, so treat them as new unmatched accounts and show them. Rows already in `check` stay in `checkRows` for review, not in `unresolvedRows`.

If the file is for another client, use the saved template check without it. For stale, duplicate or new codes in this client's file, show the affected accounts and resolve those links explicitly.

## How each stage uses it

**Stage 1.** Accept the file with the other intake items. If `legalFormUnclear` is true, ask for the legal form in the same round as the other questions.

**Stage 2.** Use the verified template from the file. Run the `code-map` command with `--trial` and the template pages. Use its linked, to-check and custom counts in Approval 1. Resolve its `unresolvedRows` (accounts absent from `map`, `check` and `custom`) with the [match command](scripts.md#match-the-accounts-with-balances). Do not send `checkRows` through that command. If `likelyNotGstRegistered` disagrees with the GST answer, say so.

Explicit pairs take priority. Review `checkRows` and rows marked `check` or `custom`, stale targets, and any Xero-default code absent from `map`. A shared number is unsafe here. For example, Xero `477` Salaries can mean Depreciation in the firm's template. Use the reviewed target from the file or resolve the row with the accountant.

**Wrong template stop (with or without a file).** The [match command](scripts.md#match-the-accounts-with-balances) reports `wrongTemplate.stop`. It is true when three or more matched accounts are equity on one side and a liability on the other. Stop and ask one clear question. Do not list the differences one by one. Example: "This client looks like a sole trader, but Company is a company chart: codes 510 to 514 are shareholder loan accounts there. Use Sole trader / partnership?" Reason: if the differences are accepted, drawings post to a liability account and the balance sheet shows equity as debt.

**Stage 4, entity chart changes.** Build the change set from the file and the Trial Balance and show it in Approval 2:

| Change | Source | Rule |
| --- | --- | --- |
| Own names | `names` | Propose each one. Read the list first: a few may be a different account, not a renamed one |
| Mapped codes | `mappedCodes` where `fitsMappedCode` is true | Propose the entity account's original Xero code, such as `477`, as its `mappedCode`. Keep cross-chart pairs in the handover file. |
| Possible matches | `check` | Ask. Each becomes linked or custom |
| Custom accounts | `custom` | Propose creating only the ones with a balance in the Trial Balance or movement in the General Ledger. Leave the rest out: unused accounts do not come across |
| Unused template accounts | `unused` | Keep them by default. You may suggest hiding them for a small chart. Hide only when the accountant confirms |

When both tools are available, call `preview_chart_changes` before Approval 2. Pass the saved entity ID and its current template ID. Use current Prosaic account codes for updates and hides. After approval, send the same batch to `apply_chart_changes` with the preview token and an idempotency key. Reuse the key for an identical retry. If the preview is stale, reread the chart and present the revised preview. Otherwise use the individual chart tools for the approved changes.

**Stage 4, balances.** Start with `mappingSeed` from the `code-map` output. Give each `customRows` row the code of the account created for it. Resolve each `checkRows` and `unresolvedRows` row explicitly before posting. For bank rows, follow [Bank accounts](posting.md#bank-accounts).

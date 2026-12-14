# Create shared chart templates

This is a last-resort fallback. Use it only when the firm has no chart templates in Xero Practice Manager, MYOB or Prosaic, and asks for templates built from its clients' charts. Most firms should import their existing templates instead ([Choose a template](template-selection.md), step 1). Never use this workflow to make a template for one entity: every template here must serve a group of entities.

Work on one firm at a time. The input is one Xero chart of accounts export for each entity. The output is a small set of shared templates, an approved template for every entity, and a code map that the [entity conversion workflow](convert-entity.md) uses when it converts each client.

## Why templates matter

Hold these four facts in mind. Every decision below follows from them.

- **Sharing happens through the template account.** When two entities use the same template, Prosaic can use one entity's transaction history to suggest coding for the other, and one rule can cover every entity on the template. An account that exists only in one entity gets none of this.
- **A rename does not break the link.** An entity account keeps its link to the template account when the entity gives it its own name. So accounts such as "Shareholder 1 Drawings" belong in the template even though each entity renames them.
- **A template holds one account for each code, and an entity cannot change an account's type.** Two charts that use one code for different kinds of account cannot share a template.
- **Every extra template is another copy of the common accounts.** Copies drift apart over time. Make a template only when it earns its place.

A chart is a stack of blocks:

```
common accounts      income, costs, expenses, assets, loans   (the same for everyone)
owner block          by legal form: shareholders, or proprietor and partners, or beneficiaries
industry block       optional: farming, trades and so on
entity's own         bank accounts and a few accounts only this entity needs
```

Templates split on two axes, in this order. **Legal form** is a forced split, because owner blocks reuse the same codes for different kinds of account. **Industry** is an optional split: it is worth a template only when a large block of accounts is shared by several entities.

## Stage 1 · Get the charts and the firm's own view

1. If the Prosaic connector is available, silently call `get_current_workspace` and `list_chart_templates` before the first reply. Ask for the missing inputs and choices below together. Show the connected workspace and relevant saved templates. Follow [Choose a template](template-selection.md) before proposing new charts. If the main goal is assigning entities to existing charts, switch to [batch planning](batch-conversion.md).
   - **Files, in text.** A folder or zip with one **Chart of Accounts** CSV for each entity, with a **Report Code** column. A standard single-organisation export has no Report Code column, so ask for the practice export ([export guide](https://help.prosaic.works/article/163-how-do-i-export-a-xero-chart-of-accounts-with-report-codes)). Either put each file in a folder named for the entity, or name each file for the entity.
   - **The firm's own templates, in text.** The chart templates the firm already keeps in Xero, by name (for example Company, Sole Trader, Trust, Farm, Tradies). This says which groups to expect before any chart is read.
   - **A client list, strongly recommended.** One row for each entity with its legal form and, if known, its industry and whether it is GST registered. Two columns, `entity` and `legal_form`, are enough to help: legal form is the one fact the charts cannot always show. Without it, bring unclear cases to the accountant with the proposal. Send them the example below as a file with the request, so they can fill it in or match their own export to it. Write it to `client-list-example.csv` in your working folder with the Write tool, then send it with SendUserFile. Do not copy it out of the plugin folder with a shell command: that asks the user for permission every time.

     ```csv
     entity,legal_form,industry,gst_registered
     Example Company Limited,company,building,yes
     Example Sole Trader,sole trader,hairdressing,no
     Example Partnership,partnership,dairy farming,yes
     Example Trust,trust,rental property,no
     ```

     Accept any layout, including a list pasted in chat, and write it to a CSV yourself. Pass it to the script with `--clients`.
   - **Trial balances, if they have them.** These help but are not required. A trial balance for each entity shows which accounts carry a balance, so you can review live accounts first. The conversion needs the same export later, so it is no extra work for a client that will be converted.
   - **Destination.** Offer the connected workspace by name or "Proposal only". If there is no connector, offer a proposal. Record any requested workspace that differs from the connection and resolve it before saving.
   - **Template names.** Suggest "<Firm name> – <Template>". Show clashing names and propose a distinct name or ask whether to reuse a verified chart.
   - **Two policy choices.** Use the host's question tool if there is one. If the accountant does not answer one, use the default and say which you used.

   | Question | Choices (default first) | What it changes |
   | --- | --- | --- |
   | Is this the whole client list or a sample? | Sample · Whole list | With a sample, a group of one or two entities can still earn a template, because more will come. |
   | What should happen to charts that did not come from the firm's own charts? | Move Xero default charts to the firm's templates and ask about each other chart · Move all of them | The proposal for the `xero-default` and `other` tiers in Stage 4. |
2. Unzip into its own new, private folder. Run the script from a different folder ([usage](#the-scripts)).
3. Show a short intake table from the script's printed summary: entities, accounts, bank accounts set aside, groups and blocks found. If the script stops because a file has no Report Code column, ask for that file again.

**Checkpoint** Every entity has one chart with report codes. Client names and account lists stay in private files.

## Stage 2 · Find the groups

Read `families`, `groups`, `blocks` and `relations` in the output. Use code to read the JSON; do not load it whole.

| Output | What it means | What to do |
| --- | --- | --- |
| `families[].kind = "template"` | Charts that share codes and names, so they came from one practice chart. | These define the templates. |
| `families[].kind = "xero-default"` | The chart Xero gives a new organisation. Nobody chose it. | No template of its own. Place these in Stage 4. |
| `families[].kind = "other"` | A chart from another accountant or system. | Place these in Stage 4. |
| `groups[]` | A family split where the same codes hold different kinds of account (`clashCodes`). This is the legal form split. | Check `suggestedName` against `nameEvidence` and the firm's own template names. Rename with `templateNames`. |
| `blocks[]` | A set of accounts that a few entities share on top of a base chart. This is an industry block. | Read `sample`, name the block (`blockNames`), and compare it with the firm's list. |
| `relations[]` | For each pair of templates: accounts they share, codes that clash, and `drift`. | Use `drift` in Stage 3. |
| `templates[].listedForms`, `listedIndustries` | With a client list: the legal forms and industries of the entities on each template. | Use them to name groups and to see whether an industry has enough entities to matter. |

The script compares **code and name together**. Code alone misleads: the Xero default chart uses the same numbers as many practice charts for other accounts.

Judgement calls at this stage:

- **A group the firm expects but the data does not show** (the firm says it keeps a Tradies chart, and no block appears). Say so. Often the firm's general chart already holds those accounts, and no extra template is needed.
- **A block that is small or has few entities.** Starting rule: an industry earns a template when the block has about 20 accounts or more and 3 or more entities share it, or when the firm already keeps that template. For a sample, 1 or 2 entities are enough if the firm confirms it has more. Below that, treat the accounts as candidates for the base template or as custom accounts.
- **Two legal forms in one group.** Groups split only on a clash. Sole traders and partnerships usually do not clash, so they share a template with partner slots. A trust may sit with companies because beneficiaries reuse the shareholder slots. Propose a separate template when the firm keeps one or has several such entities; otherwise keep them together and say which accounts get renamed.
- **The client list disagrees with the charts.** `formConflict` marks an entity whose listed legal form is not the one its template was built for, such as a trust on the company template. `gstConflict` marks a listed GST status that the chart's tax codes do not support. Show both to the accountant. The list is usually right about legal form.
- **Nothing groups.** If no family has three members, lower `--min-family` or `--family-threshold` once and read the result. If charts still do not group, the firm has no common chart. Say so and stop; do not force a template.

**Checkpoint** Each group has a proposed name and each block has a proposed treatment. Bring both to Approval 1.

## Stage 3 · Decide what goes in each template

The script puts an account in a base template when half or more of the group's members have it. Then apply these rules and record each choice in the decisions file.

1. **Add the slot accounts.** Look in `minorityAccounts` for numbered or per-person accounts that only some members use: second and third owners, extra loans, hire purchases, rental properties, credit cards, intercompany accounts. Add them (`include`). They cost little, and each entity that uses one then shares it.
2. **Add accounts that many entities made by hand.** `recurringCustom` lists the same idea added to single charts, often under different codes. Propose one template account when about one entity in ten on that template has it, or when the accountant wants it. Choose a code that is free in the template and near similar accounts (`add`). On the next run the script links those entities by name.
3. **Leave these out.** Bank accounts: Xero rows of type Bank are set aside, because the conversion creates bank accounts for each entity. Accounts one or two entities use. Codes that different entities use for different things (few `members`, many `names`).
4. **Tax is the registered default.** The script flags entities where almost every account is No GST. That is an entity setting, so those entities do not change the template's tax codes and do not need another template.
5. **Fix drift between sibling templates.** For each `relations[].drift` row, propose one value for both templates and say which one changes.
6. **Do not put two meanings on one code.** If a clash appears inside a group, split the group or leave the account out.

**Checkpoint** Each template has an account list, and every choice that is not the script's default is written in the decisions file.

## Stage 4 · Place every entity

`entityReport` gives each entity a proposed template, a `tier` and counts: `same`, `renamed`, `recoded` (the same account under another Xero code), `check` (a possible match), `custom` and `templateUnused`.

| Tier | Meaning | What to propose |
| --- | --- | --- |
| `native` | Uses the practice codes already. | Its group's template. Nothing to ask. |
| `recoded` | The practice accounts under other numbers. | Move it. The entity takes the template's codes and the code map keeps the Xero numbers. |
| `xero-default` | Xero's default chart. | Follow the Stage 1 answer. By default, move it to the template for its legal form. |
| `other` | A chart from elsewhere. Usually half or less links. | Follow the Stage 1 answer. Move it to the closest template for its legal form. Its accounts with balances that do not fit become entity-only accounts at conversion. Never keep its own chart as a template of one. |

For `xero-default`, review common pairs once for the firm. A pair records the source name and target code for its template. Codes can collide: Xero code 477 for Salaries may mean Depreciation in a firm’s chart. A reviewed pair goes into the entity's code map, and its own original code goes into its entity account's `mappedCode`. Keep unresolved accounts open for conversion review.

For `other`, establish legal form and industry, then propose the template. Leave individual possible and custom matches for conversion and mark the counts as estimates. For `recoded`, review uncertain pairs that affect the proposal. `checkAccounts` and `basis` give hints. A shared report code can suggest a candidate. Check its meaning and keep one target per source account. If balances are available, review live accounts first.

Ask the accountant when:

- `formUnclear` is true. The owner accounts do not show the legal form and no client list gives it. Ask; do not guess from a person's name.
- `formConflict` is true. The client list and the chart point at different legal forms.
- `partialBlocks` is set. The entity has some accounts of an industry block but not the block. Ask whether it belongs on the industry template.
- A legacy entity would keep more accounts as custom than it links.

Template accounts the entity never had (`templateUnused`, listed in `unusedCodes`) stay in its chart by default, so a sibling's history can suggest them. You may suggest a tidy-up for an entity with a small chart, where most of the template would go unused. Hide accounts only when the accountant confirms it for that entity. The same holds for an account with no balance: suggest, and let the accountant decide. A hidden template account can be restored later.

**Approval 1** Build the proposed rows and publish the private review page using [Review, approve, save and verify](review-and-save.md). Use it for every template. Include template names, account counts, the destination, request sizes, system roles, replacement codes, and a summary of entity assignments and unresolved choices. Put questions about specific rows in the grid notes. Gather the remaining questions in this round. A private CSV is the fallback when the host cannot publish the page.

## Stage 5 · Create the templates in Prosaic

Load these tools together, allowing for connector prefixes: `get_current_workspace`, `list_chart_templates`, `propose_chart_template`, `list_report_categories`, `create_chart_template`, and `get_chart_template`. Follow [the review and save steps](review-and-save.md) to merge the exact approved rows, validate complete requests, save, and compare the results by script. If the accountant chose proposal only, hand over the reviewed lists and skip saves.

Call `get_current_workspace` to confirm the connected workspace and country. If the destination differs, ask the accountant to reconnect. If the tool or the create argument `expectedWorkspaceId` is missing, refresh the tool list or reconnect. If either is still missing, continue with a proposal. If any reviewed row, name, or destination changes after approval, confirm that change. For each template send one guarded create, or verify the chart the accountant approved for reuse.

**Checkpoint** Each saved template has a recorded ID and a complete row comparison. Give the accountant the verification counts.

## Stage 6 · Hand over to the conversions

Run the script a last time with `--maps-dir` and the verified handover decisions file from Stage 5. It writes one **code map file** for each entity. The file holds what a conversion needs to bring that entity's chart into line with its template:

| Field | Holds | The conversion uses it to |
| --- | --- | --- |
| `template` | The template's name and saved ID. | Create the entity on that template. |
| `map` | Each Xero code and the template code Prosaic saved for it. | Start its account mapping for balances and history. |
| `names` | Accounts where the entity's Xero name differs from the template's. | Give the entity its own names. The template link stays. |
| `mappedCodes` | Accounts where the Xero code differs from the saved code, and whether the Xero code fits as a mapped code. | Save the Xero code as the mapped code. |
| `custom` | Xero accounts with no template counterpart. | Create entity accounts, after asking about the ones with no balance. |
| `check` | Possible matches that nobody confirmed. | Ask, then treat each as linked or custom. |
| `unused` | Template codes the entity never had. | Suggest a tidy-up. Hide only on the accountant's word. |
| `tier`, `legalFormUnclear`, `likelyNotGstRegistered` | Flags from this analysis. | Check entity settings. |

Entity mapped codes accept up to 10 characters from A–Z, a–z, 0–9, dot, slash and hyphen. A Xero code such as `773a` can be a mapped code for Prosaic account `773`. Regenerate older code maps with the saved decisions to refresh `fitsMappedCode`.

At handover, check whether the connector offers `preview_chart_changes` and `apply_chart_changes`. The conversion skill previews changes for one saved entity, shows the result for approval, then applies the reviewed batch with its preview token. Updates and confirmed hides use the current Prosaic account code. Each batch accepts up to 250 changes, including up to 50 custom accounts. If the tool pair is unavailable, hand over the proposed changes for approval and individual saves.

Give the accountant one tracker table: entity, template name and ID, tier, counts of names, mapped codes and custom accounts, and the flags. Say where the code map files are, because the conversion asks for them.

When you run [entity conversion](convert-entity.md), reuse the saved template and read the entity's code map file if one is supplied. A conversion also works without it. For multiple conversions, take the verified handover into [batch planning](batch-conversion.md). Template approval covers template writes only.

## Rules for every stage

- Use the script for facts and your judgement for meaning. Do not count or group by hand, and do not let a name match stand in for a decision about what an account is.
- Record every decision in the decisions file, so a rerun gives the same answer and the accountant can see why.
- Show each proposed write and wait for approval. Keep client names and account lists out of public artifacts and logs.
- Aim for two question rounds: the intake and Approval 1.
- Say what you could not check. Counts for entities that are not `native` are estimates until their matches are reviewed.

## The scripts

See [Review, approve, save and verify](review-and-save.md) for the commands that build, merge, send, and compare reviewed rows.

`node scripts/chart-review-cli.ts payloads` turns the reviewed rows into one account array per template and a map of Xero codes to saved codes. Run it as `node scripts/chart-review-cli.ts payloads rows.json payloads/ --country NZ` with the verified country. In the final input, a row may include `systemRole` and `description` after `reviewNote`. Use `null` for the role when supplying only a description. Use a new output folder for each review run.

`scripts/group-charts-cli.ts` uses the Node setup in [the scripts guide](scripts.md). It reads the exports locally.

```sh
node scripts/group-charts-cli.ts CHARTS_FOLDER --out analysis.json --clients clients.csv
node scripts/group-charts-cli.ts CHARTS_FOLDER --out final.json --clients clients.csv --decisions decisions.json --maps-dir maps
```

Use a new `--out` path for each run. It prints counts only. `--clients` is optional: a CSV with `entity`, `legal_form`, `industry` and `gst_registered` columns, any of which may be absent. Use the same entity names as the chart folders or files. The script trims and normalises Unicode names. Options: `--family-threshold` (default 0.45, the code and name overlap that joins two charts), `--min-family` (3), `--block-min` (20 accounts), `--repeat-min` (3 entities).

The decisions file. Template and block names are the ones you set here; group and block keys come from the first run.

```json
{
  "templateNames": {"family1-lia": "Company", "family1-equ": "Sole trader / partnership"},
  "blockNames": {"block-1": "Farming"},
  "include": {"Sole trader / partnership": ["520", "521"]},
  "exclude": {"Company": ["602"]},
  "add": {"Company": [{"code": "281", "name": "Wage Subsidy", "type": "Other Income", "taxName": "No GST", "reportCode": "REV.OTH.GRA"}]},
  "assign": {"Entity name": "Sole trader / partnership"},
  "match": {"Entity name": {"404": "302"}},
  "xeroDefaultMap": {"Company": {"477": {"sourceName": "Salaries", "targetCode": "6500"}}},
  "rename": {"Company": {"3000": "Equipment finance"}},
  "override": {"Company": {"6100": {"reportCode": "EXP"}}},
  "placement": {"Company": {"7200": {"groupKey": "ass.fixed", "categoryKey": "ass.office.accumdep"}}},
  "savedTemplateNames": {"Company": "Example Firm – Company"},
  "codes": {"Company": {"773a": "773.1"}},
  "templateIds": {"Company": "<chart ID from Stage 5>"}
}
```

`include` and `exclude` take Xero codes from that group's own charts. `add` creates an account no chart supplied under one code. `assign` sets an entity's template. `match` links one of the entity's Xero codes to a template code. `codes` records the code Prosaic saved for a Xero code it had to replace; an entry for a base template also applies to its industry versions. `templateIds` puts each saved chart ID into the code map files.

`rename` and `override` preserve reviewed changes to source rows. `placement` records reviewed reporting, machine tax, system role and description changes. A firm-specific `xeroDefaultMap` can vary by target template. Enter the original Xero code and expected name, then the target template source code. `savedTemplateNames` controls the names used for saving and handover. Build the final handover from verified rows so grid additions, removals and renamed accounts are reflected.

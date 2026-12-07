# Plan or run a batch conversion

Use this workflow for several entities. Every entity goes on one of the firm's saved standard charts. Never create a template for one entity. The first outcome is a private, read-only plan. Run a small conversion pilot only when the accountant asks to proceed and approves the writes. Use [Convert an entity](convert-entity.md) for posting and verification. Each entity keeps its own settings, chart mapping, bank details and receipts.

## Intake and shared templates

1. Confirm the source, destination workspace and mode. Ask for a roster with one stable key per entity, its name, legal form, preferred template if any, and the files that belong to it. Ask for one Chart of Accounts with Report Code and one initial Trial Balance per entity. The batch planner still compares each client's full chart, so it needs the chart export. A single-entity conversion does not. For a pilot, also collect the fixed asset register or confirmation that it has no assets, plus the [single-entity intake facts](convert-entity.md#stage-1--agree-the-plan-then-get-the-files). Accept different balance dates, filing settings and stages for different entities. Keep their files in separate private folders. Confirm unclear file-to-entity matches before using the files.
2. Check the destination and [choose template candidates](template-selection.md). Include any saved template the accountant nominated, the verified template from an earlier handover, and sensible standard or firm options for the legal form. If the firm's standard charts are not saved yet, import them first, as in [Choose a template](template-selection.md#step-1--check-the-firms-standard-charts-once-per-firm). If an entity fits none of them, hold it and ask the accountant which standard chart to use. Use [bulk template creation](bulk-template-creation.md) only when the firm has no templates anywhere and asks for it. Then re-read saved templates and take the verified IDs and maps into the batch plan. The roster key stays the same across these steps.
3. Run the [export parser](scripts.md#read-the-source-files). Get a read-only proposal in source order for each chart, then fetch every page of each saved candidate with the [saved-template check fields](scripts.md#check-a-saved-charts-v2-template). Read each saved chart once for the batch. Keep source files, parsed exports, tool results and the manifest below private. When an export is missing, put the entity in the manifest with the fields you have so it appears in the review.

## Build the private review page

Write a manifest in the private working directory. Paths are relative to it. Each set of template pages must come from `get_chart_template` for the named ID and one version. The template IDs and workspace fields come from the current connector. Include only candidates suited to at least one entity's circumstances. When a template clearly cannot apply to an entity, explain why alongside the report. Use each entity’s optional `candidateTemplateIds` to limit its comparison to relevant charts. A chart proposal must use the destination country.

```json
{
  "workspace": {"id": "workspace-id", "name": "Example Practice", "country": "NZ"},
  "templates": [
    {"id": "company-id", "name": "Company", "pages": ["company/page-1.json"]}
  ],
  "entities": [
    {
      "key": "E01",
      "name": "Example Company Limited",
      "legalForm": "company",
      "chart": "e01/chart.json",
      "proposal": "e01/proposal.json",
      "trial": "e01/trial.json",
      "candidateTemplateIds": ["company-id"],
      "preferredTemplateId": "company-id",
      "codeMap": "e01/code-map.json"
    },
    {"key": "E02", "name": "Example Trust"}
  ]
}
```

`preferredTemplateId` and `codeMap` are optional. Use the existing code map for its entity only. The planner checks it against the chart and verified saved rows. A wrong entity, stale target, new source account, or absent target template brings the map back to review. When there are no saved templates, use an empty list. If the connector is unavailable, offer file intake and a provisional grouping plan. Wait for a verified workspace and saved chart rows before proposing a confirmed assignment.

```sh
python3 -B scripts/plan_batch.py WORK_DIR/batch.json WORK_DIR/review
```

Use a new output directory on each run. `index.html` gives the accountant the candidate charts, accounts with balances still to review, type clashes, roles, and report and tax differences. The planner compares name evidence and reviewed pairs first. A number alone never links accounts. Treat suggestions and partial coverage as review evidence. Inspect live exceptions, ties and the relevant owner-account and industry evidence before recommending a template.

Share only `index.html` as a private review page or attachment. Keep `plan.json` private. If the host cannot open or privately share the page, export the same entity keys, choices, dates, exceptions and plan ID to a private CSV. Ask the accountant to confirm the plan ID and entity keys they accept, and record the exact template IDs. Leave held entities pending. If an input or assignment changes, generate a fresh plan and confirm the changed items. The initial review confirms assignments and readiness. Actual writes require the separate proposals below.

## Pilot opening balances and fixed assets

1. Preflight the batch. For each entity, verify the template version against the plan, the correct source files and cutoff, a balanced Trial Balance, appropriate currency, the approved mapping and any bank or asset exceptions. Check for an existing destination client or entity using the confirmed identity and workspace. Ask about legal form, GST, missing files and bank or report exceptions together. Keep entities with unresolved material issues on hold. Comparatives, history and unpaid invoices stay in the single-entity workflow.
2. Choose a small accountant-approved pilot, starting with one representative entity. Prepare the [entity settings](convert-entity.md#stage-2--set-up-the-entity) and [balances and asset proposals](convert-entity.md#stage-4--map-and-post-balances). Each approval names the workspace, entity keys and the exact settings, chart, banks, journal totals and assets it covers. One approval can cover multiple prepared proposals. Reconfirm any change before writing. A template assignment by itself does not approve provisioning or posting.
3. Convert one approved entity at a time through the single-entity stages. Prefer `create_journals` for the opening journal when advertised and within its limits. Send the script-built journal's narration, date, tax mode and lines as one item in `journals`, with its entity ID and `autoPost` at the top level. Keep the same idempotency key and exact payload for an identical retry. Use the approved preview and retry key for chart changes. Read back and tie out the first entity before the accountant decides whether to continue with the remaining approved proposals.
4. Keep a private tracker with one record per entity key. Record the workspace, approved plan ID, stage and scope, dates, template ID and version, destination client and entity IDs, approved payload references, operation retry keys and saved journal and asset IDs. Record each result before doing the next write. Keep the tracker separate from the review page. Resume from the first incomplete checkpoint only after reading back prior receipts in the same workspace.
5. If client or entity creation times out, read back with `list_clients` or `list_entities` and reconcile against the approved identity and settings. Reuse a result only when you can establish it belongs to that write. If the outcome is ambiguous, hold the entity. Apply the same rule to other writes without a supported retry key. For keyed retries use the original request and key. A changed or stale request needs a new preview and approval. Report each entity as tied out, on hold, or ready for an agreed handoff.

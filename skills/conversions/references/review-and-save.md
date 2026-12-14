# Review, approve, save and verify

Work in a fresh private folder. Use the review page for every proposal. If the host cannot publish it privately, send the rows as a private CSV and get written approval of the final payload. Keep input charts and tool results out of the published review folder.

## Prepare the review

1. Run grouping with the client list and decisions. Put the confirmed entity assignments in that analysis. In decisions, set "savedTemplateNames" by analysis template name. Keep analysis names stable for matching.
2. Verify the connector with "get_current_workspace". Fetch "list_report_categories" without "entityId", and save its complete response as "taxonomy-live.json". Before using the response, check its workspace ID and country. Fetch "list_chart_templates" if the connection changed since intake. For any name clash, propose an available name or ask to reuse the existing chart. Reuse requires the accountant's approval and a full match against the approved rows.
3. Generate one request file per complete template. Call "propose_chart_template" with each file's arguments and the verified country. Pass the JSON directly when the host supports it. Save each response as "proposals/t1.json", "proposals/t2.json" and so on. Hosts can give a large response as a file. For an inline response, write it privately to a file. The tool checks for duplicate codes and roles within each template. Keep the chart whole. If a request is too large for the connector, use the approved app workflow or stop at a proposal.

   ~~~sh
   node scripts/chart-review-cli.ts requests analysis.json requests --country NZ
   ~~~

4. Copy the review-page folder to "review" and generate its live data. Correct known source data in "decisions.json" and rerun grouping before requesting proposals. Put reviewed reporting, tax, role, or description overrides in "placement", keyed by analysis template name and source code. Use "list_report_categories" to resolve reporting exceptions. Choose an assignable group and a category eligible in that group, or use null where the group and account function permit it. The proposal uses exact approved Xero report-code mappings and limited type fallbacks. Names identify some system roles. Review missing categories, type conflicts, ambiguous roles, and unknown tax. Use the suggested replacement codes when suitable and keep original codes in the handover.

   ~~~sh
   node scripts/chart-review-cli.ts review analysis.json decisions.json review \
     --country NZ --proposals proposals --taxonomy taxonomy-live.json --workspace-id VERIFIED_ID
   ~~~

   For a proposal without a connector, omit the last three options and use the bundled taxonomy for a New Zealand draft. Give unresolved placements clear notes. For an Australian draft without live taxonomy, leave reporting placement unresolved and explain that it needs the Australian taxonomy before review. For proposal-only runs with a connector, read-only proposals and live taxonomy are still available.

5. Use the script below on the initial rows to check request sizes before asking for approval. If the script flags an incomplete row, mark it on the page and state which requests are pending. Show proposed code replacements and system roles alongside the review page and resolve any ambiguity with the accountant. Required roles must have one reviewed account each. A row's original source code can be saved as "mappedCode" only if it fits the server format. Put cross-chart match pairs in the code map.

## Collect approval and lock the rows

Publish "review" as a private Artifact with the "db" capability. Each template has its own tab. Use the row notes for questions about specific rows. Use the approval summary for the destination, choices about entities, proposed code replacements, system roles, any descriptions planned for shared templates, and request sizes.

Retrieve the artifact's "edits" collection and "meta/approval" document using "ArtifactData". Save the document values from "edits" as a JSON array, and write the approval document value as a JSON object. Run the merge against the exact folder published for approval. If the script reports approval does not match, reload both documents. Ask for approval again only if the rows, names, or destination changed, or if unresolved validation prevents saving. In that case show the changed rows and update any affected request sizes.

~~~sh
node scripts/chart-review-cli.ts merge review edits.json approval.json approved-rows.json
node scripts/chart-review-cli.ts payloads approved-rows.json payloads \
  --country NZ --review-dir review --workspace-id VERIFIED_ID
~~~

For a written approval when the page is unavailable, use the exact rows the accountant approved as "approved-rows.json". Check the completed payload, including all required roles and the live report taxonomy, before any save. The script measures the full JSON-RPC request in UTF-8, including its generated wrapper. Use the verified ID as "expectedWorkspaceId" even if there is only one workspace. If the caller adds wrapper metadata, allow for those bytes too. MCP accepts up to 256 KiB (262,144 bytes). Stop before any request that exceeds that limit.

## Save and read back

1. Use each "tN.arguments.json" unchanged for one "create_chart_template" call. "tN.request.json" shows the complete JSON-RPC request and "tN.create.json" holds the accounts for comparison. A request within the limit needs no separate size approval. Use "expectedWorkspaceId" on every create. On "WORKSPACE_MISMATCH", stop and reverify the connection. Check "data.workspace.id" before recording "data.id".
2. If the result is uncertain after a timeout, list templates and verify the candidate rows before retrying. If a create returns "details.accountIssues", look up each zero-based "index" in that exact "tN.create.json" array. Use "accountCode", "field", "message", "allowed" and "totalAccountIssues" when present. Review "details.missingAccounts" in the same pass. Get approval for corrected rows and verify earlier successful saves before continuing.
3. Call "get_chart_template" with the saved "chartId" and "editable: true". Save the response and compare it against "tN.create.json". If "editable" is null, fetch every regular page with "includeLookups: false" and the fields "templateUpdatedAt", "code", "name", "taxCodeValue", "reportGroupKey", "reportCategoryKey", "mappedCode", "systemRole", and "description". Pass the page files in order. Read-back reports missing, extra and changed rows. A nonzero exit means the chart is still unverified.

   ~~~sh
   node scripts/chart-review-cli.ts compare saved-t1.json payloads/t1.create.json
   ~~~

4. Report sent and saved counts and verification results per template. Give the editor link "https://app.prosaic.works/charts/{chartId}". Save each verified ID in "verified.json" as "t1", "t2", and so on. Include IDs of verified reused charts. Generate the final decisions file and then the per-entity code maps.

   ~~~sh
   node scripts/chart-review-cli.ts handover analysis.json decisions.json approved-rows.json \
     verified.json review/taxonomy.json handover-decisions.json
   python3 -I scripts/group_charts.py CHARTS --clients clients.csv \
     --decisions handover-decisions.json --out handover-analysis.json --maps-dir maps
   ~~~

If a grid edit removed a target of a reviewed account pair, review that pair again and correct it in the handover decisions. Rerun grouping to refresh the maps.

For proposal-only handover, use the usual grouping decisions and leave saved IDs empty. Say which rows are unresolved and which account matches are estimated.

# Choose a template

Every entity goes on one of the firm's standard charts. Never create a chart template for one client, and never propose a client's own Xero chart as a template. A template made for one entity is a bespoke chart: it shares no history or rules with other clients, and it carries every unused account across.

## Step 1 · Check the firm's standard charts (once per firm)

1. Confirm the destination with `get_current_workspace` and list its saved templates with `list_chart_templates`. Every new workspace starts with Prosaic's built-in charts: a standard business template, and **Company**, **Trust**, **Sole Trader** and **Partnership** charts based on the AO/XPM practice charts, with MYOB Accountants Office (AO) codes as mapped codes. These are a good fallback, but they are not the firm's own charts. Use the names and IDs returned for this workspace.
2. Ask which chart templates the firm uses today, if the saved list does not already show them. Most firms keep their own templates in Xero Practice Manager (XPM), usually edited copies of Xero's defaults. Firms moving from MYOB may use Xero's MYOB or APS conversion templates.
3. **If the firm's templates are not in Prosaic yet, import them before any client conversion.** One Prosaic template for each firm template, never one for each client.
   - In the app (recommended): **Charts → New template → Import from Xero**, with the template exported from XPM as CSV or XLSX. The file needs Code, Name, Type and Tax Code columns. A Report Code column gives each account its report placement. Account codes and names come across as they are in Xero. A code with letters or symbols, or a duplicate code, keeps the Xero code as the mapped code and needs a new number. See the [app handoff](setup-and-handoffs.md#charts-v2-app-handoff).
   - With the connector: follow [Import a firm template](posting.md#import-a-firm-template) with the same export. Use this only for the firm's template exports, never for a client's chart.
4. **If the firm has no templates of its own**, offer the built-in charts. In the app, **Charts → New template** also offers Xero Demo Company (Prosaic codes, with Xero's demo company codes as mapped codes), iFirm Company and IR10, as well as the four AO/XPM charts. The connector cannot add a built-in chart to a workspace. Hand off to the accountant to select and save it, then re-list and verify the saved chart and ID. The built-in chart's catalog key is not a saved template ID.
5. Only if the firm has no templates anywhere and asks for its own built from its clients' charts, offer [bulk template creation](bulk-template-creation.md). This is rare. Firms usually start from their own templates or from Xero's defaults.

**Checkpoint** The firm has at least one saved standard chart that suits the client's legal form.

## Step 2 · Choose the chart for this client

1. Use the chart the accountant names, or the one an existing entity of this client already uses. A prior [code map](code-map.md) also names one. Otherwise propose the firm's chart for the client's legal form, then industry. Ask only if more than one chart fits.
2. Match the client's accounts with balances to that chart with the [match command](scripts.md#match-the-accounts-with-balances). It reads the Trial Balance, and the General Ledger when history is in scope. Accounts with no balance or movement are not in those exports, so they never come across. Template accounts the client does not use stay in the chart and cost nothing.
3. Review what the command finds:
   - `matches`: the same code, or the client's Xero code saved as a mapped code. Nothing to ask.
   - `suggested`: the same name under another code. Confirm each one. A shared name or number is only a lead.
   - `unmatched` and `ambiguous`: the accountant decides each one. Prefer an existing template account with the same meaning, and record any combination. If none fits, propose an account for this entity only (`create_chart_account` or `apply_chart_changes`). Do not change the shared template for one client.
   - `wrongTemplate.stop`: the owner accounts suggest another legal form. Stop and ask one question, as in [the code map guide](code-map.md#how-each-stage-uses-it).
   - `missingRoles`: a system account the chart lacks. Raise it as a firm template fix, not a client fix.
4. If the same unmatched account appears for many clients, suggest the firm adds it to its standard template. A shared template edit needs approval of its effect on every entity that uses the template.

Example: a company whose accounts with balances all match the firm's **Company** chart, except one "Wage Subsidy" income account, uses that chart and gets one reviewed entity-only account. A trust using beneficiary equity should not go on the Company chart if that chart holds those codes as shareholder liabilities, even if the numbers agree.

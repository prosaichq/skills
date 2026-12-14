# Setup and handoffs

At Stage 2, check the tools available for the chosen scope. Mention the needed manual steps in one line. Consolidate remaining app actions at the end where their dependencies allow.

## Handoffs

| Open item | Action | Where |
| --- | --- | --- |
| Bank account known but feed not connected | An approved `create_bank_account` can create the ledger account first. Offer `generate_onboarding_link` for the right client. A feed can attach to a unique match on that client's full NZ account number. | [Getting started](https://help.prosaic.works/article/53-getting-started-with-prosaic) |
| Bank account details missing or unsupported | Agree the suspense posting. Reclass from suspense with a journal dated **B** once the ledger account exists. | [Bank account setup](posting.md#bank-accounts) |
| Bank has no feed | Import bank transactions manually if needed. | [Manual bank import](https://help.prosaic.works/article/67-how-do-i-import-bank-transactions-manually-for-a-client) |
| Entity setting unavailable or refused | Give the proposed and saved values, reason and safe next step. Link to `settingsUrl`. Finalised GST returns require an accountant's decision. | Prosaic entity settings |
| The firm's standard charts are not in Prosaic yet | Import each firm template from its Xero Practice Manager export, once for the firm, before any client conversion. Never build a template for one client. | [Charts V2 app handoff](#charts-v2-app-handoff) |
| Existing entity needs a replacement template | Have the accountant apply the agreed template. Reread the chart afterwards. | [Chart of Accounts Templates](https://help.prosaic.works/article/64-chart-of-accounts-templates) |
| A firm template is missing mapped codes | Add the agreed mapped codes to the firm's template once, so every client on it benefits. | [Chart of Accounts Templates](https://help.prosaic.works/article/64-chart-of-accounts-templates) |
| Depreciation or GST periods still open in Xero | Finish up to the agreed cutoff and re-export affected files. | Xero |
| Accounts Receivable beta needed for approved scope | Ask Prosaic to enable it for the workspace. | [Accounts Receivable beta](https://help.prosaic.works/article/143-accounts-receivable-beta) |

## Charts V2 app handoff

- To import a firm template in an enabled NZ workspace, use **Charts → New template → Import from Xero** with the template exported from Xero Practice Manager (CSV or XLSX with Code, Name, Type and Tax Code, and ideally Report Code). For a built-in chart, use **Charts → New template** and choose it. If the import is unavailable, have a workspace owner or admin prepare the approved accounts in the editor.
- For a saved template use its editor URL, for example `https://app.prosaic.works/charts/{chartId}`, or open **Charts** and select the template by name. Use the editor for changes that need an app write. For a shared edit, confirm the affected entities before saving.
- Read back any manual changes before continuing. For an existing entity, have the accountant apply a replacement template in Prosaic if needed.

## Tools and fallbacks

Use the connector's advertised fields and allow for tool prefixes. If a tool is unavailable, use the fallback for that step. Carry any unsupported write as an app handoff.

| Tool | Stage | Fallback |
| --- | --- | --- |
| `get_current_workspace` or `expectedWorkspaceId` missing from a required create tool | 2 | Refresh the tool list or reconnect. If still missing, complete the approved setup in the intended workspace in Prosaic. |
| `list_clients` | 2 | Confirm email and client record in Prosaic. |
| `create_client` | 2 | Have the accountant add the client and choose whether to invite. |
| `list_entities` | 2, 4 | Verify access, approved settings, tax rate and linked bank accounts in Prosaic before relying on them. |
| `list_report_categories` | 2, 4 | Confirm available placements in the editor. |
| `list_chart_templates` | 2 | Find the intended template in Charts. |
| `get_chart_template` | 2, 4 | Verify account rows and edit from the Charts editor. |
| `get_nzbn` | 2 | Use `search_nzbn` or confirm the provider's details with the accountant. |
| `search_nzbn` | 2 | Use a known NZBN or look up the industry code by activity. |
| `search_industry_codes` | 2 | Ask for the recognised code or use the app's industry picker. |
| `propose_chart_template` | 2 | Map by report code using `list_xero_report_mappings` and validation. |
| `list_xero_report_mappings` | 2 | Use the Charts V2 app import or editor. |
| `create_chart_template` | 2 | Create the approved template in Charts. |
| `create_entity` | 2 | Create the entity in the app from the approved table. |
| `update_entity` | 2 | Use the entity settings page and read back the saved values. |
| `delete_entity` | 2 | For an explicitly approved, empty entity created this run, hand off to an authorised user. |
| `list_dimensions` | 2, 4, 5 | Confirm required dimensions and options in Prosaic before posting. |
| `list_chart_accounts` | 4 | Get the current chart from Prosaic and confirm codes and IDs. |
| `list_client_bank_accounts` | 4 | Confirm ownership and existing bank connections in the app. |
| `link_bank_accounts` | 4 | Link the approved account to the entity in Prosaic. |
| `create_bank_account` | 4 | Create or link in Prosaic, or use the approved suspense fallback. |
| `generate_onboarding_link` | 4, 8 | Have the accountant invite the client and set up the feed in the app. |
| `update_chart_account` | 4 | Edit the entity chart in Prosaic. |
| `create_chart_account` | 4 | Create the account in the entity chart in Prosaic. |
| `list_global_accounts` | 4 | Select the matching global account in the legacy editor. |
| `add_template_account` | 4 | Add the approved row in Charts. |
| `update_template_account` | 4 | Edit the approved row in Charts. |
| `update_chart_template` | 4 | Use the single-account tools for a small change, or use Charts. |
| `list_journals` | 4 | Verify dates, status and duplicate risk in Journals. |
| `create_journal` | 4, 6 | Post the approved lines in Journals. |
| `create_journals` | 4, 6 | Post individually with duplicate checks or use the app. |
| `list_fixed_assets` | 5 | Verify existing and active assets in Fixed Assets. |
| `list_fixed_asset_types` | 5 | Check existing types in Fixed Assets. |
| `create_fixed_asset_type` | 5 | Create the approved missing types in the app. |
| `import_fixed_assets` | 5 | Use `create_fixed_asset` draft by draft or CSV import in the app. |
| `create_fixed_asset` | 5 | Use the structured bulk import or approved app import. |
| `get_fixed_asset` | 5 | Open the specific draft or active record in Fixed Assets. |
| `update_fixed_asset` | 5 | Correct the verified draft in the app. |
| `activate_fixed_assets` | 5 | Use Fixed Assets bulk activation, or individual activation with purchase journals off. |
| `list_invoices` | 6, 8 | Check invoice duplicates and amounts due in Prosaic. |
| `list_contacts` | 6 | Match each contact in Prosaic. |
| `create_contact` | 6 | Create the approved missing contacts in the app. |
| `create_invoice` | 6 | Enter the approved pilot and remainder in the app. |
| `get_invoice` | 6 | Verify the pilot amount and status in Prosaic. |
| `list_bills` | 6, 8 | Check bill duplicates and amounts due in Prosaic. |
| `create_bill` | 6 | Enter the approved pilot and remainder in Bills. |
| `approve_bill` | 6 | Approve each entered bill in Bills. |
| `get_general_ledger_entries` | 6–8 | Read the report in Prosaic and save the relevant rows privately. |
| `compare_trial_balance` | 4, 8 | Fetch a Prosaic trial balance and use the local comparison script. |
| `get_trial_balance` | 4, 8 | Export Prosaic trial balance data for the exact date and compare by account with code. |
| `get_ledger` | 8 | Filter the ledger in Prosaic by journal and account. |
| `get_balance_sheet` | 8 | Read the balance sheet in Prosaic at the asset cutoff. |
| `get_depreciation_schedule` | 5, 8 | Read the opening schedule in Prosaic and compare converted assets. |
| `upload_file` | 8 | Have the accountant attach the exports in Files. |

## Other Prosaic skills

This conversion skill handles opening balances and comparatives itself, so it doesn't need `prosaic-tb-import` or `prosaic-opening-balance-import`.

## Connecting Prosaic

Use the connector to prepare the chart, set up the entity, and post balances, assets, invoices, bills and reversals. Every write needs the accountant’s approval.

The server address is `https://mcp.prosaic.works/mcp`. They sign in with their own Prosaic login in the browser, and should never give you a password or token in chat. Admin access gives the fullest access.

**Claude** (use claude.ai in a browser, signed in to Prosaic in that same browser):

1. Open **Customise → Connectors → Add Custom Connector**.
2. Enter the name `Prosaic` and the server address.
3. Sign in to Prosaic when the browser opens.
4. Turn the connector on for this chat if needed.

**ChatGPT** (Plus or Pro; on a team plan, a workspace owner or admin may need to set it up):

1. Open **Plugins** and select **+**.
2. Enter the name `Prosaic`, select **Server URL**, enter the address, and select **OAuth**.
3. Confirm you trust the connection, select **Create**, then sign in to Prosaic.
4. Start a new chat with Prosaic enabled.

Menu names can change, so if theirs look different, use [Connecting Prosaic to AI Assistants](https://help.prosaic.works/article/81-connecting-prosaic-to-ai-assistants).

**If a connection fails:** ask them to reconnect or sign in again from the same screen, make sure the connector is on for this chat, and check `https://mcp.prosaic.works/health`. If that doesn't fix it, point them to the [step-by-step guide](https://help.prosaic.works/article/126-converting-a-client-from-xero-to-prosaic) and mention that they can come back once connected.

## Known tool limits

- If `compare_trial_balance` returns `TRIAL_BALANCE_NOT_READY`, follow the pending-report steps in [Tie-out](posting.md#tie-out).
- Reading spreadsheet cells returns every dropdown with all its options. Read a sheet once, and take only the columns needed (see [placement review](placement-review.md#run-the-review)).
- For compact category results, use [Look up report categories](posting.md#look-up-report-categories).
- `create_client` returns an existing client with the same email without saying so. Check the returned name ([Entity](posting.md#entity)).

# Review chart placements in a spreadsheet

Use this when `propose_chart_template` leaves accounts with no report placement (for example Xero codes like `EXP` or `LIA` that are too general), or when the accountant wants to review placements. Use a spreadsheet only. Do not use an HTML page, a long chat table or a question-tool call per account.

## Build the sheet

Create a Sheets artifact (or the host's spreadsheet tool) with two tabs.

**Tab 1: Account placements.** One row per account. Freeze row 1 and column B.

| Column | Content |
| --- | --- |
| A Code | Account code as text (leading apostrophe, so `001` keeps its zeros) |
| B Account | Account name |
| C Reporting placement | A dropdown on each row. First option is the suggested placement (mark it as suggested), then the next best alternative, then the other options grouped by report group, then "Other (see notes)" |
| D Balance | Trial Balance amount, debit positive, credit negative |
| E Notes | Short reasoning for the suggestion. The accountant writes here too |

Use short labels like "Opex › Software, IT" (group › category). A dropdown holds at most 100 options and cannot be searched, so build each row's list from the categories that suit that account type, not the whole set.

**Tab 2: All categories.** Report group, Category and key for every allowed pair, including "(group only)" entries. The accountant looks here for a category that is not in a row's dropdown, and types it into column C or the notes.

Fill the suggestions from `propose_chart_template`. Use [Look up report categories](posting.md#look-up-report-categories) for targeted checks and to build the All categories tab.

## Run the review

1. Post a one-line summary in chat (how many rows, how many have no placement) and the sheet link. Ask the accountant to fill it in and say when done.
2. When the accountant says done, read the sheet **once**. Take cell values only. Reading cells returns every dropdown with its options, which is huge, so read only the columns A, C and E, or save the result to a file and extract the values with code.
3. Map each label back to a `groupKey` and `categoryKey`. If a cell holds text that is not an allowed label (a typed value, "Other (see notes)"), ask one short question for that row only, with the likely options as choices.
4. Build the `create_chart_template` payload with code from the proposal plus the approved placements. Show the final count of changed placements in chat, then ask "Approve the above plan?".

An asset-types tab is not needed. Asset types follow the asset class rule in [Fixed assets](posting.md#fixed-assets).

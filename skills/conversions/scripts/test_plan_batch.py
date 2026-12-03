import json
import tempfile
import unittest
from pathlib import Path

from plan_batch import assess, build_plan, review_html
from read_xero_exports import REQUIRED_TEMPLATE_ROLES


def saved_account(code, name, group, role=None):
    return {
        "code": code, "name": name, "mappedCode": None, "systemRole": role,
        "taxCodeValue": "NZ_GST_0_NONE", "reportGroupKey": group, "reportCategoryKey": None,
    }


def source_account(code, name, kind="Expense"):
    return {"code": code, "name": name, "type": kind, "taxName": "No GST"}


def proposal_for(chart_rows, group="exp"):
    return {"data": {"country": "NZ", "accounts": [
        {"row": index, "sourceCode": row["code"], "name": row["name"], "groupKey": group,
         "categoryKey": None, "taxCode": "NZ_GST_0_NONE", "source": "endpoint"}
        for index, row in enumerate(chart_rows, 1)
    ]}}


class PlanBatchTest(unittest.TestCase):
    def test_same_code_with_different_meaning_is_not_linked(self):
        row = source_account("477", "Salaries")
        saved = [saved_account("477", "Depreciation", "exp")]
        result = assess(
            {"hasReportCodeColumn": True, "accounts": [row]}, proposal_for([row]),
            saved, [{**row, "key": "477"}],
        )
        self.assertEqual(result["matched"], 0)
        self.assertEqual(result["liveExceptions"], ["477 Salaries"])

    def test_owner_balance_on_wrong_side_holds_candidate(self):
        row = source_account("510", "Owner balance", "Equity")
        saved = [saved_account("510", "Owner balance", "lia.current")]
        result = assess(
            {"hasReportCodeColumn": True, "accounts": [row]}, proposal_for([row], "equ"),
            saved, [{**row, "key": "510"}],
        )
        self.assertEqual(result["typeConflicts"], ["510"])
        self.assertEqual(result["liveExceptions"], ["510 Owner balance"])

    def test_reviewed_pair_can_link_different_names(self):
        row = source_account("477", "Salaries")
        saved = [saved_account("6500", "Staff wages", "exp")]
        result = assess(
            {"hasReportCodeColumn": True, "accounts": [row]}, proposal_for([row]),
            saved, [{**row, "key": "477"}], {"map": {"477": "6500"}},
        )
        self.assertEqual(result["matched"], 1)
        self.assertEqual(result["liveExceptions"], [])

    def test_stale_code_map_source_is_a_live_exception(self):
        row = source_account("477", "Salaries")
        stale = source_account("999", "Removed account")
        saved = [saved_account("6500", "Staff wages", "exp"), saved_account("6510", "Other", "exp")]
        result = assess(
            {"hasReportCodeColumn": True, "accounts": [row]}, proposal_for([row]),
            saved, [{**stale, "key": "999"}, {**row, "key": "477"}],
            {"map": {"999": "6500", "477": "6510"}},
        )
        self.assertEqual(result["matched"], 1)
        self.assertEqual(result["liveExceptions"], ["999 Removed account"])

    def test_batch_ranks_candidates_and_keeps_incomplete_rows_in_review(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)

            def save(filename, value):
                (folder / filename).write_text(json.dumps(value), encoding="utf-8")
                return filename

            def template(template_id, name, target):
                accounts = [target] + [
                    saved_account(role, role, "lia.current", role) for role in sorted(REQUIRED_TEMPLATE_ROLES)
                ]
                return {"id": template_id, "name": name, "pages": [save(template_id + ".json", {
                    "templateUpdatedAt": "revision-one",
                    "pagination": {"currentPage": 1, "pageSize": 50, "totalPages": 1, "totalCount": len(accounts)},
                    "data": accounts,
                })]}

            row = source_account("477", "Salaries")
            trial = {
                "asAt": "2026-03-31", "suggestedConversionDate": "2026-04-01", "isBalanced": True,
                "rows": [{**row, "key": "477", "isBank": False, "debit": "150", "credit": "0"}],
            }
            manifest = {
                "workspace": {"id": "workspace-id", "name": "Example Practice", "country": "NZ"},
                "templates": [
                    template("a", "Company", saved_account("6500", "Salaries", "exp")),
                    template("b", "Other", saved_account("477", "Depreciation", "exp")),
                ],
                "entities": [
                    {"key": "E01", "name": "<Example Company>",
                     "chart": save("chart.json", {"hasReportCodeColumn": True, "accounts": [row]}),
                     "proposal": save("proposal.json", proposal_for([row])),
                     "trial": save("trial.json", trial)},
                    {"key": "E02", "name": "Example Trust"},
                ],
            }
            first = build_plan(manifest, folder)
            candidate, incomplete = first["entities"]
            self.assertEqual(candidate["suggestedTemplateId"], "a")
            self.assertEqual(candidate["candidates"][1]["liveExceptions"], ["477 Salaries"])
            self.assertIn("Trial balance missing", incomplete["issues"])
            self.assertIn("&lt;Example Company&gt;", review_html(first))
            self.assertEqual(first["planId"], build_plan(manifest, folder)["planId"])

            manifest["templates"].append(template("c", "Another Company", saved_account("51", "Salaries", "exp")))
            tied = build_plan(manifest, folder)["entities"][0]
            self.assertIsNone(tied["suggestedTemplateId"])
            self.assertIn("Two or more saved templates fit equally well", tied["issues"])

            manifest["entities"][0]["candidateTemplateIds"] = ["a", "b"]
            restricted = build_plan(manifest, folder)
            self.assertEqual(restricted["entities"][0]["suggestedTemplateId"], "a")
            trial["rows"][0]["debit"] = "250"
            save("trial.json", trial)
            self.assertNotEqual(restricted["planId"], build_plan(manifest, folder)["planId"])


if __name__ == "__main__":
    unittest.main()

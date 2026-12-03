"""Regression tests for the proposal, review and save workflow."""
import json
import unittest

from build_rows import build_review, merge_review, proposal_requests, review_state, state_digest
from compare_saved import compare, saved_accounts
from rows_to_payloads import build_payloads, create_request


class ReviewWorkflowTest(unittest.TestCase):
    def test_proposal_identity_and_reviewed_override(self):
        analysis = {"templates": [{"name": "Company", "accounts": [
            {"code": "762a", "name": "Accumulated depreciation", "type": "Fixed Asset",
             "taxName": "No GST", "reportCode": "ASS.FIX"},
        ]}]}
        requests = proposal_requests(analysis, "NZ")
        self.assertEqual(requests["t1"]["accounts"][0]["code"], "762a")
        proposal = {"t1": {"data": {"country": "NZ", "accounts": [
            {"row": 1, "sourceCode": "762a", "code": "10000", "name": "Accumulated depreciation",
             "taxCode": "NZ_GST_0_NONE", "groupKey": "ass.fixed", "categoryKey": None},
        ], "exceptions": {"accounts": [{"row": 1, "reasons": ["REPLACEMENT_CODE"]}]}}}}
        decisions = {"placement": {"Company": {"762a": {"categoryKey": "ass.office.accumdep"}}}}
        tabs, rows = build_review(analysis, decisions, proposal, "NZ")
        self.assertEqual(tabs[0]["n"], "Company")
        self.assertEqual(rows[0][2:9], ["10000", "Accumulated depreciation", "NZ_GST_0_NONE",
                                         "ass.fixed", "ass.office.accumdep", "762a", ""])
        proposal["t1"]["data"]["accounts"][0]["sourceCode"] = "wrong"
        with self.assertRaisesRegex(ValueError, "does not match"):
            build_review(analysis, decisions, proposal, "NZ")

    def test_artifact_approval_tracks_the_exact_edits(self):
        initial = [["t1", "r1", "762", "Original", "NZ_GST_0_NONE", "ass.fixed", None, "762", ""]]
        edits = [{"t": "t1", "r": "r1", "name": "Reviewed Café"}]
        tabs = [{"s": "t1"}]
        approval = {"approved": True, "reviewState": review_state(edits),
                    "rowsState": state_digest(initial), "tabsState": state_digest(tabs)}
        self.assertEqual(merge_review(initial, tabs, edits, approval)[0][3], "Reviewed Café")
        edits[0]["name"] = "After approval"
        with self.assertRaisesRegex(ValueError, "approval"):
            merge_review(initial, tabs, edits, approval)

    def test_request_and_readback(self):
        rows = [["t1", "r1", "10000", "Café", "NZ_GST_0_NONE", "ass.fixed", None, "762a", "", None, "note"]]
        accounts = build_payloads(rows, "NZ")[0]["t1"][0]
        envelope, size = create_request("Firm – Company", "workspace", accounts)
        self.assertEqual(size, len(envelope.encode("utf-8")))
        self.assertEqual(json.loads(envelope)["params"]["arguments"]["accounts"], accounts)
        receipt = {"structuredContent": {"editable": {"accounts": [{**accounts[0], "id": "a"}]}}}
        self.assertEqual(compare(accounts, saved_accounts([receipt]))["mismatches"], 0)
        receipt["structuredContent"]["editable"]["accounts"][0]["name"] = "Other"
        self.assertEqual(compare(accounts, saved_accounts([receipt]))["mismatches"], 1)

    def test_paged_fallback_uses_machine_code_and_requires_all_rows(self):
        saved = {"editable": None, "pagination": {"currentPage": 1, "totalCount": 2}, "data": [
            {"code": "10", "name": "One", "taxCode": "No GST", "taxCodeValue": "NZ_GST_0_NONE",
             "reportGroupKey": "ass.fixed", "reportCategoryKey": None},
        ]}
        with self.assertRaisesRegex(ValueError, "expected 2"):
            saved_accounts([saved])
        page2 = {**saved, "pagination": {"currentPage": 2, "totalCount": 2},
                 "data": [{**saved["data"][0], "code": "11"}]}
        self.assertEqual(saved_accounts([saved, page2])[0]["taxCode"], "NZ_GST_0_NONE")


if __name__ == "__main__":
    unittest.main()

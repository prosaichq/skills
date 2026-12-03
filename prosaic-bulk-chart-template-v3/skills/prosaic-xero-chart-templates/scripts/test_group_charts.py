"""Synthetic CLI regressions for chart grouping and code map handover."""
import csv
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("group_charts.py")
DEFAULT_ROWS = {
    "260": "Other Revenue", "270": "Interest Income", "310": "Cost of Goods Sold", "400": "Advertising",
    "404": "Bank Fees", "408": "Cleaning", "412": "Consulting and Accounting", "416": "Depreciation",
    "420": "Entertainment", "425": "Freight and Courier", "429": "General Expenses", "433": "Insurance",
    "437": "Interest Expense", "441": "Legal Expenses", "445": "Light Power Heating",
    "449": "Motor Vehicle Expenses", "477": "Salaries",
}
FIRM_ROWS = {"477": "Depreciation", "474": "Payroll", "840": "Term Loan 1", "382": "Other Costs"}


class GroupChartsTest(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.TemporaryDirectory()
        self.addCleanup(self.work.cleanup)
        self.folder = Path(self.work.name)
        self.charts = self.folder / "charts"
        for entity in ("North Company", "South Company", "Cafe\u0301 Company "):
            self.write_chart(entity, FIRM_ROWS)
        self.write_chart("Default Company", DEFAULT_ROWS)
        self.sequence = 0

    def write_chart(self, entity, rows):
        chart = self.charts / entity / "accounts.csv"
        chart.parent.mkdir(parents=True, exist_ok=True)
        with chart.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(("Code", "Name", "Type", "Tax Code", "Report Code"))
            writer.writerows((code, name, "Expense", "No GST", "EXP.OTH") for code, name in rows.items())

    def run_charts(self, decisions=None, clients=None):
        self.sequence += 1
        output = self.folder / f"analysis-{self.sequence}.json"
        maps = self.folder / f"maps-{self.sequence}"
        args = [sys.executable, "-I", str(SCRIPT), str(self.charts), "--out", str(output), "--maps-dir", str(maps)]
        if decisions is not None:
            path = self.folder / "decisions.json"
            path.write_text(json.dumps(decisions), encoding="utf-8")
            args.extend(("--decisions", str(path)))
        if clients is not None:
            path = self.folder / "clients.csv"
            path.write_text(clients, encoding="utf-8")
            args.extend(("--clients", str(path)))
        result = subprocess.run(args, capture_output=True, text=True, check=False)
        return result, output, maps

    def assert_run(self, decisions=None, clients=None):
        result, output, maps = self.run_charts(decisions, clients)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(output.read_text(encoding="utf-8")), maps

    def test_ignores_archive_metadata_and_normalises_name_keys(self):
        for directory, filename in (("__MACOSX", "._accounts.csv"),
                                    ("Cafe\u0301 Company ", ".hidden.csv"),
                                    (".archive", "accounts.csv")):
            path = self.charts / directory / filename
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("not an export", encoding="utf-8")
        decisions = {"match": {" Cafe\u0301 Company ": {"477": "474"}}}
        analysis, maps = self.assert_run(decisions, "entity,legal_form\nCafé Company,company\n")
        self.assertEqual(analysis["summary"]["entities"], 4)
        self.assertEqual(analysis["summary"]["clientList"]["matched"], 1)
        code_map = json.loads((maps / "Café_Company.json").read_text(encoding="utf-8"))
        self.assertEqual(code_map["map"]["477"], "474")

    def test_rejects_colliding_decision_keys(self):
        decisions = {"assign": {"Café Company": "Standard", " Cafe\u0301 Company ": "Standard"}}
        result, output, _ = self.run_charts(decisions)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("normalise", result.stderr)
        self.assertFalse(output.exists())

    def test_reviewed_pairs_claim_targets_before_automatic_links(self):
        decisions = {"match": {"North Company": {"840": "477"}}}
        _, maps = self.assert_run(decisions)
        match = json.loads((maps / "North_Company.json").read_text(encoding="utf-8"))["map"]
        self.assertEqual(match["840"], "477")
        self.assertNotIn("477", match)

    def test_reviewed_default_map_requires_expected_source_name(self):
        self.write_chart("Renamed Default Company", {**DEFAULT_ROWS, "477": "Postage"})
        self.write_chart("Second Default Company", DEFAULT_ROWS)
        decisions = {"xeroDefaultMap": {"Standard": {"477": {"sourceName": "Salaries", "targetCode": "474"}}}}
        analysis, maps = self.assert_run(decisions)
        for entity in ("Default_Company", "Second_Default_Company"):
            handover = json.loads((maps / f"{entity}.json").read_text(encoding="utf-8"))
            self.assertEqual(handover["tier"], "xero-default")
            self.assertEqual(handover["map"]["477"], "474")
            self.assertIn({"code": "474", "xeroCode": "477", "fitsMappedCode": True}, handover["mappedCodes"])
        handover = json.loads((maps / "Renamed_Default_Company.json").read_text(encoding="utf-8"))
        self.assertNotIn("477", handover["map"])
        report = next(row for row in analysis["entityReport"] if row["entity"] == "Renamed Default Company")
        self.assertEqual(report["xeroDefaultMapReview"][0]["sourceCode"], "477")

    def test_default_map_rejects_missing_or_duplicate_targets(self):
        for pairs, message in [
            ({"477": {"sourceName": "Salaries", "targetCode": "999"}}, "missing target code"),
            ({"477": {"sourceName": "Salaries", "targetCode": "474"},
              "404": {"sourceName": "Bank Fees", "targetCode": "474"}}, "both claim"),
        ]:
            with self.subTest(pairs=pairs):
                result, output, _ = self.run_charts({"xeroDefaultMap": {"Standard": pairs}})
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)
                self.assertFalse(output.exists())

    def test_replays_reviewed_source_changes_and_saved_template_name(self):
        decisions = {
            "rename": {"Standard": {"840": "Current Portion on Term Loan 1"}},
            "override": {"Standard": {"382": {"reportCode": "EXP"}}},
            "savedTemplateNames": {"Standard": "Example Firm – Standard"},
            "templateIds": {"Standard": "saved-chart"},
        }
        analysis, maps = self.assert_run(decisions)
        replay, _ = self.assert_run(decisions)
        self.assertEqual(analysis, replay)
        by_code = {row["code"]: row for row in analysis["templates"][0]["accounts"]}
        self.assertEqual(by_code["840"]["name"], "Current Portion on Term Loan 1")
        self.assertEqual(by_code["382"]["reportCode"], "EXP")
        handover = json.loads((maps / "North_Company.json").read_text(encoding="utf-8"))
        self.assertEqual(handover["template"], {"name": "Example Firm – Standard", "id": "saved-chart"})

    def test_rejects_stale_source_edits(self):
        for decisions, message in [
            ({"rename": {"Standard": {"999": "Missing"}}}, "missing source code"),
            ({"override": {"Unknown": {"382": {"reportCode": "EXP"}}}}, "unknown template"),
        ]:
            with self.subTest(decisions=decisions):
                result, output, _ = self.run_charts(decisions)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)
                self.assertFalse(output.exists())

    def test_handover_uses_only_verified_rows_with_final_codes_and_names(self):
        verified = [
            {"sourceCode": "474", "code": "474.1", "name": "Approved Payroll", "type": "Expense",
             "taxName": "No GST", "reportCode": "EXP", "description": ""},
            {"sourceCode": None, "code": "800", "name": "New grid row", "type": "Expense",
             "taxName": "", "reportCode": "", "description": ""},
        ]
        analysis, maps = self.assert_run({"approvedAccounts": {"Standard": verified}})
        handover = json.loads((maps / "North_Company.json").read_text(encoding="utf-8"))
        self.assertEqual(handover["map"], {"474": "474.1"})
        self.assertEqual(handover["names"], [{"code": "474.1", "templateName": "Approved Payroll", "xeroName": "Payroll"}])
        self.assertEqual(handover["unused"], ["800"])
        self.assertEqual(analysis["templates"][0]["accountCount"], 2)

    def test_handover_rejects_verified_row_collisions(self):
        existing = {"sourceCode": "474", "code": "474.1", "name": "Payroll", "type": "Expense",
                    "taxName": "No GST", "reportCode": "EXP", "description": ""}
        for extra, message in [
            ({"sourceCode": None, "code": "474.1"}, "duplicate saved code"),
            ({"sourceCode": None, "code": "474"}, "duplicate source code"),
            ({"sourceCode": "999", "code": "999"}, "missing source code"),
        ]:
            with self.subTest(extra=extra):
                result, output, _ = self.run_charts({"approvedAccounts": {"Standard": [existing, {**existing, **extra}]}})
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)
                self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()

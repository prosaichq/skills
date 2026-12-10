import json
import tempfile
import unittest
from datetime import date
from decimal import Decimal
from pathlib import Path

from read_xero_exports import chart_accounts, code_map_check, gl_check, match_accounts, prepare_mapping


def tb_row(code, name, kind="Expense", key=None):
    return {"key": key or code, "code": code, "name": name, "type": kind, "debit": "10.00", "credit": "0.00"}


def saved(code, name, group="exp", mapped=None, role=None):
    return {"code": code, "name": name, "mappedCode": mapped, "systemRole": role,
            "reportGroupKey": group, "reportCategoryKey": None}


def gl_line(row, code, name, kind="Expense", debit="0.00", credit="0.00"):
    return {"row": row, "date": None, "code": code, "name": name, "type": kind, "journal": "J1",
            "debit": Decimal(debit), "credit": Decimal(credit), "gst": Decimal("0.00")}


class MatchAccountsTest(unittest.TestCase):
    def test_matches_by_code_then_mapped_code_and_skips_banks(self):
        trial = {"rows": [
            tb_row("400", "Advertising"),
            tb_row("SALES", "Sales", "Revenue"),
            tb_row("", "Cheque Account", "Bank", key="@row-5"),
        ]}
        chart = [saved("400", "Advertising"), saved("200", "Sales", "rev", mapped="SALES")]
        result = match_accounts([trial], None, chart)
        self.assertEqual(result["mappingSeed"], {"400": "400", "SALES": "200"})
        self.assertEqual([m["basis"] for m in result["matches"]], ["code", "mappedCode"])
        self.assertEqual(result["coverage"]["bankRowsSkipped"], 1)
        self.assertEqual(result["unmatched"], [])

    def test_name_match_is_only_a_suggestion(self):
        trial = {"rows": [tb_row("477", "Wages and Salaries")]}
        chart = [saved("6500", "Wages and Salaries")]
        result = match_accounts([trial], None, chart)
        self.assertEqual(result["mappingSeed"], {})
        self.assertEqual(result["suggested"][0]["templateCode"], "6500")

    def test_template_accounts_without_balances_are_ignored(self):
        trial = {"rows": [tb_row("400", "Advertising")]}
        chart = [saved("400", "Advertising"), saved("401", "Audit Fees"), saved("402", "Bank Fees")]
        result = match_accounts([trial], None, chart)
        self.assertEqual(result["coverage"], {"accountsWithBalances": 1, "matched": 1, "bankRowsSkipped": 0})
        self.assertNotIn("extra", result)

    def test_ledger_only_accounts_are_included(self):
        trial = {"rows": [tb_row("400", "Advertising")]}
        ledger = [gl_line(2, "400", "Advertising", debit="5.00"), gl_line(3, "455", "Freight", debit="5.00")]
        result = match_accounts([trial], ledger, [saved("400", "Advertising")])
        self.assertEqual(result["unmatched"], [
            {"code": "455", "name": "Freight", "type": "Expense", "inLedgerOnly": True}])

    def test_owner_accounts_on_the_wrong_side_stop(self):
        trial = {"rows": [tb_row(code, f"Drawings {code}", "Equity") for code in ("510", "511", "512")]}
        chart = [saved(code, f"Shareholder loan {code}", "lia.noncurrent") for code in ("510", "511", "512")]
        result = match_accounts([trial], None, chart)
        self.assertTrue(result["wrongTemplate"]["stop"])

    def test_two_sources_claiming_one_account_are_ambiguous(self):
        trial = {"rows": [tb_row("400", "Advertising"), tb_row("ADV", "Advertising (old)")]}
        chart = [saved("400", "Advertising", mapped="ADV")]
        result = match_accounts([trial], None, chart)
        self.assertEqual(len(result["ambiguous"]), 2)
        self.assertEqual(result["mappingSeed"], {})

    def test_blank_code_banks_across_trials_keep_distinct_names(self):
        earlier = {"asAt": "2024-03-31", "rows": [tb_row("", "Cheque Account", "Bank", key="@row-5")]}
        later = {"asAt": "2025-03-31", "rows": [
            tb_row("", "Cheque Account", "Bank", key="@row-5"),
            tb_row("", "Savings Account", "Bank", key="@row-6"),
        ]}
        result = match_accounts([earlier, later], None, [saved("400", "Advertising")])
        banks = {row["name"]: row["key"] for row in result["bankRows"]}
        self.assertEqual(banks, {"Cheque Account": "@row-5", "Savings Account": "@row-6"})
        self.assertEqual(result["coverage"]["bankRowsSkipped"], 2)

    def test_row_keys_from_different_trials_do_not_overwrite_mapping_seed(self):
        earlier = {"asAt": "2024-03-31", "rows": [
            tb_row("400", "Advertising A", key="@row-10"),
            tb_row("400", "Advertising B", key="@row-11"),
        ]}
        later = {"asAt": "2025-03-31", "rows": [
            tb_row("500", "Freight A", key="@row-10"),
            tb_row("500", "Freight B", key="@row-11"),
        ]}
        chart = [saved("400", "Advertising"), saved("500", "Freight")]
        result = match_accounts([earlier, later], None, chart)
        self.assertEqual(result["mappingSeed"], {
            "2024-03-31:@row-10": "400", "2024-03-31:@row-11": "400",
            "2025-03-31:@row-10": "500", "2025-03-31:@row-11": "500",
        })
        earlier_lines, _, _ = prepare_mapping(earlier, result["mappingSeed"])
        later_lines, _, _ = prepare_mapping(later, result["mappingSeed"])
        self.assertEqual([target for _, target, _, _ in earlier_lines], ["400", "400"])
        self.assertEqual([target for _, target, _, _ in later_lines], ["500", "500"])

    def test_earlier_comparative_period_resolves_export_qualified_row_keys(self):
        # Comparison-column periods reuse the export's @row keys, but match-accounts qualifies those
        # keys with the export asAt when another Trial Balance is also matched.
        export_as_at = "2025-03-31"
        earlier_period = {"asAt": "2024-03-31", "rows": [
            tb_row("", "Cheque Account", "Bank", key="@row-5"),
            tb_row("400", "Advertising A", key="@row-10"),
            tb_row("400", "Advertising B", key="@row-11"),
        ]}
        mapping = {
            f"{export_as_at}:@row-5": "090",
            f"{export_as_at}:@row-10": "400",
            f"{export_as_at}:@row-11": "400",
            "2025-09-30:@row-5": "090",
        }
        lines, _, _ = prepare_mapping(earlier_period, mapping)
        self.assertEqual([target for _, target, _, _ in lines], ["090", "400", "400"])

    def test_earlier_period_prefers_year_end_when_cutoff_reuses_row_for_another_account(self):
        # A mid-year cutoff can legitimately map the same @row number to a different blank-code bank.
        # Earlier comparison periods still belong to the year-end export's row layout.
        earlier_period = {"asAt": "2024-03-31", "rows": [
            tb_row("", "Cheque Account", "Bank", key="@row-5"),
        ]}
        cutoff = {"asAt": "2025-09-30", "rows": [
            tb_row("", "Savings Account", "Bank", key="@row-5"),
        ]}
        mapping = {
            "2025-03-31:@row-5": "090",
            "2025-09-30:@row-5": "091",
        }
        earlier_lines, _, _ = prepare_mapping(earlier_period, mapping)
        cutoff_lines, _, _ = prepare_mapping(cutoff, mapping)
        self.assertEqual([target for _, target, _, _ in earlier_lines], ["090"])
        self.assertEqual([target for _, target, _, _ in cutoff_lines], ["091"])

    def test_earlier_period_ignores_older_trial_when_row_targets_disagree(self):
        # An older Trial Balance in the plan (for example at B) can reuse @row-N for another account.
        # Comparative periods still belong to the later year-end export, so pick that target — not the
        # earliest dated mapping overall.
        middle_period = {"asAt": "2025-03-31", "rows": [
            tb_row("", "Cheque Account", "Bank", key="@row-5"),
        ]}
        mapping = {
            "2024-03-31:@row-5": "080",
            "2026-03-31:@row-5": "090",
            "2026-09-30:@row-5": "091",
        }
        lines, _, _ = prepare_mapping(middle_period, mapping)
        self.assertEqual([target for _, target, _, _ in lines], ["090"])


class ChartAccountsTest(unittest.TestCase):
    def test_rejects_partial_page_set(self):
        page = {
            "pagination": {"currentPage": 1, "pageSize": 1, "totalPages": 2, "totalCount": 2},
            "data": [{"id": "a", "code": "400", "name": "Advertising"}],
        }
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "page-1.json"
            path.write_text(json.dumps(page), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "all chart account pages"):
                chart_accounts([path])

    def test_accepts_complete_pages(self):
        pages = [
            {
                "pagination": {"currentPage": 1, "pageSize": 1, "totalPages": 2, "totalCount": 2},
                "data": [{"id": "a", "code": "400", "name": "Advertising"}],
            },
            {
                "pagination": {"currentPage": 2, "pageSize": 1, "totalPages": 2, "totalCount": 2},
                "data": [{"id": "b", "code": "500", "name": "Freight"}],
            },
        ]
        with tempfile.TemporaryDirectory() as folder:
            paths = []
            for index, page in enumerate(pages, 1):
                path = Path(folder) / f"page-{index}.json"
                path.write_text(json.dumps(page), encoding="utf-8")
                paths.append(path)
            accounts = chart_accounts(paths)
        self.assertEqual([row["code"] for row in accounts], ["400", "500"])


class CodeMapCheckTest(unittest.TestCase):
    def test_check_rows_are_not_unresolved(self):
        code_map = {
            "version": 1, "entity": "Demo", "template": {"id": "t1", "name": "Firm"},
            "map": {"400": "400"}, "check": [{"code": "477", "name": "Salaries", "basis": "name"}],
            "custom": [], "unused": [], "names": [], "mappedCodes": [],
        }
        trial = {"rows": [
            tb_row("400", "Advertising"),
            tb_row("477", "Salaries"),
            tb_row("999", "New Account"),
        ]}
        result = code_map_check(code_map, "Demo", None, [saved("400", "Advertising")], trial)
        self.assertEqual(result["mappingSeed"], {"400": "400"})
        self.assertEqual(result["checkRows"], [{"key": "477", "code": "477", "name": "Salaries"}])
        self.assertEqual(result["unresolvedRows"], [{"key": "999", "code": "999", "name": "New Account"}])


class TrackingTransfersTest(unittest.TestCase):
    def test_counts_tracking_transfer_lines(self):
        lines = [gl_line(2, "", "Tracking Transfers", "Current Liability", debit="1.00"),
                 gl_line(3, "400", "Advertising", credit="1.00")]
        for line in lines:
            line["date"] = date(2026, 1, 1)
        result = gl_check(lines, None, None, None, None, None, 4)
        self.assertEqual(result["trackingTransferLines"], 1)


if __name__ == "__main__":
    unittest.main()

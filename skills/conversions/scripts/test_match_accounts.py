import unittest
from datetime import date
from decimal import Decimal

from read_xero_exports import gl_check, match_accounts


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

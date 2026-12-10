import unittest
from argparse import Namespace
from datetime import date
from decimal import Decimal

from read_xero_exports import build_comparatives, comparative_columns


def row(key, name, kind, net):
    net = Decimal(net)
    return {"key": key, "code": key, "name": name, "type": kind,
            "debit": format(max(net, Decimal("0")), ".2f"), "credit": format(max(-net, Decimal("0")), ".2f")}


def period(as_at, sales, wages, bank, capital, retained):
    return {"asAt": as_at, "rows": [
        row("200", "Sales", "Revenue", sales),
        row("477", "Wages", "Expense", wages),
        row("@row-6", "Cheque Account", "Bank", bank),
        row("970", "Owner Capital", "Equity", capital),
        row("960", "Retained Earnings", "Equity", retained),
    ]}


# Three year ends for a 31 March client. Each year's profit lands in retained earnings at the next year end,
# as Xero reports it: 2024 profit 600, 2025 profit 700.
PERIODS = [
    period("2024-03-31", "-1000.00", "400.00", "1100.00", "-500.00", "0.00"),
    period("2025-03-31", "-1200.00", "500.00", "1800.00", "-500.00", "-600.00"),
    period("2026-03-31", "-1500.00", "600.00", "2700.00", "-500.00", "-1300.00"),
]
MAPPING = {"200": "200", "477": "477", "@row-6": "090", "970": "970", "960": "960"}


def args(**overrides):
    values = {"entity_id": "ent-1", "tax_rate_id": "nogst", "dimension_option_id": None, "fy_start_month": 4,
              "retained_earnings": None, "cutoff_trial": None}
    values.update(overrides)
    return Namespace(**values)


def lines_by_code(journal):
    return {line["entityAccountCode"]: line["debit"] - line["credit"] for line in journal["lines"]}


class ComparativeColumnsTest(unittest.TestCase):
    def test_finds_dated_comparison_columns_after_the_main_columns(self):
        headers = ["Account Code", "Account", "Account Type", "Debit - Year to date", "Credit - Year to date",
                   "31 Mar 2025", "31 Mar 2024", ""]
        self.assertEqual(comparative_columns(headers, {0, 1, 2, 3, 4}),
                         [(5, date(2025, 3, 31)), (6, date(2024, 3, 31))])

    def test_ignores_undated_columns(self):
        headers = ["Account Code", "Account", "Account Type", "Debit", "Credit", "Notes"]
        self.assertEqual(comparative_columns(headers, {0, 1, 2, 3, 4}), [])


class BuildComparativesTest(unittest.TestCase):
    def test_posts_the_earliest_balance_then_a_movement_for_each_later_year(self):
        result = build_comparatives({"periods": PERIODS}, MAPPING, args())
        journals = result["createJournals"]["journals"]
        self.assertEqual([j["date"] for j in journals], ["2024-03-31", "2025-03-31", "2026-03-31"])
        self.assertEqual(lines_by_code(journals[0]), {
            "200": Decimal("-1000.00"), "477": Decimal("400.00"), "090": Decimal("1100.00"),
            "970": Decimal("-500.00")})
        # Profit and loss carries the full year; the bank carries the change. Retained earnings moved by exactly
        # last year's profit, which Prosaic rolls over itself, so it gets no line.
        self.assertEqual(lines_by_code(journals[1]), {
            "200": Decimal("-1200.00"), "477": Decimal("500.00"), "090": Decimal("700.00")})
        self.assertEqual(lines_by_code(journals[2]), {
            "200": Decimal("-1500.00"), "477": Decimal("600.00"), "090": Decimal("900.00")})
        self.assertEqual(result["retainedEarnings"], "960")
        self.assertTrue(result["createJournals"]["autoPost"])

    def test_retained_earnings_keeps_entries_other_than_the_profit_rollover(self):
        later = period("2025-03-31", "-1200.00", "500.00", "1850.00", "-500.00", "-650.00")
        result = build_comparatives({"periods": [PERIODS[0], later]}, MAPPING, args())
        self.assertEqual(lines_by_code(result["createJournals"]["journals"][1])["960"], Decimal("-50.00"))

    def test_rejects_a_comparative_that_is_not_a_year_end(self):
        mid_year = [dict(p, asAt=p["asAt"].replace("03-31", "09-30")) for p in PERIODS]
        with self.assertRaisesRegex(ValueError, "not a financial year end"):
            build_comparatives({"periods": mid_year}, MAPPING, args())

    def test_rejects_a_gap_between_year_ends(self):
        with self.assertRaisesRegex(ValueError, "one financial year apart"):
            build_comparatives({"periods": [PERIODS[0], PERIODS[2]]}, MAPPING, args())

    def test_posts_a_mid_year_cutoff_as_the_final_movement(self):
        cutoff = period("2026-09-30", "-800.00", "300.00", "2300.00", "-500.00", "-1300.00")
        result = build_comparatives(
            {"asAt": "2026-03-31", "periods": PERIODS}, MAPPING, args(cutoff_trial=cutoff))
        journals = result["createJournals"]["journals"]
        self.assertEqual([j["date"] for j in journals],
                         ["2024-03-31", "2025-03-31", "2026-03-31", "2026-09-30"])
        # Year-to-date profit and loss in full; bank carries the change since the last year end.
        # Retained earnings undoes Prosaic's rollover of last year-end profit so the cutoff ties to Xero.
        self.assertEqual(lines_by_code(journals[3]), {
            "200": Decimal("-800.00"), "477": Decimal("300.00"), "090": Decimal("-400.00"),
            "960": Decimal("900.00")})
        self.assertEqual([c["asAt"] for c in result["comparisons"]],
                         ["2024-03-31", "2025-03-31", "2026-03-31", "2026-09-30"])

    def test_rejects_a_cutoff_outside_the_following_financial_year(self):
        cutoff = period("2027-09-30", "-800.00", "300.00", "2300.00", "-500.00", "-1300.00")
        with self.assertRaisesRegex(ValueError, "not within the financial year after"):
            build_comparatives({"periods": PERIODS}, MAPPING, args(cutoff_trial=cutoff))

    def test_resolves_export_qualified_row_keys_for_earlier_periods(self):
        # match-accounts qualifies @row keys with the export asAt when another Trial Balance is matched.
        # Comparative periods reuse those export row keys under earlier comparison dates, even when a
        # cutoff export maps the same @row number to a different account.
        mapping = {
            "200": "200", "477": "477", "2026-03-31:@row-6": "090", "2026-09-30:@row-6": "091",
            "970": "970", "960": "960",
        }
        result = build_comparatives({"asAt": "2026-03-31", "periods": PERIODS}, mapping, args())
        self.assertEqual(lines_by_code(result["createJournals"]["journals"][0])["090"], Decimal("1100.00"))
        self.assertEqual(lines_by_code(result["createJournals"]["journals"][1])["090"], Decimal("700.00"))

    def test_earlier_trial_balance_does_not_steal_comparative_row_mapping(self):
        # An older matched Trial Balance can qualify the same @row to another account. Comparative
        # periods still use the year-end export's keys, so balances must land on that account.
        mapping = {
            "200": "200", "477": "477",
            "2023-03-31:@row-6": "080", "2026-03-31:@row-6": "090", "2026-09-30:@row-6": "091",
            "970": "970", "960": "960",
        }
        result = build_comparatives({"asAt": "2026-03-31", "periods": PERIODS}, mapping, args())
        self.assertEqual(lines_by_code(result["createJournals"]["journals"][0])["090"], Decimal("1100.00"))
        self.assertEqual(lines_by_code(result["createJournals"]["journals"][1])["090"], Decimal("700.00"))
        self.assertNotIn("080", lines_by_code(result["createJournals"]["journals"][0]))
        self.assertNotIn("080", lines_by_code(result["createJournals"]["journals"][1]))

    def test_needs_retained_earnings_when_it_cannot_be_found(self):
        renamed = [{**p, "rows": [dict(r, name="Accumulated Funds") if r["key"] == "960" else r
                                  for r in p["rows"]]} for p in PERIODS]
        with self.assertRaisesRegex(ValueError, "--retained-earnings"):
            build_comparatives({"periods": renamed}, MAPPING, args())
        result = build_comparatives({"periods": renamed}, MAPPING, args(retained_earnings="960"))
        self.assertEqual(result["retainedEarnings"], "960")

    def test_rejects_a_single_period(self):
        with self.assertRaisesRegex(ValueError, "comparison"):
            build_comparatives({"periods": PERIODS[:1]}, MAPPING, args())

    def test_returns_a_comparison_for_each_balance_date(self):
        result = build_comparatives({"periods": PERIODS}, MAPPING, args())
        self.assertEqual([c["asAt"] for c in result["comparisons"]], ["2024-03-31", "2025-03-31", "2026-03-31"])


if __name__ == "__main__":
    unittest.main()

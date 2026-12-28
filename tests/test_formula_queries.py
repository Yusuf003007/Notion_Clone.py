"""Tests for the formula language (app/formula.py), filters/sorting/grouping (app/queries.py)
and relative dates. Run: python3 -m unittest tests.test_formula_queries
"""
import os
import sys
import unittest
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import queries  # noqa: E402
from app.formula import FormulaError, evaluate  # noqa: E402


def _props(**values):
    """Returns a read_property function for a fixed set of property values."""
    return lambda name: values.get(name)


class FormulaTest(unittest.TestCase):
    def ev(self, source, **values):
        return evaluate(source, _props(**values))

    # ---- arithmetic and property reads ----------------------------------------------------

    def test_property_arithmetic(self):
        self.assertEqual(self.ev('prop("Fiyat") * 2', Fiyat=10), 20)

    def test_operator_precedence(self):
        self.assertEqual(self.ev("2 + 3 * 4"), 14)

    def test_missing_property_reads_as_empty(self):
        self.assertIsNone(self.ev('prop("Yok")'))

    def test_division_by_zero_is_a_formula_error(self):
        with self.assertRaises(FormulaError):
            self.ev("1 / 0")

    def test_unbalanced_parenthesis_is_a_formula_error(self):
        with self.assertRaises(FormulaError):
            self.ev("(1 + 2")

    # ---- conditionals ----------------------------------------------------------------------

    def test_if_true_branch(self):
        self.assertEqual(self.ev('if(prop("Fiyat") > 5, "yuksek", "dusuk")', Fiyat=10), "yuksek")

    def test_if_false_branch(self):
        self.assertEqual(self.ev('if(prop("Fiyat") > 5, "yuksek", "dusuk")', Fiyat=2), "dusuk")

    # ---- text ------------------------------------------------------------------------------

    def test_text_method_call_syntax(self):
        self.assertEqual(self.ev('prop("Ad").upper()', Ad="potion"), "POTION")

    def test_text_length(self):
        self.assertEqual(self.ev('prop("Ad").length()', Ad="potion"), 6)

    # ---- lists and lambdas -----------------------------------------------------------------

    def test_list_map_and_filter(self):
        self.assertEqual(self.ev("[1, 2, 3].map(current * 2).filter(current > 2)"), [4, 6])

    # ---- dates -----------------------------------------------------------------------------

    def test_format_date(self):
        self.assertEqual(self.ev('formatDate(prop("Tarih"), "DD MMMM YYYY")', Tarih="2026-03-10"),
                         "10 March 2026")

    def test_date_add_days(self):
        self.assertEqual(self.ev('formatDate(dateAdd(prop("Tarih"), 3, "days"), "YYYY-MM-DD")',
                                 Tarih="2026-03-30"), "2026-04-02")

    def test_date_between_weeks(self):
        self.assertEqual(self.ev('dateBetween(prop("B"), prop("A"), "days")',
                                 A="2026-03-01", B="2026-03-15"), 14)


class FilterTest(unittest.TestCase):
    def rows(self):
        return [
            {"id": "1", "values": {"Ad": "Ayşe", "Puan": 80, "Bitti": True, "Etiket": ["is", "acil"],
                                   "Son": "2026-03-10"}},
            {"id": "2", "values": {"Ad": "Mehmet", "Puan": 45, "Bitti": False, "Etiket": ["ev"],
                                   "Son": "2026-01-02"}},
            {"id": "3", "values": {"Ad": "", "Puan": None, "Bitti": False, "Etiket": [],
                                   "Son": None}},
        ]

    def ids(self, rows):
        return [r["id"] for r in rows]

    def test_no_filter_keeps_all_rows(self):
        self.assertEqual(self.ids(queries.apply_filter(self.rows(), None)), ["1", "2", "3"])

    def test_number_greater_than(self):
        f = {"property": "Puan", "filter": {"operator": "number_greater_than", "value": {"value": 50}}}
        self.assertEqual(self.ids(queries.apply_filter(self.rows(), f)), ["1"])

    def test_text_contains_is_case_insensitive(self):
        f = {"property": "Ad", "filter": {"operator": "string_contains", "value": {"value": "AY"}}}
        self.assertEqual(self.ids(queries.apply_filter(self.rows(), f)), ["1"])

    def test_checkbox_is(self):
        f = {"property": "Bitti", "filter": {"operator": "checkbox_is", "value": {"value": True}}}
        self.assertEqual(self.ids(queries.apply_filter(self.rows(), f)), ["1"])

    def test_multi_select_contains(self):
        f = {"property": "Etiket", "filter": {"operator": "enum_contains", "value": {"value": "ev"}}}
        self.assertEqual(self.ids(queries.apply_filter(self.rows(), f)), ["2"])

    def test_is_empty_matches_none_and_blank(self):
        f = {"property": "Ad", "filter": {"operator": "is_empty", "value": {}}}
        self.assertEqual(self.ids(queries.apply_filter(self.rows(), f)), ["3"])

    def test_and_group_requires_both(self):
        f = {"operator": "and", "filters": [
            {"property": "Puan", "filter": {"operator": "number_greater_than", "value": {"value": 40}}},
            {"property": "Bitti", "filter": {"operator": "checkbox_is", "value": {"value": False}}},
        ]}
        self.assertEqual(self.ids(queries.apply_filter(self.rows(), f)), ["2"])

    def test_or_group_accepts_either(self):
        f = {"operator": "or", "filters": [
            {"property": "Puan", "filter": {"operator": "number_greater_than", "value": {"value": 70}}},
            {"property": "Ad", "filter": {"operator": "string_is", "value": {"value": "Mehmet"}}},
        ]}
        self.assertEqual(self.ids(queries.apply_filter(self.rows(), f)), ["1", "2"])

    def test_unknown_operator_keeps_row(self):
        f = {"property": "Ad", "filter": {"operator": "bu_operator_yok", "value": {"value": "x"}}}
        self.assertEqual(len(queries.apply_filter(self.rows(), f)), 3)

    def test_number_filter_on_empty_value_does_not_match(self):
        f = {"property": "Puan", "filter": {"operator": "number_greater_than", "value": {"value": 0}}}
        self.assertNotIn("3", self.ids(queries.apply_filter(self.rows(), f)))

    def test_date_before_filter(self):
        f = {"property": "Son", "filter": {"operator": "date_is_before", "value": {"value": "2026-02-01"}}}
        self.assertEqual(self.ids(queries.apply_filter(self.rows(), f)), ["2"])


class SortAndGroupTest(unittest.TestCase):
    def rows(self):
        return [
            {"id": "a", "values": {"Puan": 3, "Etiket": ["ev"]}},
            {"id": "b", "values": {"Puan": 1, "Etiket": ["is", "ev"]}},
            {"id": "c", "values": {"Puan": 2, "Etiket": []}},
        ]

    def test_sort_ascending(self):
        out = queries.sort_rows(self.rows(), [{"property": "Puan", "direction": "ascending"}])
        self.assertEqual([r["id"] for r in out], ["b", "c", "a"])

    def test_sort_descending(self):
        out = queries.sort_rows(self.rows(), [{"property": "Puan", "direction": "descending"}])
        self.assertEqual([r["id"] for r in out], ["a", "c", "b"])

    def test_no_sort_keeps_order(self):
        self.assertEqual([r["id"] for r in queries.sort_rows(self.rows(), None)], ["a", "b", "c"])

    def test_group_by_none_returns_single_group(self):
        groups = queries.group_rows(self.rows(), None)
        self.assertEqual(len(groups), 1)
        self.assertEqual(len(groups[0]["rows"]), 3)

    def test_group_by_multi_select_puts_row_in_each_option(self):
        groups = {g["keyword"]: [r["id"] for r in g["rows"]]
                  for g in queries.group_rows(self.rows(), {"property": "Etiket"})}
        self.assertEqual(sorted(groups["ev"]), ["a", "b"])
        self.assertEqual(groups["is"], ["b"])
        self.assertEqual(groups[None], ["c"])


class RelativeDateTest(unittest.TestCase):
    # 2026-03-31 is a Tuesday and is a good test day: month ends are a common mistake.
    TODAY = date(2026, 3, 31)

    def test_yesterday_and_tomorrow(self):
        self.assertEqual(queries.relative_date("yesterday", self.TODAY), "2026-03-30")
        self.assertEqual(queries.relative_date("tomorrow", self.TODAY), "2026-04-01")

    def test_one_month_ago_clamps_to_last_day_of_shorter_month(self):
        # 31 March minus one month is 28 February 2026 (not 31 February).
        self.assertEqual(queries.relative_date("one_month_ago", self.TODAY), "2026-02-28")

    def test_one_month_from_now_clamps_in_leap_year(self):
        self.assertEqual(queries.relative_date("one_month_from_now", date(2028, 1, 31)), "2028-02-29")

    def test_unknown_name_is_returned_unchanged(self):
        self.assertEqual(queries.relative_date("bilinmeyen", self.TODAY), "bilinmeyen")

    def test_this_week_starts_on_monday(self):
        # 31 March 2026 is a Tuesday, so the week is Monday 30 March to Sunday 5 April.
        self.assertEqual(queries.relative_range("this_week", self.TODAY), ("2026-03-30", "2026-04-05"))

    def test_past_week_range(self):
        self.assertEqual(queries.relative_range("the_past_week", self.TODAY), ("2026-03-24", "2026-03-31"))

    def test_past_year_crosses_year_boundary(self):
        self.assertEqual(queries.relative_range("the_past_year", date(2026, 1, 15)),
                         ("2025-01-15", "2026-01-15"))

    def test_unknown_range_is_none(self):
        self.assertIsNone(queries.relative_range("bilinmeyen", self.TODAY))

    def test_date_is_within_past_month_uses_today(self):
        # The filter compares against the real current date, so the test builds dates from today.
        today = date.today()
        rows = [
            {"id": "bu-hafta", "values": {"T": today.isoformat()}},
            {"id": "eski", "values": {"T": "1999-01-01"}},
        ]
        f = {"property": "T", "filter": {"operator": "date_is_within",
                                          "value": {"type": "relative", "value": "the_past_month"}}}
        self.assertEqual([r["id"] for r in queries.apply_filter(rows, f)], ["bu-hafta"])


if __name__ == "__main__":
    unittest.main()

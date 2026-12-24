"""Tests for the workspace analytics overview. Run: python3 -m unittest tests.test_analytics_overview

Uses a new temporary database. Timestamps are built in local time so the day and week
buckets match what analytics_overview computes.
"""
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import analytics_overview, db  # noqa: E402


def ms(dt: datetime) -> int:
    return int(dt.timestamp() * 1000)


class OverviewTest(unittest.TestCase):
    def setUp(self):
        self.conn = db.connect(os.path.join(tempfile.mkdtemp(prefix="potion-stats-"), "t.db"))
        db.setup(self.conn)
        self.now = datetime(2026, 12, 24, 12, 0)   # a Thursday

    def tearDown(self):
        self.conn.close()

    def _block(self, btype, alive=1):
        self.conn.execute(
            "INSERT INTO block(id, space_id, type, properties, content, format, created_time,"
            " last_edited_time, created_by_id, last_edited_by_id, alive)"
            " VALUES(?, 'space', ?, '{}', '[]', '{}', 0, 0, 'u', 'u', ?)", (db.new_id(), btype, alive))

    def _change(self, when: datetime):
        self.conn.execute(
            "INSERT INTO transaction_log(id, space_id, user_id, operations, timestamp)"
            " VALUES(?, 'space', 'u', '[]', ?)", (db.new_id(), ms(when)))

    def test_counts_only_live_pages(self):
        self._block("page")
        self._block("page")
        self._block("collection_view_page")
        self._block("page", alive=0)      # trashed
        self._block("text")               # not a page
        result = analytics_overview.overview(self.conn, ms(self.now))
        self.assertEqual(result["total_pages"], 3)

    def test_daily_buckets_and_range(self):
        self._change(self.now)
        self._change(self.now - timedelta(hours=1))
        self._change(self.now - timedelta(days=2))
        self._change(self.now - timedelta(days=40))   # outside the 30-day window
        result = analytics_overview.overview(self.conn, ms(self.now))
        days = {d["day"]: d["changes"] for d in result["daily_activity"]}
        self.assertEqual(len(result["daily_activity"]), 30)
        self.assertEqual(days["2026-12-24"], 2)
        self.assertEqual(days["2026-12-22"], 1)
        self.assertEqual(sum(days.values()), 3)

    def test_weekly_buckets_start_on_monday(self):
        self._change(datetime(2026, 12, 21, 9, 0))    # Monday of the current week
        self._change(datetime(2026, 12, 24, 9, 0))    # same week
        self._change(datetime(2026, 12, 14, 9, 0))    # previous week
        result = analytics_overview.overview(self.conn, ms(self.now))
        weeks = {w["week_start"]: w["changes"] for w in result["weekly_activity"]}
        self.assertEqual(len(result["weekly_activity"]), 8)
        self.assertEqual(weeks["2026-12-21"], 2)
        self.assertEqual(weeks["2026-12-14"], 1)

    def test_empty_workspace(self):
        result = analytics_overview.overview(self.conn, ms(self.now))
        self.assertEqual(result["total_pages"], 0)
        self.assertTrue(all(d["changes"] == 0 for d in result["daily_activity"]))

    def _collection(self, schema):
        cid = db.new_id()
        self.conn.execute(
            "INSERT INTO collection(id, space_id, schema, parent_id, created_time, last_edited_time)"
            " VALUES(?, 'space', ?, 'p', 0, 0)", (cid, json.dumps(schema)))
        return cid

    def _task(self, collection_id, short=None, ticked=None):
        bid = db.new_id()
        self.conn.execute(
            "INSERT INTO block(id, space_id, type, properties, content, format, created_time,"
            " last_edited_time, created_by_id, last_edited_by_id, alive, collection_id)"
            " VALUES(?, 'space', 'page', '{}', '[]', '{}', 0, 0, 'u', 'u', 1, ?)", (bid, collection_id))
        if short is not None and ticked is not None:
            self.conn.execute(
                "INSERT INTO block_property_value(id, space_id, parent_id, property_short_id, property_value)"
                " VALUES(?, 'space', ?, ?, ?)", (db.new_id(), bid, short, json.dumps(ticked)))
        return bid

    def test_tasks_counted_by_done_checkbox(self):
        cid = self._collection({"dn01": {"name": "Done", "type": "checkbox"}})
        self._task(cid, "dn01", True)
        self._task(cid, "dn01", False)
        self._task(cid)                      # no checkbox value at all counts as open
        result = analytics_overview.overview(self.conn, ms(self.now))
        self.assertEqual(result["tasks"], {"done": 1, "open": 2})

    def test_collection_without_done_is_ignored(self):
        cid = self._collection({"ti01": {"name": "Title", "type": "title"}})
        self._task(cid)
        result = analytics_overview.overview(self.conn, ms(self.now))
        self.assertEqual(result["tasks"], {"done": 0, "open": 0})

    def test_done_must_be_checkbox(self):
        cid = self._collection({"st01": {"name": "Done", "type": "select"}})
        self._task(cid, "st01", True)
        result = analytics_overview.overview(self.conn, ms(self.now))
        self.assertEqual(result["tasks"], {"done": 0, "open": 0})

    def test_trashed_tasks_ignored(self):
        cid = self._collection({"dn01": {"name": "Done", "type": "checkbox"}})
        bid = self._task(cid, "dn01", True)
        self.conn.execute("UPDATE block SET alive = 0 WHERE id = ?", (bid,))
        result = analytics_overview.overview(self.conn, ms(self.now))
        self.assertEqual(result["tasks"], {"done": 0, "open": 0})

    def test_project_progress_percent(self):
        cid = self._collection({"dn01": {"name": "Done", "type": "checkbox"}})
        self._task(cid, "dn01", True)
        self._task(cid, "dn01", True)
        self._task(cid, "dn01", False)
        self._task(cid, "dn01", False)
        result = analytics_overview.overview(self.conn, ms(self.now))
        project = next(p for p in result["projects"] if p["id"] == cid)
        self.assertEqual((project["done"], project["total"], project["percent"]), (2, 4, 50.0))

    def test_empty_project_has_no_percent(self):
        cid = self._collection({"dn01": {"name": "Done", "type": "checkbox"}})
        result = analytics_overview.overview(self.conn, ms(self.now))
        project = next(p for p in result["projects"] if p["id"] == cid)
        self.assertIsNone(project["percent"])
        self.assertEqual(project["total"], 0)


if __name__ == "__main__":
    unittest.main()

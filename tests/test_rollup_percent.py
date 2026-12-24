"""Tests for the rollup 'percent_done' function (subtask progress).

Run: python3 -m unittest tests.test_rollup_percent
Uses a new temporary database; the user's notes are never touched.
"""
import json
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import db  # noqa: E402
from app.api import _rollup  # noqa: E402

DONE = "dn01"          # checkbox property short id on the subtasks
OTHER = "pr01"         # an unrelated property, must not affect the result


class PercentDoneTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="potion-rollup-test-")
        self.conn = db.connect(os.path.join(self.dir, "test.db"))
        db.setup(self.conn)
        self.ids = []

    def tearDown(self):
        self.conn.close()

    def _subtask(self, done):
        block_id = db.new_id()
        self.conn.execute(
            "INSERT INTO block(id, space_id, type, properties, content, format, created_time,"
            " last_edited_time, created_by_id, last_edited_by_id) VALUES(?, 'space', 'page', '{}', '[]', '{}', 0, 0, 'u', 'u')",
            (block_id,))
        if done is not None:
            self.conn.execute(
                "INSERT INTO block_property_value(id, space_id, parent_id, property_short_id, property_value)"
                " VALUES(?, 'space', ?, ?, ?)", (db.new_id(), block_id, DONE, json.dumps(done)))
        self.conn.execute(
            "INSERT INTO block_property_value(id, space_id, parent_id, property_short_id, property_value)"
            " VALUES(?, 'space', ?, ?, ?)", (db.new_id(), block_id, OTHER, json.dumps(True)))
        self.ids.append(block_id)
        return block_id

    def test_share_of_ticked_subtasks(self):
        for done in (True, True, True, False):
            self._subtask(done)
        result = _rollup(self.conn, {"function": "percent_done", "target_property": DONE}, self.ids)
        self.assertEqual(result, 75.0)

    def test_missing_checkbox_counts_as_not_done(self):
        self._subtask(True)
        self._subtask(None)          # no checkbox value stored at all
        result = _rollup(self.conn, {"function": "percent_done", "target_property": DONE}, self.ids)
        self.assertEqual(result, 50.0)

    def test_no_subtasks_gives_none_not_zero(self):
        result = _rollup(self.conn, {"function": "percent_done", "target_property": DONE}, [])
        self.assertIsNone(result)

    def test_missing_target_property_gives_none(self):
        self._subtask(True)
        self.assertIsNone(_rollup(self.conn, {"function": "percent_done"}, self.ids))
        self.assertIsNone(_rollup(self.conn, {"function": "percent_done", "target_property": ""}, self.ids))

    def test_existing_functions_unchanged(self):
        self._subtask(True)
        self._subtask(False)
        self.assertEqual(_rollup(self.conn, {"function": "count"}, self.ids), 2.0)


if __name__ == "__main__":
    unittest.main()

"""Tests for the operation engine (app/ops.py): writes, undo, redo, atomicity and the column allow-list.
Run: python3 -m unittest tests.test_ops_undo  (or: python -m pytest tests/test_ops_undo.py)

Each test uses a new temporary database, so tests do not depend on each other.
"""
import json
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import db, ops  # noqa: E402

SPACE = "space"
BLOCK = "blk-1"


def _pointer(record_id=BLOCK, table="block"):
    return {"table": table, "id": record_id, "spaceId": SPACE}


class OperationEngineTest(unittest.TestCase):
    def setUp(self):
        self.conn = db.connect(os.path.join(tempfile.mkdtemp(prefix="potion-ops-"), "t.db"))
        db.setup(self.conn)
        # Create a page with one title. This is the first transaction; the tests start from here.
        ops.apply(self.conn, [{
            "pointer": _pointer(), "command": "set", "path": [],
            "args": {"type": "page", "properties": {"title": [["eski"]]}, "alive": True},
        }], user_id="u1")

    def tearDown(self):
        self.conn.close()

    def _title(self):
        row = self.conn.execute("SELECT properties FROM block WHERE id = ?", (BLOCK,)).fetchone()
        return json.loads(row["properties"])["title"]

    def _set_title(self, value):
        return ops.apply(self.conn, [{
            "pointer": _pointer(), "command": "set",
            "path": ["properties", "title"], "args": value,
        }], user_id="u1")

    # ---- writes -------------------------------------------------------------------------

    def test_set_writes_nested_property(self):
        self._set_title([["yeni"]])
        self.assertEqual(self._title(), [["yeni"]])

    def test_each_transaction_is_logged_with_an_inverse(self):
        result = self._set_title([["yeni"]])
        row = self.conn.execute(
            "SELECT undo_ops, is_undo FROM transaction_log WHERE id = ?",
            (result["transaction_id"],)).fetchone()
        self.assertEqual(row["is_undo"], 0)
        inverse = json.loads(row["undo_ops"])
        self.assertTrue(inverse, "an undo record must be written for every transaction")

    def test_creating_a_record_with_unknown_table_is_rejected(self):
        with self.assertRaises(ops.OperationError):
            ops.apply(self.conn, [{
                "pointer": _pointer("x", table="users"), "command": "set", "path": [],
                "args": {"type": "page"},
            }])

    def test_empty_operation_list_is_rejected(self):
        with self.assertRaises(ops.OperationError):
            ops.apply(self.conn, [])

    def test_missing_record_id_is_rejected(self):
        with self.assertRaises(ops.OperationError):
            ops.apply(self.conn, [{
                "pointer": {"table": "block", "spaceId": SPACE}, "command": "set",
                "path": ["properties", "title"], "args": [["x"]],
            }])

    # ---- allow-list -----------------------------------------------------------------------

    def test_column_not_on_allow_list_is_rejected(self):
        # "space_id" is a real column but is not allowed to be written from the client.
        with self.assertRaises(ops.OperationError) as ctx:
            ops.apply(self.conn, [{
                "pointer": _pointer(), "command": "set",
                "path": ["space_id"], "args": "baska-alan",
            }])
        self.assertIn("cannot write", str(ctx.exception))
        row = self.conn.execute("SELECT space_id FROM block WHERE id = ?", (BLOCK,)).fetchone()
        self.assertEqual(row["space_id"], SPACE)

    def test_path_cannot_inject_sql_through_column_name(self):
        payload = "alive = 1; DROP TABLE block; --"
        with self.assertRaises(ops.OperationError):
            ops.apply(self.conn, [{
                "pointer": _pointer(), "command": "set", "path": [payload], "args": 0,
            }])
        # the table still exists and the row is untouched
        self.assertIsNotNone(self.conn.execute("SELECT id FROM block WHERE id = ?", (BLOCK,)).fetchone())

    def test_unknown_command_is_rejected(self):
        with self.assertRaises(ops.OperationError):
            ops.apply(self.conn, [{
                "pointer": _pointer(), "command": "explode",
                "path": ["properties", "title"], "args": [["x"]],
            }])

    # ---- atomicity ------------------------------------------------------------------------

    def test_failed_batch_writes_nothing(self):
        # The first operation is valid; the second names a column that is not allowed.
        # The whole batch must be rolled back, so the first change must not survive.
        with self.assertRaises(ops.OperationError):
            ops.apply(self.conn, [
                {"pointer": _pointer(), "command": "set",
                 "path": ["properties", "title"], "args": [["birinci"]]},
                {"pointer": _pointer(), "command": "set",
                 "path": ["space_id"], "args": "kotu"},
            ])
        self.assertEqual(self._title(), [["eski"]])

    def test_failed_batch_leaves_no_transaction_log_entry(self):
        before = self.conn.execute("SELECT COUNT(*) FROM transaction_log").fetchone()[0]
        with self.assertRaises(ops.OperationError):
            ops.apply(self.conn, [
                {"pointer": _pointer(), "command": "set",
                 "path": ["properties", "title"], "args": [["birinci"]]},
                {"pointer": _pointer(), "command": "bilinmeyen",
                 "path": ["properties", "title"], "args": [["x"]]},
            ])
        after = self.conn.execute("SELECT COUNT(*) FROM transaction_log").fetchone()[0]
        self.assertEqual(before, after)

    # ---- undo / redo ----------------------------------------------------------------------

    def test_undo_restores_previous_value(self):
        self._set_title([["yeni"]])
        ops.undo(self.conn, user_id="u1")
        self.assertEqual(self._title(), [["eski"]])

    def test_undo_is_itself_logged_as_an_undo_transaction(self):
        self._set_title([["yeni"]])
        result = ops.undo(self.conn, user_id="u1")
        row = self.conn.execute(
            "SELECT is_undo FROM transaction_log WHERE id = ?", (result["transaction_id"],)).fetchone()
        self.assertEqual(row["is_undo"], 1)

    def test_undo_walks_back_one_step_at_a_time(self):
        self._set_title([["bir"]])
        self._set_title([["iki"]])
        ops.undo(self.conn, user_id="u1")
        self.assertEqual(self._title(), [["bir"]])
        ops.undo(self.conn, user_id="u1")
        self.assertEqual(self._title(), [["eski"]])

    def test_redo_reapplies_undone_change(self):
        self._set_title([["yeni"]])
        ops.undo(self.conn, user_id="u1")
        ops.redo(self.conn, user_id="u1")
        self.assertEqual(self._title(), [["yeni"]])

    def test_undo_with_nothing_to_undo_raises(self):
        # setUp created one transaction (the page itself). Undo it, then there is nothing left.
        ops.undo(self.conn, user_id="u1")
        with self.assertRaises(ops.OperationError):
            ops.undo(self.conn, user_id="u1")

    def test_redo_with_nothing_undone_raises(self):
        with self.assertRaises(ops.OperationError):
            ops.redo(self.conn, user_id="u1")

    def test_new_edit_clears_redo_stack(self):
        self._set_title([["bir"]])
        ops.undo(self.conn, user_id="u1")
        self._set_title([["alternatif"]])
        with self.assertRaises(ops.OperationError):
            ops.redo(self.conn, user_id="u1")
        self.assertEqual(self._title(), [["alternatif"]])


if __name__ == "__main__":
    unittest.main()

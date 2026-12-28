"""Tests for the Priority migration: number 1-3 becomes a select Low / Medium / High.
Run: python3 -m unittest tests.test_task_priority

Uses a new temporary database. The old state (a number property and numeric values) is
written by hand, then the migration runs once.
"""
import json
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import db, migrations, queries  # noqa: E402

COLLECTION = "coll-tasks"
PRIORITY = "pri1"


class PriorityMigrationTest(unittest.TestCase):
    def setUp(self):
        self.conn = db.connect(os.path.join(tempfile.mkdtemp(prefix="potion-priority-"), "t.db"))
        db.setup(self.conn)
        schema = {
            "title": {"name": "Task", "type": "title"},
            PRIORITY: {"name": "Priority", "type": "number", "format": "number"},
            "urg": {"name": "Urgency", "type": "formula",
                    "formula": 'if(prop("Priority") >= 3, "High", "Normal")'},
        }
        self.conn.execute(
            "INSERT INTO collection(id, space_id, name, icon, schema, parent_id, parent_table,"
            " created_time, last_edited_time) VALUES(?, 'space', 'Tasks', '', ?, 'page', 'block', 0, 0)",
            (COLLECTION, json.dumps(schema)))
        for short, definition in schema.items():
            self.conn.execute(
                "INSERT INTO collection_property_schema(id, space_id, parent_id, property_short_id,"
                " property_schema) VALUES(?, 'space', ?, ?, ?)",
                (db.new_id(), COLLECTION, short, json.dumps(definition)))
        self.rows = {}
        for label, raw in [("one", "1"), ("two", "2"), ("five", "5"), ("text", '"2"'), ("empty", "null")]:
            self.rows[label] = self._task(raw)
        self.other = self._task("3", priority=False)
        # db.setup() already ran the migration on the empty database and set its flag.
        # Clear it so the test data is migrated by the explicit call below.
        self.conn.execute("DELETE FROM key_value_store WHERE key = ?", (migrations.PRIORITY_FLAG,))

    def tearDown(self):
        self.conn.close()

    def _task(self, raw_value, priority=True):
        block_id = db.new_id()
        self.conn.execute(
            "INSERT INTO block(id, space_id, type, collection_id, properties, content, format,"
            " created_time, last_edited_time, created_by_id, last_edited_by_id, alive)"
            " VALUES(?, 'space', 'page', ?, '{}', '[]', '{}', 0, 0, 'u', 'u', 1)",
            (block_id, COLLECTION))
        if priority:
            self.conn.execute(
                "INSERT INTO block_property_value(id, space_id, parent_id, parent_table,"
                " property_short_id, property_value, version) VALUES(?, 'space', ?, 'block', ?, ?, 1)",
                (db.new_id(), block_id, PRIORITY, None if raw_value == "null" else raw_value))
        return block_id

    def _value(self, block_id):
        row = self.conn.execute(
            "SELECT property_value FROM block_property_value WHERE parent_id = ? AND property_short_id = ?",
            (block_id, PRIORITY)).fetchone()
        return json.loads(row[0]) if row and row[0] else None

    def test_levels(self):
        self.assertEqual(migrations.priority_level(1), "low")
        self.assertEqual(migrations.priority_level(0), "low")
        self.assertEqual(migrations.priority_level(2), "medium")
        self.assertEqual(migrations.priority_level(3), "high")
        self.assertEqual(migrations.priority_level(5), "high")
        self.assertEqual(migrations.priority_level("2"), "medium")
        self.assertIsNone(migrations.priority_level(None))
        self.assertIsNone(migrations.priority_level("abc"))
        self.assertIsNone(migrations.priority_level(True))

    def test_values_become_option_ids(self):
        migrations._task_priority_select(self.conn)
        self.assertEqual(self._value(self.rows["one"]), "low")
        self.assertEqual(self._value(self.rows["two"]), "medium")
        self.assertEqual(self._value(self.rows["five"]), "high")
        self.assertEqual(self._value(self.rows["text"]), "medium")
        self.assertIsNone(self._value(self.rows["empty"]))

    def test_other_property_values_untouched(self):
        migrations._task_priority_select(self.conn)
        row = self.conn.execute(
            "SELECT COUNT(*) FROM block_property_value WHERE parent_id = ? AND property_short_id = ?",
            (self.other, PRIORITY)).fetchone()
        self.assertEqual(row[0], 0)

    def test_schema_and_formula_updated(self):
        migrations._task_priority_select(self.conn)
        raw = self.conn.execute("SELECT schema FROM collection WHERE id = ?", (COLLECTION,)).fetchone()[0]
        schema = json.loads(raw)
        self.assertEqual(schema[PRIORITY]["type"], "select")
        self.assertEqual([o["id"] for o in schema[PRIORITY]["options"]], ["low", "medium", "high"])
        self.assertEqual(schema["urg"]["formula"], 'if(prop("Priority") == "High", "High", "Normal")')
        stored = json.loads(self.conn.execute(
            "SELECT property_schema FROM collection_property_schema WHERE parent_id = ? AND property_short_id = ?",
            (COLLECTION, PRIORITY)).fetchone()[0])
        self.assertEqual(stored["type"], "select")

    def test_runs_once(self):
        self.assertGreater(migrations._task_priority_select(self.conn), 0)
        self.assertEqual(migrations._task_priority_select(self.conn), 0)
        self.assertEqual(self._value(self.rows["one"]), "low")


class PrioritySortTest(unittest.TestCase):
    def setUp(self):
        self.schema = {PRIORITY: {"name": "Priority", "type": "select", "options": [
            {"id": "low", "value": "Low"}, {"id": "medium", "value": "Medium"}, {"id": "high", "value": "High"}]}}
        self.rows = [{"values": {PRIORITY: "high"}}, {"values": {PRIORITY: "low"}},
                     {"values": {PRIORITY: "medium"}}, {"values": {}}]

    def _order(self, direction):
        from app import queries
        sorted_rows = queries.sort_rows(self.rows, [{"property": PRIORITY, "direction": direction}], self.schema)
        return [r["values"].get(PRIORITY) for r in sorted_rows]

    def test_ascending_follows_option_order(self):
        self.assertEqual(self._order("ascending"), ["low", "medium", "high", None])

    def test_descending_follows_option_order(self):
        self.assertEqual(self._order("descending"), ["high", "medium", "low", None])


class MultiSelectSortTest(unittest.TestCase):
    def test_multi_select_sorts_by_earliest_option(self):
        from app import queries
        schema = {"tags": {"name": "Tags", "type": "multi_select", "options": [
            {"id": "low"}, {"id": "medium"}, {"id": "high"}]}}
        rows = [{"values": {"tags": ["high", "low"]}}, {"values": {"tags": ["medium"]}},
                {"values": {"tags": ["high"]}}, {"values": {}}]
        ordered = queries.sort_rows(rows, [{"property": "tags", "direction": "ascending"}], schema)
        self.assertEqual([r["values"].get("tags") for r in ordered],
                         [["high", "low"], ["medium"], ["high"], None])


if __name__ == "__main__":
    unittest.main()


class EmptyLastSortTest(unittest.TestCase):
    """Empty values stay at the end in both directions."""

    SCHEMA = {"Priority": {"name": "Priority", "type": "select", "options": [
        {"id": "low", "value": "Low"}, {"id": "medium", "value": "Medium"}, {"id": "high", "value": "High"}]}}

    def _rows(self):
        return [{"values": {"Priority": None}}, {"values": {"Priority": "high"}},
                {"values": {"Priority": "low"}}, {"values": {"Priority": "medium"}}]

    def _order(self, direction):
        out = queries.sort_rows(self._rows(), [{"property": "Priority", "direction": direction}], self.SCHEMA)
        return [r["values"]["Priority"] for r in out]

    def test_ascending_empty_last(self):
        self.assertEqual(self._order("ascending"), ["low", "medium", "high", None])

    def test_descending_empty_last(self):
        self.assertEqual(self._order("descending"), ["high", "medium", "low", None])

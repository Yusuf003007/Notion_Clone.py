"""Project progress counts only the records of a collection, not the page that holds it.
Run: python3 -m unittest tests.test_project_progress"""
import json
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.environ["POTION_VERI"] = tempfile.mkdtemp(prefix="potion-progress-test-")

from app import analytics_overview as ao, db  # noqa: E402

SCHEMA = {"title": {"name": "Ad", "type": "title"}, "dn1": {"name": "Done", "type": "checkbox"}}


class ProjectProgressTest(unittest.TestCase):
    def setUp(self):
        self.conn = db.connect(os.path.join(os.environ["POTION_VERI"], "progress.db"))
        db.setup(self.conn)
        self.space = (self.conn.execute("SELECT id FROM space LIMIT 1").fetchone() or ["space"])[0]

    def tearDown(self):
        self.conn.close()

    def _collection(self, cid, host):
        # The page that holds the collection gets collection_id too, like the app does.
        self.conn.execute(
            "INSERT OR IGNORE INTO block(id, space_id, type, collection_id, properties, content, format,"
            " created_time, last_edited_time, created_by_id, last_edited_by_id, alive, parent_id, parent_table)"
            " VALUES(?, ?, 'collection_view_page', ?, '{}', '[]', '{}', 0, 0, 'u', 'u', 1, ?, 'space')",
            (host, self.space, cid, self.space))
        self.conn.execute(
            "INSERT INTO collection(id, space_id, name, icon, schema, format, parent_id, parent_table,"
            " alive, created_time, last_edited_time) VALUES(?, ?, 'Project', '', ?, '{}', ?, 'block', 1, 0, 0)",
            (cid, self.space, json.dumps(SCHEMA), host))

    def _row(self, cid, host, done=None):
        rid = db.new_id()
        self.conn.execute(
            "INSERT INTO block(id, space_id, type, collection_id, properties, content, format, created_time,"
            " last_edited_time, created_by_id, last_edited_by_id, alive, parent_id, parent_table)"
            " VALUES(?, ?, 'page', ?, '{}', '[]', '{}', 0, 0, 'u', 'u', 1, ?, 'block')",
            (rid, self.space, cid, host))
        if done is not None:
            self.conn.execute(
                "INSERT INTO block_property_value(id, space_id, parent_id, parent_table, property_short_id,"
                " property_value, version) VALUES(?, ?, ?, 'block', 'dn1', ?, 1)",
                (db.new_id(), self.space, rid, json.dumps(done)))
        return rid

    def _progress(self, cid):
        return next(p for p in ao._project_progress(self.conn) if p["id"] == cid)

    def test_empty_collection_has_no_percent(self):
        self._collection("empty-coll", "empty-host")
        p = self._progress("empty-coll")
        self.assertEqual(p["total"], 0)
        self.assertIsNone(p["percent"])

    def test_holding_page_is_not_counted_as_a_task(self):
        self._collection("two-coll", "two-host")
        self._row("two-coll", "two-host", done=True)
        self._row("two-coll", "two-host", done=False)
        p = self._progress("two-coll")
        self.assertEqual((p["done"], p["total"], p["percent"]), (1, 2, 50.0))

    def test_trashed_rows_are_not_counted(self):
        self._collection("trash-coll", "trash-host")
        self._row("trash-coll", "trash-host", done=True)
        gone = self._row("trash-coll", "trash-host", done=False)
        self.conn.execute("UPDATE block SET moved_to_trash = 1 WHERE id = ?", (gone,))
        p = self._progress("trash-coll")
        self.assertEqual((p["done"], p["total"]), (1, 1))

    def test_database_on_trashed_page_is_not_counted(self):
        self._collection("gone-coll", "gone-host")
        self._row("gone-coll", "gone-host", done=True)
        self.conn.execute("UPDATE block SET moved_to_trash = 1 WHERE id = ?", ("gone-host",))
        self.assertNotIn("gone-coll", [p["id"] for p in ao._project_progress(self.conn)])

    def test_database_inside_view_block_on_trashed_page_is_not_counted(self):
        # Real layout: page -> collection_view block -> collection.
        self.conn.execute(
            "INSERT INTO block(id, space_id, type, collection_id, properties, content, format,"
            " created_time, last_edited_time, created_by_id, last_edited_by_id, alive, parent_id, parent_table)"
            " VALUES('nested-page', ?, 'page', NULL, '{}', '[]', '{}', 0, 0, 'u', 'u', 1, ?, 'space')",
            (self.space, self.space))
        self.conn.execute(
            "INSERT INTO block(id, space_id, type, collection_id, properties, content, format,"
            " created_time, last_edited_time, created_by_id, last_edited_by_id, alive, parent_id, parent_table)"
            " VALUES('nested-view', ?, 'collection_view', 'nested-coll', '{}', '[]', '{}', 0, 0, 'u', 'u', 1,"
            " 'nested-page', 'block')", (self.space,))
        self.conn.execute(
            "INSERT INTO collection(id, space_id, name, icon, schema, format, parent_id, parent_table,"
            " alive, created_time, last_edited_time) VALUES('nested-coll', ?, 'Nested', '', ?, '{}',"
            " 'nested-view', 'block', 1, 0, 0)", (self.space, json.dumps(SCHEMA)))
        self._row("nested-coll", "nested-view", done=True)
        self.assertIn("nested-coll", [p["id"] for p in ao._project_progress(self.conn)])
        self.conn.execute("UPDATE block SET moved_to_trash = 1 WHERE id = 'nested-page'")
        self.assertNotIn("nested-coll", [p["id"] for p in ao._project_progress(self.conn)])

if __name__ == "__main__":
    unittest.main()

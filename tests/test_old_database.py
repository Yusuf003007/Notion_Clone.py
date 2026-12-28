"""Tests that a database from version 1.0.0 can be edited after the upgrade.
Run: python3 -m unittest tests.test_old_database

Version 1.0.0 used other column names in four tables. Every edit writes to transaction_log and
block_fts, so if one of their columns keeps its old name, nothing can be saved.
"""
import json
import os
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import db, migrations, ops  # noqa: E402

BLOCK = {"table": "block", "id": "b1", "spaceId": "space"}
FLAGS = (migrations.FLAG, migrations.FLAG_V2, migrations.FLAG_V3)


class OldDatabaseTest(unittest.TestCase):
    def setUp(self):
        self.path = os.path.join(tempfile.mkdtemp(prefix="potion-old-"), "potion.db")
        self.conn = db.connect(self.path)
        self.addCleanup(self.conn.close)
        db.setup(self.conn)
        for table, old, new in migrations.COLUMN_RENAMES:
            self.conn.execute(f"ALTER TABLE {table} RENAME COLUMN {new} TO {old}")
        self.conn.execute("DROP TABLE block_fts")
        self.conn.execute("CREATE VIRTUAL TABLE block_fts USING fts5(block_id UNINDEXED,"
                          " space_id UNINDEXED, metin, tokenize = 'unicode61 remove_diacritics 2')")
        self.conn.execute("INSERT INTO block(id, space_id, type, properties, created_time, last_edited_time)"
                          " VALUES('b0', 'space', 'text', '{\"title\": [[\"eskinot\"]]}', 1, 1)")
        self.conn.execute("INSERT OR REPLACE INTO key_value_store VALUES('fts_version', ?)", (db.FTS_VERSION,))
        self.conn.execute("INSERT INTO transaction_log(id, space_id, operations, timestamp, aciklama)"
                          " VALUES('old', 'space', '[]', 1, 'kept')")
        self.conn.commit()

    def edit(self, path, args):
        time.sleep(0.005)   # undo picks the latest timestamp, in milliseconds
        ops.apply(self.conn, [{"pointer": BLOCK, "command": "set", "path": path, "args": args}])

    def title(self):
        row = self.conn.execute("SELECT properties FROM block WHERE id = 'b1'").fetchone()
        return json.loads(row["properties"])["title"]

    def check_editing(self):
        self.edit([], {"type": "text", "properties": {"title": [["first"]]}})
        self.edit(["properties", "title"], [["second"]])
        self.assertEqual(self.title(), [["second"]])
        time.sleep(0.005)
        ops.undo(self.conn)
        self.assertEqual(self.title(), [["first"]])
        time.sleep(0.005)
        ops.redo(self.conn)
        self.assertEqual(self.title(), [["second"]])
        old = self.conn.execute("SELECT description FROM transaction_log WHERE id = 'old'").fetchone()
        self.assertEqual(old["description"], "kept")
        self.assertEqual(self.search("second"), ["b1"])

    def search(self, word):
        return [r[0] for r in self.conn.execute(
            "SELECT block_id FROM block_fts WHERE block_fts MATCH ?", (word,))]

    def test_old_notes_can_be_searched(self):
        db.setup(self.conn)
        db.fts_repair(self.conn)
        self.assertEqual(self.search("eskinot"), ["b0"])

    def test_columns_match_a_new_database(self):
        db.setup(self.conn)
        new = db.connect(":memory:")
        self.addCleanup(new.close)
        new.executescript(db.SCHEMA)
        for (table,) in new.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall():
            self.assertEqual(migrations._columns(self.conn, table), migrations._columns(new, table), table)

    def test_upgrade_from_1_0_0(self):
        self.conn.execute("DELETE FROM key_value_store WHERE key IN (?, ?, ?)", FLAGS)
        self.conn.commit()
        db.setup(self.conn)
        self.check_editing()
        self.assertTrue(os.path.exists(self.path + ".before-english-keys.bak"))

    def test_database_already_opened_by_1_1_1(self):
        """1.1.0 and 1.1.1 set the migration flags but left the old column name."""
        done = self.conn.execute(
            "SELECT COUNT(*) FROM key_value_store WHERE key IN (?, ?, ?)", FLAGS).fetchone()[0]
        self.assertEqual(done, 3)
        db.setup(self.conn)
        self.check_editing()

    def test_setup_twice(self):
        db.setup(self.conn)
        db.setup(self.conn)
        self.check_editing()


if __name__ == "__main__":
    unittest.main()

"""Regression tests for the problems found in the manual test round (December 2026):
comment notifications, @mentions in comments, the "You" label for network users,
Home task statistics, and Markdown/CSV export names and contents.
Run: python3 -m unittest tests.test_review_fixes
"""
import json
import os
import sys
import tempfile
import unittest
from urllib.parse import unquote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.environ["POTION_VERI"] = tempfile.mkdtemp(prefix="potion-review-test-")

from app import analytics_overview as ao, db, ops  # noqa: E402
from app import notifications as notification  # noqa: E402
from app.seed import first_data  # noqa: E402

LOCAL = notification.LOCAL
ESRA = "ag:Esra"


def _pointer(table, record_id, space):
    return {"table": table, "id": record_id, "spaceId": space}


class CommentNotificationTest(unittest.TestCase):
    def setUp(self):
        self.conn = db.connect(os.path.join(tempfile.mkdtemp(prefix="potion-comments-"), "t.db"))
        db.setup(self.conn)
        self.space = (self.conn.execute("SELECT id FROM space LIMIT 1").fetchone() or ["space"])[0]
        notification.local_name_save(self.conn, "Yusuf")
        # Esra (connected over the network) creates the page
        self.page = db.new_id()
        ops.apply(self.conn, [{"pointer": _pointer("block", self.page, self.space), "command": "set", "path": [],
                               "args": {"type": "page", "properties": {"title": [["Ortak"]]}, "alive": True,
                                        "parent_id": self.space, "parent_table": "space"}}], user_id=ESRA)
        self.conn.execute("DELETE FROM notification")

    def tearDown(self):
        self.conn.close()

    def _comment(self, text, author, discussion=None):
        did = discussion or db.new_id()
        cid = db.new_id()
        operations = []
        if discussion is None:
            operations.append({"pointer": _pointer("discussion", did, self.space), "command": "set", "path": [],
                               "args": {"parent_id": self.page, "parent_table": "block", "comments": [cid]}})
        operations.append({"pointer": _pointer("comment", cid, self.space), "command": "set", "path": [],
                           "args": {"parent_id": did, "parent_table": "discussion", "text": [[text]]}})
        ops.apply(self.conn, operations, user_id=author)
        return did

    def _inbox(self, user):
        return [(r["type"], json.loads(r["payload"])) for r in self.conn.execute(
            "SELECT type, payload FROM notification WHERE user_id = ? ORDER BY created_time", (user,))]

    def test_author_is_not_notified_about_own_comment(self):
        self._comment("Kendi yorumum", LOCAL)
        self.assertEqual(self._inbox(LOCAL), [])

    def test_page_creator_gets_comment_notification_with_name(self):
        self._comment("Güzel olmuş", LOCAL)
        inbox = self._inbox(ESRA)
        self.assertEqual([t for t, _ in inbox], ["comment"])
        self.assertEqual(inbox[0][1]["who"], "Yusuf")
        self.assertEqual(inbox[0][1]["page"], "Ortak")

    def test_earlier_commenter_is_notified_about_reply(self):
        did = self._comment("İlk yorum", LOCAL)
        self.conn.execute("DELETE FROM notification")
        self._comment("Cevap", ESRA, discussion=did)
        self.assertEqual([t for t, _ in self._inbox(LOCAL)], ["comment"])
        self.assertEqual(self._inbox(ESRA), [])

    def test_at_name_in_comment_is_a_mention(self):
        self._comment("Harika @Esra, teşekkürler", LOCAL)
        self.assertEqual([t for t, _ in self._inbox(ESRA)], ["mention"])

    def test_at_name_must_be_a_whole_name(self):
        self.assertEqual(notification.mentioned_in_text(self.conn, "selam @Esranur"), set())
        self.assertEqual(notification.mentioned_in_text(self.conn, "@yusuf bak"), {LOCAL})


class YouLabelTest(unittest.TestCase):
    def test_you_marks_the_requesting_person(self):
        conn = db.connect(os.path.join(tempfile.mkdtemp(prefix="potion-people-"), "t.db"))
        db.setup(conn)
        notification.local_name_save(conn, "Yusuf")
        for me in (LOCAL, ESRA):
            people = notification.people(conn, ["Yusuf", "Esra"], me=me)
            self.assertEqual([k["id"] for k in people if k["ben"]], [me])
        conn.close()

    def test_default_name_does_not_overwrite_real_name(self):
        conn = db.connect(os.path.join(tempfile.mkdtemp(prefix="potion-people-"), "t.db"))
        db.setup(conn)
        notification.local_name_save(conn, "Yusuf")
        notification.local_name_save(conn, "Me")
        self.assertEqual(notification.local_name(conn), "Yusuf")
        conn.close()


class SeededWorkspaceTest(unittest.TestCase):
    """Uses the sample workspace that a new installation gets."""

    @classmethod
    def setUpClass(cls):
        from app.api import app_create
        cls.client = app_create().test_client()
        cls.client.get("/api/space")          # creates the sample content on first launch

    def _task_tracker(self):
        conn = db.connect()
        row = conn.execute("SELECT id, schema FROM collection WHERE name = 'Tasks' AND alive = 1").fetchone() \
            or conn.execute("SELECT id, schema FROM collection WHERE alive = 1 AND schema LIKE '%done_flag%'").fetchone()
        conn.close()
        return row

    def test_home_counts_sample_tasks(self):
        tasks = self.client.get("/api/stats/overview").get_json()["tasks"]
        self.assertGreater(tasks["done"] + tasks["open"], 0, "the sample Task Tracker must be counted")

    def test_home_counts_checkbox_named_ok_from_older_versions(self):
        conn = db.connect()
        row = self._task_tracker()
        schema = json.loads(row["schema"])
        schema["done_flag"]["name"] = "OK"
        with conn:
            conn.execute("UPDATE collection SET schema = ? WHERE id = ?", (json.dumps(schema), row["id"]))
        try:
            self.assertTrue(any(c == row["id"] for c, _ in ao._done_property_ids(conn)))
        finally:
            schema["done_flag"]["name"] = "Done"
            with conn:
                conn.execute("UPDATE collection SET schema = ? WHERE id = ?", (json.dumps(schema), row["id"]))
            conn.close()

    def test_csv_export_uses_option_names_bom_and_database_name(self):
        row = self._task_tracker()
        r = self.client.get(f"/api/export/collection/{row['id']}.csv")
        text = r.get_data(as_text=True)
        self.assertTrue(text.startswith("\ufeff"), "Excel needs the UTF-8 BOM")
        self.assertIn("In Progress", text)
        self.assertNotIn("in_progress", text)
        disposition = unquote(r.headers["Content-Disposition"])
        self.assertNotIn(row["id"], disposition.split("filename*=")[1])
        self.assertTrue(disposition.endswith(".csv"))

    def test_markdown_export_is_named_after_the_page(self):
        conn = db.connect()
        page = conn.execute("SELECT id FROM block WHERE type = 'page' AND properties LIKE '%Welcome%'").fetchone()
        conn.close()
        r = self.client.get(f"/api/export/{page['id']}.md")
        disposition = unquote(r.headers["Content-Disposition"])
        self.assertIn("Welcome to Potion.md", disposition)


if __name__ == "__main__":
    unittest.main()

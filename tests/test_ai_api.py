"""Tests for the AI layer. Run: python3 -m unittest tests.test_ai_api

No real network calls are made: the provider HTTP call is replaced with a stub.
Data goes to a temporary folder, never to the user's real notes.
"""
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

_DATA = tempfile.mkdtemp(prefix="potion-ai-test-")
os.environ["POTION_VERI"] = _DATA
os.environ.pop("POTION_AI_KEY", None)
os.environ.pop("ANTHROPIC_API_KEY", None)

from app import ai  # noqa: E402
from app.api import app_create  # noqa: E402

FAKE_KEY = "sk-test-ABCDEFGHIJKLMNOPQRSTUV123"


class _Reply(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def _ok(text):
    body = json.dumps({"content": [{"type": "text", "text": text}]}).encode()
    return _Reply(body)


class AIApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = app_create().test_client()

    def setUp(self):
        self.client.delete("/api/ai/key", environ_base={"REMOTE_ADDR": "127.0.0.1"})

    def test_status_is_disconnected_without_key(self):
        r = self.client.get("/api/ai/status")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.get_json()["connected"])

    def test_feature_without_key_says_not_connected(self):
        r = self.client.post("/api/ai/summarize", json={"text": "Some long note text."})
        self.assertEqual(r.status_code, 503)
        body = r.get_json()
        self.assertFalse(body["connected"])
        self.assertIn("not connected", body["error"].lower())

    def test_save_key_then_status_hides_key(self):
        r = self.client.put("/api/ai/key", json={"key": FAKE_KEY}, environ_base={"REMOTE_ADDR": "127.0.0.1"})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.get_json()["connected"])
        self.assertNotIn(FAKE_KEY, r.get_data(as_text=True))
        self.assertNotIn(FAKE_KEY, self.client.get("/api/ai/status").get_data(as_text=True))

    def test_key_endpoints_are_local_only(self):
        r = self.client.put("/api/ai/key", json={"key": FAKE_KEY}, environ_base={"REMOTE_ADDR": "10.0.0.5"})
        self.assertEqual(r.status_code, 403)
        r = self.client.delete("/api/ai/key", environ_base={"REMOTE_ADDR": "10.0.0.5"})
        self.assertEqual(r.status_code, 403)

    def test_invalid_key_rejected(self):
        for bad in ({"key": "short"}, {"key": 123}, {"key": "has spaces in it, not a key at all"}, {}):
            r = self.client.put("/api/ai/key", json=bad, environ_base={"REMOTE_ADDR": "127.0.0.1"})
            self.assertEqual(r.status_code, 400, bad)

    def test_unknown_feature_is_404(self):
        r = self.client.post("/api/ai/delete_everything", json={"text": "x"})
        self.assertEqual(r.status_code, 404)

    def test_input_validation(self):
        self.assertEqual(self.client.post("/api/ai/rewrite", json={"text": "   "}).status_code, 400)
        self.assertEqual(self.client.post("/api/ai/rewrite", json={"text": 5}).status_code, 400)
        too_long = "a" * (ai.MAX_INPUT_CHARS + 1)
        self.assertEqual(self.client.post("/api/ai/rewrite", json={"text": too_long}).status_code, 400)
        long_instruction = "b" * 501
        self.assertEqual(
            self.client.post("/api/ai/rewrite", json={"text": "ok", "instruction": long_instruction}).status_code,
            400)
        self.assertEqual(self.client.post("/api/ai/rewrite", data="not json",
                                          content_type="text/plain").status_code, 400)

    def test_oversized_body_rejected(self):
        r = self.client.post("/api/ai/rewrite", data=b"x" * (70 * 1024), content_type="application/json")
        self.assertEqual(r.status_code, 413)

    def test_successful_feature_with_stubbed_provider(self):
        self.client.put("/api/ai/key", json={"key": FAKE_KEY}, environ_base={"REMOTE_ADDR": "127.0.0.1"})
        with mock.patch("app.ai.urllib.request.urlopen", return_value=_ok("- Call the vendor")) as fake:
            r = self.client.post("/api/ai/tasks", json={"text": "Call the vendor tomorrow."})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["result"], "- Call the vendor")
        sent = fake.call_args[0][0]
        self.assertEqual(sent.get_header("X-api-key"), FAKE_KEY)
        self.assertNotIn(FAKE_KEY, r.get_data(as_text=True))

    def test_provider_http_error_maps_to_502_without_key(self):
        self.client.put("/api/ai/key", json={"key": FAKE_KEY}, environ_base={"REMOTE_ADDR": "127.0.0.1"})
        err = urllib.error.HTTPError("u", 401, "unauthorized", {}, io.BytesIO(FAKE_KEY.encode()))
        with mock.patch("app.ai.urllib.request.urlopen", side_effect=err):
            r = self.client.post("/api/ai/summarize", json={"text": "note"})
        self.assertEqual(r.status_code, 502)
        self.assertNotIn(FAKE_KEY, r.get_data(as_text=True))

    def test_key_never_logged(self):
        with self.assertLogs("potion", level="DEBUG") as logs:
            self.client.put("/api/ai/key", json={"key": FAKE_KEY}, environ_base={"REMOTE_ADDR": "127.0.0.1"})
            err = urllib.error.HTTPError("u", 500, "x", {}, io.BytesIO(b""))
            with mock.patch("app.ai.urllib.request.urlopen", side_effect=err):
                self.client.post("/api/ai/grammar", json={"text": "teh cat"})
        self.assertFalse(any(FAKE_KEY in line for line in logs.output))


class AICheckTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = app_create().test_client()

    def setUp(self):
        self.client.delete("/api/ai/key", environ_base={"REMOTE_ADDR": "127.0.0.1"})

    def test_check_without_key_reports_not_connected(self):
        r = self.client.post("/api/ai/check", environ_base={"REMOTE_ADDR": "127.0.0.1"})
        self.assertEqual(r.status_code, 503)
        self.assertFalse(r.get_json()["ok"])

    def test_check_with_key_returns_model(self):
        self.client.put("/api/ai/key", json={"key": FAKE_KEY}, environ_base={"REMOTE_ADDR": "127.0.0.1"})
        with mock.patch("urllib.request.urlopen", return_value=_ok("OK")):
            r = self.client.post("/api/ai/check", environ_base={"REMOTE_ADDR": "127.0.0.1"})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.get_json()["ok"])
        self.assertIn("haiku", r.get_json()["model"])

    def test_check_reports_provider_rejection(self):
        self.client.put("/api/ai/key", json={"key": FAKE_KEY}, environ_base={"REMOTE_ADDR": "127.0.0.1"})
        err = urllib.error.HTTPError("u", 401, "Unauthorized", {}, io.BytesIO(b"secret body"))
        with mock.patch("urllib.request.urlopen", side_effect=err):
            r = self.client.post("/api/ai/check", environ_base={"REMOTE_ADDR": "127.0.0.1"})
        self.assertEqual(r.status_code, 502)
        self.assertFalse(r.get_json()["ok"])
        self.assertNotIn("secret body", r.get_data(as_text=True))

    def test_check_is_local_only(self):
        r = self.client.post("/api/ai/check", environ_base={"REMOTE_ADDR": "10.0.0.5"})
        self.assertEqual(r.status_code, 403)


class AIStatusVerifyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = app_create().test_client()

    def setUp(self):
        self.client.delete("/api/ai/key", environ_base={"REMOTE_ADDR": "127.0.0.1"})

    def test_plain_status_makes_no_provider_call(self):
        self.client.put("/api/ai/key", json={"key": FAKE_KEY}, environ_base={"REMOTE_ADDR": "127.0.0.1"})
        with mock.patch("urllib.request.urlopen") as fake:
            r = self.client.get("/api/ai/status", environ_base={"REMOTE_ADDR": "127.0.0.1"})
        self.assertNotIn("verified", r.get_json())
        fake.assert_not_called()

    def test_verify_reports_working_key(self):
        self.client.put("/api/ai/key", json={"key": FAKE_KEY}, environ_base={"REMOTE_ADDR": "127.0.0.1"})
        with mock.patch("urllib.request.urlopen", return_value=_ok("OK")):
            r = self.client.get("/api/ai/status?verify=1", environ_base={"REMOTE_ADDR": "127.0.0.1"})
        self.assertIs(r.get_json()["verified"], True)

    def test_verify_reports_rejected_key_without_leaking_it(self):
        self.client.put("/api/ai/key", json={"key": FAKE_KEY}, environ_base={"REMOTE_ADDR": "127.0.0.1"})
        err = urllib.error.HTTPError("u", 401, "Unauthorized", {}, io.BytesIO(b"x"))
        with mock.patch("urllib.request.urlopen", side_effect=err):
            r = self.client.get("/api/ai/status?verify=1", environ_base={"REMOTE_ADDR": "127.0.0.1"})
        body = r.get_json()
        self.assertIs(body["verified"], False)
        self.assertIn("401", body["error"])
        self.assertNotIn(FAKE_KEY, r.get_data(as_text=True))

    def test_verify_never_runs_for_remote_callers(self):
        self.client.put("/api/ai/key", json={"key": FAKE_KEY}, environ_base={"REMOTE_ADDR": "127.0.0.1"})
        with mock.patch("urllib.request.urlopen") as fake:
            r = self.client.get("/api/ai/status?verify=1", environ_base={"REMOTE_ADDR": "10.0.0.5"})
        self.assertIn(r.status_code, (403,))   # blocked before any key check can run
        fake.assert_not_called()


if __name__ == "__main__":
    unittest.main()

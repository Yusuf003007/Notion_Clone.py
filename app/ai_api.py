"""AI endpoints. Mounted under /api/ai by app.api.app_create().

- GET    /api/ai/status          connection state (never the key); ?verify=1 also tests the key (local only)
- PUT    /api/ai/key             save API key   (this computer only)
- DELETE /api/ai/key             remove API key (this computer only)
- POST   /api/ai/check           check the connection with one tiny request (local only)
- POST   /api/ai/<feature>       run a writing feature on the given text
"""
import logging
import re

from flask import Blueprint, abort, jsonify, request

from . import ai, db

log = logging.getLogger("potion.ai.api")

ai_api = Blueprint("ai_api", __name__, url_prefix="/api/ai")

MAX_BODY_BYTES = 64 * 1024
MAX_INSTRUCTION_CHARS = 500
KEY_PATTERN = re.compile(r"[A-Za-z0-9_\-\.]{20,300}")


def _local_only() -> None:
    if request.remote_addr not in ("127.0.0.1", "::1"):
        abort(403)


def _error(message: str, code: int):
    return jsonify({"error": message}), code


def _text_field(data: dict, name: str, limit: int, required: bool) -> str:
    value = data.get(name, "")
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ValueError(f"{name} must be text")
    value = value.strip()
    if required and not value:
        raise ValueError(f"{name} is required")
    if len(value) > limit:
        raise ValueError(f"{name} is too long (max {limit} characters)")
    return value


@ai_api.before_request
def _limit_body():
    if request.content_length and request.content_length > MAX_BODY_BYTES:
        return _error("Request body is too large.", 413)
    return None


@ai_api.get("/status")
def status():
    """Connection state. With ?verify=1 (local only) also sends one tiny request to check the key."""
    conn = db.connect()
    try:
        state = ai.status(conn)
        wants_check = request.args.get("verify") == "1" and request.remote_addr in ("127.0.0.1", "::1")
        if wants_check and state["connected"]:
            try:
                ai.check_key(conn)
                state["verified"] = True
            except ai.AIError as e:
                state["verified"] = False
                state["error"] = str(e)
        return jsonify(state)
    finally:
        conn.close()


@ai_api.put("/key")
def put_key():
    _local_only()
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _error("Expected a JSON object.", 400)
    key = data.get("key")
    if not isinstance(key, str) or not KEY_PATTERN.fullmatch(key.strip()):
        return _error("The key has an invalid format.", 400)
    conn = db.connect()
    try:
        ai.save_key(conn, key.strip())
        state = ai.status(conn)
    finally:
        conn.close()
    log.info("AI key saved")   # the key itself is never logged
    return jsonify(state)


@ai_api.delete("/key")
def delete_key():
    _local_only()
    conn = db.connect()
    try:
        ai.delete_key(conn)
        return jsonify(ai.status(conn))
    finally:
        conn.close()


@ai_api.post("/check")
def check():
    """Checks the stored or environment key with one tiny provider call. Local only."""
    _local_only()
    conn = db.connect()
    try:
        model = ai.check_key(conn)
    except ai.AINotConnected as e:
        return jsonify({"ok": False, "error": str(e)}), 503
    except ai.AIError as e:
        return jsonify({"ok": False, "error": str(e)}), 502
    finally:
        conn.close()
    return jsonify({"ok": True, "model": model})


@ai_api.post("/<feature>")
def run(feature: str):
    if feature not in ai.FEATURES:
        abort(404)
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _error("Expected a JSON object.", 400)
    try:
        text = _text_field(data, "text", ai.MAX_INPUT_CHARS, required=True)
        instruction = _text_field(data, "instruction", MAX_INSTRUCTION_CHARS, required=False)
    except ValueError as e:
        return _error(str(e), 400)
    conn = db.connect()
    try:
        result = ai.run_feature(conn, feature, text, instruction)
    except ai.AINotConnected as e:
        return jsonify({"error": str(e), "connected": False}), 503
    except ai.AIError as e:
        return _error(str(e), 502)
    finally:
        conn.close()
    return jsonify({"feature": feature, "result": result})

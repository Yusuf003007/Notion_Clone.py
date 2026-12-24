"""Workspace analytics endpoint. Mounted under /api/stats by app.api.app_create().

- GET /api/stats/overview   total pages, daily changes (30 days), weekly changes (8 weeks)
"""
from flask import Blueprint, jsonify

from . import analytics_overview, db

stats_api = Blueprint("stats_api", __name__, url_prefix="/api/stats")


@stats_api.get("/overview")
def overview():
    conn = db.connect()
    try:
        return jsonify(analytics_overview.overview(conn, db.now()))
    finally:
        conn.close()

"""collection_view.query2 evaluator: filtering, sorting, and grouping.

query2 format:
  {"filter": {"operator": "and", "filters": [
      {"property": "a1b2", "filter": {"operator": "string_contains",
                                      "value": {"type": "exact", "value": "x"}}}]},
   "sort": [{"property": "a1b2", "direction": "ascending"}],
   "group_by": {"property": "a1b2"}}
"""
from datetime import date, datetime as _dt, timedelta
from typing import Any

NUMERIC_OPS = {
    "number_equals": lambda a, b: _number(a) == _number(b),
    "number_does_not_equal": lambda a, b: _number(a) != _number(b),
    "number_greater_than": lambda a, b: _number(a) > _number(b),
    "number_less_than": lambda a, b: _number(a) < _number(b),
    "number_greater_than_or_equal_to": lambda a, b: _number(a) >= _number(b),
    "number_less_than_or_equal_to": lambda a, b: _number(a) <= _number(b),
}

TEXT_OPS = {
    "string_is": lambda a, b: _text(a) == _text(b),
    "string_is_not": lambda a, b: _text(a) != _text(b),
    "string_contains": lambda a, b: _text(b).lower() in _text(a).lower(),
    "string_does_not_contain": lambda a, b: _text(b).lower() not in _text(a).lower(),
    "string_starts_with": lambda a, b: _text(a).lower().startswith(_text(b).lower()),
    "string_ends_with": lambda a, b: _text(a).lower().endswith(_text(b).lower()),
}

PRESENCE_OPS = {
    "is_empty": lambda a, b: _is_empty(a),
    "is_not_empty": lambda a, b: not _is_empty(a),
    "checkbox_is": lambda a, b: bool(a) == bool(b),
    "checkbox_is_not": lambda a, b: bool(a) != bool(b),
    "enum_is": lambda a, b: _text(a) == _text(b),
    "enum_is_not": lambda a, b: _text(a) != _text(b),
    "enum_contains": lambda a, b: _text(b) in _list(a),
    "enum_does_not_contain": lambda a, b: _text(b) not in _list(a),
    "date_is": lambda a, b: _text(a)[:10] == _text(b)[:10],
    "date_is_before": lambda a, b: bool(_text(a)) and _text(a)[:10] < _text(b)[:10],
    "date_is_after": lambda a, b: _text(a)[:10] > _text(b)[:10],
    "date_is_on_or_before": lambda a, b: bool(_text(a)) and _text(a)[:10] <= _text(b)[:10],
    "date_is_on_or_after": lambda a, b: _text(a)[:10] >= _text(b)[:10],
    # Here, b is a (start, end) pair; _resolve_relative converts relative names into a range.
    "date_is_within": lambda a, b: bool(_text(a)) and bool(b) and b[0] <= _text(a)[:10] <= b[1],
}

# Relative date values are provided as filters, for example {"type": "relative", "value": "one_week_ago"}.
RELATIVE_DATES = ("today", "tomorrow", "yesterday", "one_week_ago", "one_week_from_now",
                   "one_month_ago", "one_month_from_now")
RELATIVE_RANGES = ("the_past_week", "the_past_month", "the_past_year", "this_week",
                    "the_next_week", "the_next_month", "the_next_year")


def _shift_month(g: date, ay: int) -> date:
    parse_add = g.year * 12 + g.month - 1 + ay
    y, a = divmod(parse_add, 12)
    a += 1
    for day_value in (g.day, 30, 29, 28):
        try:
            return date(y, a, day_value)
        except ValueError:
            continue
    return date(y, a, 28)


def relative_date(ad: str, today_value: date | None = None) -> str:
    """A name such as 'one_week_ago' is converted to that day's ISO date; unknown names are returned unchanged."""
    b = today_value or date.today()
    table = {
        "today": b, "tomorrow": b + timedelta(days=1), "yesterday": b - timedelta(days=1),
        "one_week_ago": b - timedelta(days=7), "one_week_from_now": b + timedelta(days=7),
        "one_month_ago": _shift_month(b, -1), "one_month_from_now": _shift_month(b, 1),
    }
    g = table.get(ad)
    return g.isoformat() if g else ad


def relative_range(ad: str, today_value: date | None = None) -> tuple[str, str] | None:
    """A name such as 'the_past_week' is converted to an ISO (start, end) pair. Weeks start on Monday."""
    b = today_value or date.today()
    if ad == "this_week":
        begin = b - timedelta(days=b.weekday())
        return begin.isoformat(), (begin + timedelta(days=6)).isoformat()
    table = {
        "the_past_week": (b - timedelta(days=7), b), "the_next_week": (b, b + timedelta(days=7)),
        "the_past_month": (_shift_month(b, -1), b), "the_next_month": (b, _shift_month(b, 1)),
        "the_past_year": (_shift_month(b, -12), b), "the_next_year": (b, _shift_month(b, 12)),
    }
    a = table.get(ad)
    return (a[0].isoformat(), a[1].isoformat()) if a else None

VERIFY_OPS = {
    "verification_is": lambda a, b: verify_status(a) == _text(b),
    "verification_is_not": lambda a, b: verify_status(a) != _text(b),
}

OPS: dict[str, Any] = {**NUMERIC_OPS, **TEXT_OPS, **PRESENCE_OPS, **VERIFY_OPS}


def verify_status(raw_value) -> str:
    """Verification property status: verified / expired / none.
    Value: {"state": "verified", "who": name, "date": ISO, "end": "YYYY-MM-DD" | None}."""
    if not isinstance(raw_value, dict) or raw_value.get("state") != "verified":
        return "none"
    end = raw_value.get("end")
    if end and str(end)[:10] < date.today().isoformat():
        return "expired"
    return "verified"


def _number(x) -> float:
    try:
        return float(x)
    except (TypeError, ValueError):
        return float("-inf")


def _text(x) -> str:
    if x is None:
        return ""
    if isinstance(x, list):
        return ", ".join(str(i) for i in x)
    return str(x)


def _list(x) -> list[str]:
    if isinstance(x, list):
        return [str(i) for i in x]
    if x in (None, ""):
        return []
    return [str(x)]


def _is_empty(x) -> bool:
    return x is None or x == "" or x == [] or x == {}


def apply_filter(rows: list[dict], filter: dict | None) -> list[dict]:
    if not filter:
        return rows
    return [s for s in rows if _node_passes(s, filter)]


def _node_passes(row: dict, node: dict) -> bool:
    if "filters" in node:
        operator = (node.get("operator") or "and").lower()
        child_nodes = node.get("filters") or []
        if not child_nodes:
            return True
        results = (_node_passes(row, a) for a in child_nodes)
        return all(results) if operator == "and" else any(results)

    property = node.get("property")
    rule = node.get("filter") or {}
    operation = rule.get("operator")
    raw_value = rule.get("value") or {}
    expected = raw_value.get("value")
    if operation == "date_is_within":
        expected = relative_range(str(expected or ""))
        if expected is None:
            return True
    elif raw_value.get("type") == "relative" and str(operation or "").startswith("date_"):
        expected = relative_date(str(expected or ""))
    func = OPS.get(operation)
    if func is None:
        return True
    try:
        return bool(func(row.get("values", {}).get(property), expected))
    except Exception:
        return False


def _option_ranks(table_schema: dict | None, property) -> dict | None:
    """For select/status properties: option id -> position in the schema's option list.
    Sorting by these ranks follows the declared order (e.g. Low, Medium, High), not the ids."""
    definition = (table_schema or {}).get(property)
    if not isinstance(definition, dict) or definition.get("type") not in ("select", "status", "multi_select"):
        return None
    options = definition.get("options")
    if not isinstance(options, list) or not options:
        return None
    return {str(o.get("id")): i for i, o in enumerate(options) if isinstance(o, dict)}


def sort_rows(rows: list[dict], sort: list[dict] | None, table_schema: dict | None = None) -> list[dict]:
    if not sort:
        return rows
    result = list(rows)
    for rule in reversed(sort):
        property = rule.get("property")
        reversed_value = (rule.get("direction") or "ascending") == "descending"
        ranks = _option_ranks(table_schema, property)
        if ranks is None:
            key_of = lambda s, p=property: _key(s.get("values", {}).get(p))
        else:
            key_of = lambda s, p=property, r=ranks: _rank_key(s.get("values", {}).get(p), r)
        # Empty values always go last, in both directions: they are set aside before the
        # descending sort, because reverse=True would otherwise move them to the front.
        raw = lambda s, p=property: s.get("values", {}).get(p)
        filled = [s for s in result if not _is_empty(raw(s))]
        empty = [s for s in result if _is_empty(raw(s))]
        filled.sort(key=key_of, reverse=reversed_value)
        result = filled + empty
    return result


def _rank_key(raw_value, ranks: dict):
    """Empty last; known options by declared position; anything else after them, by text.
    Multi-select values (lists) sort by their earliest option position."""
    if _is_empty(raw_value):
        return (1, 0.0, "")
    if isinstance(raw_value, list):
        found = [ranks[str(v)] for v in raw_value if str(v) in ranks]
        if found:
            return (0, float(min(found)), "")
        return (0, float(len(ranks)), ", ".join(str(v) for v in raw_value).lower())
    text = str(raw_value)
    if text in ranks:
        return (0, float(ranks[text]), "")
    return (0, float(len(ranks)), text.lower())


def _key(raw_value):
    """Makes mixed types comparable: (is_empty, number, text)."""
    if _is_empty(raw_value):
        return (1, 0.0, "")
    try:
        return (0, float(raw_value), "")
    except (TypeError, ValueError):
        return (0, 0.0, _text(raw_value).lower())


def group_rows(rows: list[dict], group_by: dict | None) -> list[dict]:
    """Returns: [{"keyword": "...", "rows": [...]}, ...]."""
    if not group_by or not group_by.get("property"):
        return [{"keyword": None, "rows": rows}]
    property = group_by["property"]
    buckets: dict[str, list[dict]] = {}
    for s in rows:
        raw = s.get("values", {}).get(property)
        key_list = _list(raw) or [""]
        for a in key_list:
            buckets.setdefault(a, []).append(s)
    return [{"keyword": a or None, "rows": v}
            for a, v in sorted(buckets.items(), key=lambda kv: (kv[0] == "", kv[0]))]


def _date_bucket(raw_value, unit: str) -> str:
    text = _text(raw_value).split("/")[0]
    if len(text) < 10:
        return ""
    y, a, g = text[:4], text[5:7], text[8:10]
    if unit == "year":
        return y
    if unit == "month":
        return f"{y}-{a}"
    if unit == "week":
        from datetime import date
        try:
            iso_year, iso_week, _ = date(int(y), int(a), int(g)).isocalendar()
        except ValueError:
            return ""
        return f"{iso_year}-W{iso_week:02d}"
    return f"{y}-{a}-{g}"


def chart(rows: list[dict], table_schema: dict, settings_value: dict | None) -> dict:
    """Chart view: group by the X-axis property,
    Y = record count or the sum/average/min/max of a numeric property."""
    settings_value = settings_value or {}
    x = settings_value.get("x")
    definition = table_schema.get(x) if isinstance(table_schema.get(x), dict) else None
    if not definition:
        return {"buckets": [], "x_tip": None}
    x_type = definition.get("type")
    y = settings_value.get("y") or "count"
    add_val, y_property = ("count", None) if y == "count" else (y.get("agg", "sum"), y.get("prop"))
    unit = settings_value.get("date_group") or "month"
    buckets: dict[str, list[float]] = {}
    for s in rows:
        raw_value = s.get("title") if x_type == "title" else s.get("values", {}).get(x)
        if x_type in ("date", "created_time", "last_edited_time", "last_visited_time"):
            key_list = [_date_bucket(raw_value, unit)]
        elif x_type == "checkbox":
            key_list = ["true" if raw_value else "false"]
        else:
            key_list = _list(raw_value) or [""]
        measure = 1.0 if add_val == "count" else s.get("values", {}).get(y_property)
        for a in key_list:
            bucket = buckets.setdefault(a, [])
            if measure is not None and measure != "":
                try:
                    bucket.append(float(measure))
                except (TypeError, ValueError):
                    pass
    result = []
    for keyword, measures in buckets.items():
        if add_val == "count":
            raw_value = float(len(measures))
        elif not measures:
            raw_value = 0.0
        else:
            raw_value = {"sum": sum(measures), "average": sum(measures) / len(measures),
                     "min": min(measures), "max": max(measures)}.get(add_val, sum(measures))
        result.append({"keyword": keyword or None, "value": round(raw_value, 4), "count": len(measures)})
    if not settings_value.get("show_empty", True):
        result = [k for k in result if k["keyword"] is not None]
    sorting = settings_value.get("sort") or ("x" if x_type in ("date", "created_time", "last_edited_time", "last_visited_time", "number") else "y-desc")
    if sorting == "y-desc":
        result.sort(key=lambda k: (-k["value"], str(k["keyword"])))
    elif sorting == "y-asc":
        result.sort(key=lambda k: (k["value"], str(k["keyword"])))
    else:
        result.sort(key=lambda k: (k["keyword"] is None, _key(k["keyword"])))
    return {"buckets": result, "x_tip": x_type, "sumValue": add_val}


def run(rows: list[dict], query2: dict | None, chart_settings: dict | None = None,
             table_schema: dict | None = None) -> dict:
    q = query2 or {}
    filtered = apply_filter(rows, q.get("filter"))
    sorted_items = sort_rows(filtered, q.get("sort"), table_schema)
    group_list = group_rows(sorted_items, q.get("group_by"))
    result = {
        "total": len(rows),
        "shown_count": len(sorted_items),
        "gruplar": group_list,
    }
    if chart_settings is not None:
        result["chart"] = chart(sorted_items, table_schema or {}, chart_settings)
    return result


# Dashboard
def _sum(rows: list[dict], agg: str, prop: str | None, table_schema: dict):
    """Single-number summary; calculation names match the table footer."""
    n = len(rows)
    if agg == "count" or not prop:
        return float(n)
    definition = table_schema.get(prop) or {}
    values_list = [(s.get("title") if definition.get("type") == "title" else s.get("values", {}).get(prop)) for s in rows]
    if definition.get("type") == "verification":
        values_list = [verify_status(d) == "verified" for d in values_list]
    if agg == "not_empty":
        return float(sum(1 for d in values_list if not _is_empty(d)))
    if agg == "empty":
        return float(sum(1 for d in values_list if _is_empty(d)))
    if agg == "percent_not_empty":
        return round(100.0 * sum(1 for d in values_list if not _is_empty(d)) / n, 1) if n else 0.0
    if agg == "checked":
        return float(sum(1 for d in values_list if d is True))
    if agg == "percent_checked":
        return round(100.0 * sum(1 for d in values_list if d is True) / n, 1) if n else 0.0
    if agg == "unique":
        return float(len({str(x) for d in values_list for x in (_list(d) or [])}))
    numbers = []
    for d in values_list:
        try:
            if d is not None and d != "" and not isinstance(d, bool):
                numbers.append(float(d))
        except (TypeError, ValueError):
            pass
    if not numbers:
        return None
    return round({"sum": sum(numbers), "average": sum(numbers) / len(numbers),
                  "min": min(numbers), "max": max(numbers)}.get(agg, sum(numbers)), 4)


def board(rows: list[dict], table_schema: dict, modules: list[dict]) -> dict:
    """Each module: {id, type: number|chart|list|progress, settings, filter?}.

    Rows are already filtered by the view's general filter;
    the module's own filter is applied on top of that."""
    result: dict[str, dict] = {}
    for m in modules[:24]:
        if not isinstance(m, dict) or not m.get("id"):
            continue
        settings_value = m.get("settings") or {}
        set_items = apply_filter(rows, m.get("filter"))
        type = m.get("type")
        try:
            if type == "number":
                result[m["id"]] = {"value": _sum(set_items, settings_value.get("agg", "count"), settings_value.get("prop"), table_schema),
                                  "count": len(set_items)}
            elif type == "chart":
                result[m["id"]] = chart(set_items, table_schema, settings_value)
            elif type == "list":
                sorted_flag = sort_rows(set_items, settings_value.get("sort"), table_schema) if settings_value.get("sort") else sorted(
                    set_items, key=lambda s: s.get("created") or s.get("created_time") or 0, reverse=True)
                result[m["id"]] = {"rows": [
                    {"id": s["id"], "title": s.get("title"), "icon": s.get("icon"),
                     "value": s.get("values", {}).get(settings_value.get("prop")) if settings_value.get("prop") else None}
                    for s in sorted_flag[:max(1, min(int(settings_value.get("limit") or 5), 20))]], "count": len(set_items)}
            elif type == "progress":
                prop = settings_value.get("prop")
                definition = table_schema.get(prop) or {}
                complete = set(settings_value.get("done") or [])
                if definition.get("type") == "checkbox":
                    done = sum(1 for s in set_items if s.get("values", {}).get(prop) is True)
                elif definition.get("type") == "verification":
                    done = sum(1 for s in set_items if verify_status(s.get("values", {}).get(prop)) == "verified")
                else:
                    done = sum(1 for s in set_items if set(_list(s.get("values", {}).get(prop))) & complete)
                result[m["id"]] = {"done": done, "total": len(set_items)}
        except Exception as e:          # A single broken module should not crash the dashboard
            result[m["id"]] = {"error": str(e)}
    return result

"""Formula property evaluator.

Supported syntax:

    prop("Fiyat") * 1.2                      property access
    prop("Ad").upper().length()              method syntax: x.f(a) == f(x, a)
    if(c, a, b) · ifs(c1, a, c2, b, d) · c ? a : b
    let(x, 5, x * 2) · lets(a, 1, b, 2, a + b)
    [1, 2, 3].map(current * 2).filter(current > 2)     lambda: current, index
    dateAdd(now(), 3, "days") · dateBetween(a, b, "weeks") · formatDate(d, "DD MMMM YYYY")

The source is tokenized and converted into an AST using a recursive-descent parser, then evaluated by a step-
limited interpreter. Python eval is never used.
"""
from __future__ import annotations

import calendar
import functools
import math
import re
import statistics
import time
from datetime import datetime, timedelta
from typing import Any, Callable

MAX_STEP = 200_000        # maximum node evaluations per formula
MAX_LIST = 10_000
MAX_TEXT = 100_000


class FormulaError(Exception):
    pass


class Range:
    """Date range: start and end."""
    __slots__ = ("begin", "last")

    def __init__(self, begin: datetime, last: datetime):
        self.begin, self.last = begin, last

    def __eq__(self, o):
        return isinstance(o, Range) and (self.begin, self.last) == (o.begin, o.last)


# Tokenizer
_OPS = ("==", "!=", "<=", ">=", "&&", "||", "+", "-", "*", "/", "%", "^", "<", ">",
             "!", "?", ":", "(", ")", ",", "[", "]", ".")


def _extract_tokens(source: str) -> list[tuple[str, Any]]:
    tokens: list[tuple[str, Any]] = []
    i, n = 0, len(source)
    while i < n:
        c = source[i]
        if c.isspace():
            i += 1
        elif c in "\"'":
            j, part = i + 1, []
            while j < n and source[j] != c:
                if source[j] == "\\" and j + 1 < n:
                    k = source[j + 1]
                    part.append({"n": "\n", "t": "\t"}.get(k, k)); j += 2
                else:
                    part.append(source[j]); j += 1
            if j >= n:
                raise FormulaError("Unclosed string literal")
            tokens.append(("text", "".join(part)))
            i = j + 1
        elif c.isdigit() or (c == "." and i + 1 < n and source[i + 1].isdigit()):
            j = i
            while j < n and (source[j].isdigit() or source[j] == "."):
                j += 1
            if j < n and source[j] in "eE" and j + 1 < n and (source[j + 1].isdigit() or source[j + 1] in "+-"):
                j += 2
                while j < n and source[j].isdigit():
                    j += 1
            try:
                tokens.append(("number", float(source[i:j])))
            except ValueError:
                raise FormulaError(f"Invalid number {source[i:j]!r}") from None
            i = j
        elif c.isalpha() or c == "_":
            j = i
            while j < n and (source[j].isalnum() or source[j] == "_"):
                j += 1
            tokens.append(("name", source[i:j]))
            i = j
        else:
            for operator in _OPS:
                if source.startswith(operator, i):
                    tokens.append(("operator", operator)); i += len(operator)
                    break
            else:
                raise FormulaError(f"unexpected character {c!r}")
    tokens.append(("end", None))
    return tokens


# parser -> AST
# Nodes: ("s", value) constant · ("v", name) variable · ("f", name, [arg]) call
#        ("2", op, a, b) binary · ("1", op, a) unary · ("?", k, a, b) · ("[]", [items])
class _Parser:
    def __init__(self, tokens):
        self.j, self.i = tokens, 0

    def peek(self, slip=0):
        return self.j[min(self.i + slip, len(self.j) - 1)]

    def advance(self):
        t = self.j[self.i]; self.i += 1; return t

    def wait_for(self, operator):
        t = self.advance()
        if t != ("operator", operator):
            raise FormulaError(f"'{operator}' was expected, {t[1]!r} was received")

    def is_operator(self, *candidates):
        t = self.peek()
        return (t[0] == "operator" and t[1] in candidates) or (t[0] == "name" and t[1] in candidates)

    def expression(self):
        k = self.parse_or()
        if self.is_operator("?"):
            self.advance()
            a = self.expression()
            self.wait_for(":")
            return ("?", k, a, self.expression())
        return k

    def parse_or(self):
        a = self.parse_and()
        while self.is_operator("or", "||"):
            self.advance(); a = ("2", "or", a, self.parse_and())
        return a

    def parse_and(self):
        a = self.compare_op()
        while self.is_operator("and", "&&"):
            self.advance(); a = ("2", "and", a, self.compare_op())
        return a

    def compare_op(self):
        a = self.parse_add()
        while self.is_operator("==", "!=", "<", ">", "<=", ">="):
            a = ("2", self.advance()[1], a, self.parse_add())
        return a

    def parse_add(self):
        a = self.parse_mul()
        while self.is_operator("+", "-"):
            a = ("2", self.advance()[1], a, self.parse_mul())
        return a

    def parse_mul(self):
        a = self.parse_unary()
        while self.is_operator("*", "/", "%"):
            a = ("2", self.advance()[1], a, self.parse_unary())
        return a

    def parse_unary(self):
        if self.is_operator("-", "!", "not"):
            operator = self.advance()[1]
            return ("1", "-" if operator == "-" else "!", self.parse_unary())
        if self.is_operator("+"):
            self.advance(); return self.parse_unary()
        return self.parse_pow()

    def parse_pow(self):
        a = self.suffix()
        if self.is_operator("^"):
            self.advance(); return ("2", "^", a, self.parse_unary())
        return a

    def parse_args(self):
        self.wait_for("(")
        list = []
        if not self.is_operator(")"):
            list.append(self.expression())
            while self.is_operator(","):
                self.advance(); list.append(self.expression())
        self.wait_for(")")
        return list

    def suffix(self):
        a = self.primary()
        while self.is_operator("."):
            self.advance()
            type_name, ad = self.advance()
            if type_name != "name":
                raise FormulaError("a function name was expected after '.'")
            a = ("f", ad, [a] + (self.parse_args() if self.is_operator("(") else []))
        return a

    def primary(self):
        type_name, raw_value = self.advance()
        if type_name in ("number", "text"):
            return ("s", raw_value)
        if (type_name, raw_value) == ("operator", "("):
            inner = self.expression(); self.wait_for(")"); return inner
        if (type_name, raw_value) == ("operator", "["):
            item_list = []
            if not self.is_operator("]"):
                item_list.append(self.expression())
                while self.is_operator(","):
                    self.advance(); item_list.append(self.expression())
            self.wait_for("]")
            return ("[]", item_list)
        if type_name == "name":
            if raw_value in ("true", "false"):
                return ("s", raw_value == "true")
            if self.is_operator("("):
                return ("f", raw_value, self.parse_args())
            return ("v", raw_value)
        raise FormulaError("incomplete expression" if type_name == "end" else f"unexpected {raw_value!r}")


@functools.lru_cache(maxsize=512)
def parse_formula(source: str):
    p = _Parser(_extract_tokens(source))
    tree = p.expression()
    if p.peek()[0] != "end":
        raise FormulaError(f"unexpected text after the expression: {p.peek()[1]!r}")
    return tree


# type conversions
_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?")


def resolve_date(x) -> datetime | Range | None:
    """Resolves a stored date value ("YYYY-MM-DD", "...THH:MM", "a/b" range, ms)."""
    if x is None or x == "":
        return None
    if isinstance(x, (datetime, Range)):
        return x
    if isinstance(x, (int, float)) and not isinstance(x, bool):
        return datetime.fromtimestamp(x / 1000)
    s = str(x)
    if "/" in s:
        a, b = s.split("/", 1)
        begin, last = resolve_date(a), resolve_date(b)
        if isinstance(begin, datetime) and isinstance(last, datetime):
            return Range(begin, last)
    m = _DATE_RE.match(s.strip())
    if not m:
        return None
    y, a, g, sa, minutes_value, seconds = (int(v) if v else 0 for v in m.groups())
    try:
        return datetime(y, a, g, sa, minutes_value, seconds)
    except ValueError:
        return None


def _date(x) -> datetime:
    t = resolve_date(x)
    if isinstance(t, Range):
        return t.begin
    if t is None:
        raise FormulaError(f"date was expected: {_text(x)!r}")
    return t


def _number(x) -> float:
    if isinstance(x, bool): return 1.0 if x else 0.0
    if isinstance(x, (int, float)): return float(x)
    if isinstance(x, datetime): return x.timestamp() * 1000
    if x is None or x == "": return 0.0
    try:
        return float(str(x).replace(",", "."))
    except (TypeError, ValueError):
        raise FormulaError(f"number was expected: {_text(x)!r}") from None


def _write_date(t: datetime) -> str:
    return t.strftime("%Y-%m-%d") if (t.hour, t.minute, t.second) == (0, 0, 0) else t.strftime("%Y-%m-%d %H:%M")


def _text(x) -> str:
    if x is None: return ""
    if isinstance(x, bool): return "true" if x else "false"
    if isinstance(x, float):
        if x.is_integer() and abs(x) < 1e15: return str(int(x))
        return f"{x:.10g}"
    if isinstance(x, datetime): return _write_date(x)
    if isinstance(x, Range): return f"{_write_date(x.begin)} → {_write_date(x.last)}"
    if isinstance(x, list): return ", ".join(_text(i) for i in x)
    return str(x)


def _list(x) -> list:
    if isinstance(x, list): return x
    if x is None or x == "": return []
    return [x]


def _empty(x) -> bool:
    return x is None or x == "" or x == [] or x is False or (isinstance(x, float) and x == 0.0)


def _true(x) -> bool:
    return not _empty(x)


def _equal(a, b) -> bool:
    if isinstance(a, datetime) or isinstance(b, datetime):
        try: return _date(a) == _date(b)
        except FormulaError: return False
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return float(a) == float(b)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_equal(x, y) for x, y in zip(a, b))
    return a == b


def _compare(a, b) -> int:
    if isinstance(a, datetime) or isinstance(b, datetime):
        x, y = _date(a), _date(b)
    elif isinstance(a, str) and isinstance(b, str):
        x, y = a, b
    else:
        x, y = _number(a), _number(b)
    return (x > y) - (x < y)


def _text_limit(s: str) -> str:
    if len(s) > MAX_TEXT:
        raise FormulaError("Text is too long")
    return s


# date helpers
_UNIT = {"year": "years", "years": "years", "quarter": "quarters", "quarters": "quarters",
          "month": "months", "months": "months", "week": "weeks", "weeks": "weeks",
          "day": "days", "days": "days", "hour": "hours", "hours": "hours",
          "minute": "minutes", "minutes": "minutes", "second": "seconds", "seconds": "seconds",
          "millisecond": "milliseconds", "milliseconds": "milliseconds"}


def _unit(u) -> str:
    b = _UNIT.get(_text(u).strip().lower())
    if not b:
        raise FormulaError(f"Unknown time unit {_text(u)!r}")
    return b


def _add_months(t: datetime, ay: int) -> datetime:
    parse_add = t.year * 12 + (t.month - 1) + ay
    y, a = divmod(parse_add, 12)
    if not 1 <= y <= 9999:
        raise FormulaError("Date is out of range")
    g = min(t.day, calendar.monthrange(y, a + 1)[1])
    return t.replace(year=y, month=a + 1, day=g)


def _add_date(t: datetime, n: float, unit: str) -> datetime:
    try:
        if unit in ("years", "quarters", "months"):
            multiplier = {"years": 12, "quarters": 3, "months": 1}[unit]
            return _add_months(t, int(n) * multiplier)
        return t + timedelta(**{unit: n}) if unit != "milliseconds" else t + timedelta(milliseconds=n)
    except OverflowError:
        raise FormulaError("Date is out of range") from None


def _month_diff(a: datetime, b: datetime) -> int:
    diff = (a.year - b.year) * 12 + (a.month - b.month)
    if diff > 0 and (a.day, a.time()) < (b.day, b.time()): diff -= 1
    elif diff < 0 and (a.day, a.time()) > (b.day, b.time()): diff += 1
    return diff


def _date_diff(a: datetime, b: datetime, unit: str) -> float:
    if unit == "years": return float(int(_month_diff(a, b) / 12))
    if unit == "quarters": return float(int(_month_diff(a, b) / 3))
    if unit == "months": return float(_month_diff(a, b))
    second_value = (a - b).total_seconds()
    divisor = {"weeks": 604800, "days": 86400, "hours": 3600, "minutes": 60, "seconds": 1, "milliseconds": 0.001}[unit]
    return float(math.trunc(second_value / divisor))


_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
          "September", "October", "November", "December"]
_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
_FORMAT_RE = re.compile(r"\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|Do|DD|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|A|a|Q|W|X|x")


def _format_date(t: datetime, format_spec: str) -> str:
    """Formats a date with a subset of moment.js tokens (formatDate)."""
    def change(m):
        b = m.group(0)
        if m.group(1) is not None: return m.group(1)
        s12 = t.hour % 12 or 12
        order = "th" if 11 <= t.day % 100 <= 13 else {1: "st", 2: "nd", 3: "rd"}.get(t.day % 10, "th")
        return {
            "YYYY": f"{t.year:04d}", "YY": f"{t.year % 100:02d}", "MMMM": _MONTHS[t.month - 1],
            "MMM": _MONTHS[t.month - 1][:3], "MM": f"{t.month:02d}", "M": str(t.month),
            "Do": f"{t.day}{order}", "DD": f"{t.day:02d}", "D": str(t.day),
            "dddd": _DAYS[t.weekday()], "ddd": _DAYS[t.weekday()][:3],
            "HH": f"{t.hour:02d}", "H": str(t.hour), "hh": f"{s12:02d}", "h": str(s12),
            "mm": f"{t.minute:02d}", "m": str(t.minute), "ss": f"{t.second:02d}", "s": str(t.second),
            "A": "PM" if t.hour >= 12 else "AM", "a": "pm" if t.hour >= 12 else "am",
            "Q": str((t.month - 1) // 3 + 1), "W": str(t.isocalendar()[1]),
            "X": str(int(t.timestamp())), "x": str(int(t.timestamp() * 1000)),
        }[b]
    return _FORMAT_RE.sub(change, format_spec)


def _format_number(x: float, format_spec: str | None, precision: int | None) -> str:
    format_spec = (format_spec or "").lower()
    if precision is not None:
        x = round(x, precision)
    if format_spec == "percent":
        return f"{x * 100:,.{precision or 0}f}%"
    currency = {"dollar": "$", "usd": "$", "euro": "€", "eur": "€", "pound": "£", "gbp": "£",
            "yen": "¥", "jpy": "¥", "lira": "₺", "try": "₺", "rupee": "₹", "won": "₩", "yuan": "CN¥"}
    digit = precision if precision is not None else (0 if float(x).is_integer() else 2)
    text = f"{x:,.{digit}f}" if format_spec in currency or format_spec == "number_with_commas" else f"{x:.{digit}f}"
    return currency[format_spec] + text if format_spec in currency else text


def _regex(pattern) -> re.Pattern:
    d = _text(pattern)
    if len(d) > 500:
        raise FormulaError("Regular expression is too long")
    try:
        return re.compile(d)
    except re.error as e:
        raise FormulaError(f"Invalid regular expression: {e}") from None


# interpreter
_LAZY = {"if", "ifs", "let", "lets", "map", "filter", "find", "findIndex", "some", "every",
           "and", "or", "sort"}


class _Interpreter:
    def __init__(self, read_property: Callable[[str], Any], row_id: str | None):
        self.read_property = read_property
        self.row_id = row_id
        self.step = 0

    def run(self, d, env_scope: dict):
        self.step += 1
        if self.step > MAX_STEP:
            raise FormulaError("Formula exceeded the maximum evaluation steps (possible infinite loop?)")
        type_name = d[0]
        if type_name == "s":
            return d[1]
        if type_name == "v":
            if d[1] in env_scope: return env_scope[d[1]]
            if d[1] in ("pi", "e"): return math.pi if d[1] == "pi" else math.e
            raise FormulaError(f"undefined variable {d[1]!r}")
        if type_name == "[]":
            return [self.run(x, env_scope) for x in d[1]]
        if type_name == "?":
            return self.run(d[2] if _true(self.run(d[1], env_scope)) else d[3], env_scope)
        if type_name == "1":
            v = self.run(d[2], env_scope)
            return -_number(v) if d[1] == "-" else not _true(v)
        if type_name == "2":
            operator = d[1]
            if operator == "and":
                return _true(self.run(d[2], env_scope)) and _true(self.run(d[3], env_scope))
            if operator == "or":
                return _true(self.run(d[2], env_scope)) or _true(self.run(d[3], env_scope))
            return self.binary_op(operator, self.run(d[2], env_scope), self.run(d[3], env_scope))
        if type_name == "f":
            ad, arg_list = d[1], d[2]
            if ad in _LAZY:
                return self.lazy_call(ad, arg_list, env_scope)
            return self.function(ad, [self.run(x, env_scope) for x in arg_list])
        raise FormulaError("Invalid expression")

    def binary_op(self, operator, a, b):
        if operator == "+":
            if isinstance(a, list) and isinstance(b, list):
                return a + b
            if isinstance(a, str) or isinstance(b, str):
                return _text_limit(_text(a) + _text(b))
            return _number(a) + _number(b)
        if operator == "-": return _number(a) - _number(b)
        if operator == "*": return _number(a) * _number(b)
        if operator in ("/", "%"):
            bb = _number(b)
            if bb == 0: raise FormulaError("Division by zero")
            return _number(a) / bb if operator == "/" else math.fmod(_number(a), bb)
        if operator == "^":
            try:
                return float(_number(a) ** _number(b))
            except (OverflowError, ZeroDivisionError):
                raise FormulaError("Exponentiation result is undefined") from None
        if operator == "==": return _equal(a, b)
        if operator == "!=": return not _equal(a, b)
        k = _compare(a, b)
        return {"<": k < 0, ">": k > 0, "<=": k <= 0, ">=": k >= 0}[operator]

    # lazy (conditional / lambda) functions
    def lazy_call(self, ad, arg_list, env_scope):
        c = lambda i, o=env_scope: self.run(arg_list[i], o)
        if ad == "if":
            if len(arg_list) != 3: raise FormulaError("if(condition, value_if_true, value_if_false)")
            return c(1) if _true(c(0)) else c(2)
        if ad == "ifs":
            if len(arg_list) < 2: raise FormulaError("ifs(condition1, value1, ..., default)")
            for i in range(0, len(arg_list) - 1, 2):
                if _true(c(i)): return c(i + 1)
            return c(len(arg_list) - 1) if len(arg_list) % 2 else None
        if ad in ("and", "or"):
            if ad == "and": return all(_true(c(i)) for i in range(len(arg_list)))
            return any(_true(c(i)) for i in range(len(arg_list)))
        if ad in ("let", "lets"):
            if len(arg_list) < 3 or len(arg_list) % 2 == 0:
                raise FormulaError(f"{ad}(name, value, ..., expression)")
            new = dict(env_scope)
            for i in range(0, len(arg_list) - 1, 2):
                if arg_list[i][0] != "v": raise FormulaError(f"{ad}: variable name was expected")
                new[arg_list[i][1]] = self.run(arg_list[i + 1], new)
            return self.run(arg_list[-1], new)
        # list + lambda: map(list, expr); current and index are used in the expression
        if len(arg_list) not in (1, 2):
            raise FormulaError(f"{ad}(list, expression)")
        list = _list(c(0))
        if ad == "sort":
            if len(arg_list) == 1:
                return sorted(list, key=functools.cmp_to_key(_compare))
            key_list = [self.run(arg_list[1], {**env_scope, "current": x, "index": float(i)}) for i, x in enumerate(list)]
            order = sorted(range(len(list)), key=functools.cmp_to_key(lambda i, j: _compare(key_list[i], key_list[j])))
            return [list[i] for i in order]
        if len(arg_list) != 2:
            raise FormulaError(f"{ad}(list, expression)")
        f = lambda i, x: self.run(arg_list[1], {**env_scope, "current": x, "index": float(i)})
        if ad == "map": return [f(i, x) for i, x in enumerate(list)]
        if ad == "filter": return [x for i, x in enumerate(list) if _true(f(i, x))]
        if ad == "find": return next((x for i, x in enumerate(list) if _true(f(i, x))), None)
        if ad == "findIndex": return next((float(i) for i, x in enumerate(list) if _true(f(i, x))), -1.0)
        if ad == "some": return any(_true(f(i, x)) for i, x in enumerate(list))
        if ad == "every": return all(_true(f(i, x)) for i, x in enumerate(list))
        raise FormulaError(f"Unknown function {ad!r}")

    # eager functions
    def function(self, ad, a):
        f = _FUNCTIONS.get(ad)
        if f is None:
            if ad == "prop":
                if len(a) != 1: raise FormulaError('prop("Property name")')
                return self.read_property(_text(a[0]))
            if ad == "id":
                return self.row_id or "" if not a else _text(a[0])
            raise FormulaError(f"Unknown function {ad!r}")
        min_count, max_count, body = f
        if len(a) < min_count or (max_count is not None and len(a) > max_count):
            expected = str(min_count) if min_count == max_count else f"{min_count}-{max_count if max_count is not None else '∞'}"
            raise FormulaError(f"{ad}() takes {expected} argument(s), {len(a)} given")
        result = body(*a)
        if isinstance(result, list) and len(result) > MAX_LIST:
            raise FormulaError("List is too long")
        return result


def _all_numbers(a):
    out = []
    for x in a:
        out.extend(_number(y) for y in _list(x)) if isinstance(x, list) else out.append(_number(x))
    return out


def _round(x, h=0):
    h = int(_number(h)); x = _number(x)
    return float(math.floor(x * 10 ** h + 0.5) / 10 ** h)


def _substring(s, begin, last=None):
    s = _text(s)
    return s[int(_number(begin)):(int(_number(last)) if last is not None else None)]


def _slice(l, begin, last=None):
    if isinstance(l, str): return _substring(l, begin, last)
    return _list(l)[int(_number(begin)):(int(_number(last)) if last is not None else None)]


def _at(l, i):
    l = _list(l) if not isinstance(l, str) else list(l)
    i = int(_number(i))
    return l[i] if -len(l) <= i < len(l) else None


def _flat(l):
    out = []
    for x in _list(l):
        out.extend(x) if isinstance(x, list) else out.append(x)
    return out


def _unique(l):
    out = []
    for x in _list(l):
        if not any(_equal(x, y) for y in out): out.append(x)
    return out


def _contains(a, b):
    if isinstance(a, list): return any(_equal(x, b) for x in a)
    return _text(b) in _text(a)


def _pad(s, n, p, begin):
    s, n, p = _text(s), int(_number(n)), _text(p) or " "
    if n > MAX_TEXT: raise FormulaError("Text is too long")
    missing = max(0, n - len(s))
    padding = (p * (missing // len(p) + 1))[:missing]
    return padding + s if begin else s + padding


def _repeat(s, n):
    n = int(_number(n))
    if n < 0 or len(_text(s)) * n > MAX_TEXT: raise FormulaError("Repeat result is too long")
    return _text(s) * n


def _concat(*a):
    if all(isinstance(x, list) for x in a):
        return [y for x in a for y in x]
    return _text_limit("".join(_text(x) for x in a))


def _date_range(a, b):
    return Range(_date(a), _date(b))


def _date_start(d):
    t = resolve_date(d)
    return t.begin if isinstance(t, Range) else _date(d)


def _date_end(d):
    t = resolve_date(d)
    return t.last if isinstance(t, Range) else _date(d)


def _parse_date(s):
    t = resolve_date(_text(s))
    if t is None: raise FormulaError(f"could not read date: {_text(s)!r}")
    return t


def _divide(a, b):
    if _number(b) == 0: raise FormulaError("Division by zero")
    return _number(a) / _number(b)


def _log(f):
    def g(x):
        v = _number(x)
        if v <= 0: raise FormulaError("Logarithm requires a positive number")
        return f(v)
    return g


def _sqrt(x):
    v = _number(x)
    if v < 0: raise FormulaError("Square root of a negative number")
    return math.sqrt(v)


def _to_number(x):
    if isinstance(x, datetime): return x.timestamp() * 1000
    if isinstance(x, bool): return 1.0 if x else 0.0
    try: return _number(x)
    except FormulaError:
        m = re.search(r"-?\d+(?:[.,]\d+)?", _text(x))
        return float(m.group(0).replace(",", ".")) if m else None


def _average(*a):
    s = _all_numbers(a)
    return statistics.fmean(s) if s else None


def _median(*a):
    s = _all_numbers(a)
    return float(statistics.median(s)) if s else None


# name: (min arguments, max arguments | None, function)
_FUNCTIONS: dict[str, tuple[int, int | None, Callable]] = {
    # logic
    "empty": (1, 1, _empty), "not": (1, 1, lambda x: not _true(x)),
    "equal": (2, 2, _equal), "unequal": (2, 2, lambda a, b: not _equal(a, b)),
    # text
    "length": (1, 1, lambda x: float(len(x)) if isinstance(x, (list, str)) else float(len(_text(x)))),
    "substring": (2, 3, _substring), "contains": (2, 2, _contains),
    "test": (2, 2, lambda s, p: bool(_regex(p).search(_text(s)))),
    "match": (2, 2, lambda s, p: [m.group(0) for m in _regex(p).finditer(_text(s))]),
    "replace": (3, 3, lambda s, p, r: _regex(p).sub(_text(r).replace("$", "\\"), _text(s), count=1)),
    "replaceAll": (3, 3, lambda s, p, r: _text_limit(_regex(p).sub(_text(r).replace("$", "\\"), _text(s)))),
    "lower": (1, 1, lambda s: _text(s).lower()), "upper": (1, 1, lambda s: _text(s).upper()),
    "trim": (1, 1, lambda s: _text(s).strip()), "repeat": (2, 2, _repeat),
    "padStart": (2, 3, lambda s, n, p=" ": _pad(s, n, p, True)),
    "padEnd": (2, 3, lambda s, n, p=" ": _pad(s, n, p, False)),
    "link": (2, 2, lambda tag, url: _text(tag)),
    "style": (1, None, lambda s, *_: _text(s)), "unstyle": (1, 2, lambda s, *_: _text(s)),
    "format": (1, 1, _text), "concat": (1, None, _concat),
    "join": (1, 2, lambda l, separator="": _text_limit(_text(separator).join(_text(x) for x in _list(l)))),
    "split": (1, 2, lambda s, separator=" ": _text(s).split(_text(separator)) if _text(separator) else list(_text(s))),
    # number
    "add": (2, 2, lambda a, b: _number(a) + _number(b)), "subtract": (2, 2, lambda a, b: _number(a) - _number(b)),
    "multiply": (2, 2, lambda a, b: _number(a) * _number(b)), "divide": (2, 2, _divide),
    "mod": (2, 2, lambda a, b: math.fmod(_number(a), _number(b)) if _number(b) else _divide(a, b)),
    "pow": (2, 2, lambda a, b: float(_number(a) ** _number(b))),
    "min": (1, None, lambda *a: min(_all_numbers(a), default=None)),
    "max": (1, None, lambda *a: max(_all_numbers(a), default=None)),
    "sum": (1, None, lambda *a: float(sum(_all_numbers(a)))),
    "mean": (1, None, _average), "median": (1, None, _median),
    "abs": (1, 1, lambda x: abs(_number(x))), "round": (1, 2, _round),
    "ceil": (1, 1, lambda x: float(math.ceil(_number(x)))), "floor": (1, 1, lambda x: float(math.floor(_number(x)))),
    "sqrt": (1, 1, _sqrt), "cbrt": (1, 1, lambda x: math.copysign(abs(_number(x)) ** (1 / 3), _number(x))),
    "exp": (1, 1, lambda x: math.exp(min(_number(x), 700))), "ln": (1, 1, _log(math.log)),
    "log10": (1, 1, _log(math.log10)), "log2": (1, 1, _log(math.log2)),
    "sign": (1, 1, lambda x: float((_number(x) > 0) - (_number(x) < 0))),
    "pi": (0, 0, lambda: math.pi), "e": (0, 0, lambda: math.e),
    "toNumber": (1, 1, _to_number),
    "formatNumber": (1, 3, lambda x, b=None, h=None: _format_number(_number(x), _text(b) if b else None, int(_number(h)) if h is not None else None)),
    # date
    "now": (0, 0, lambda: datetime.now().replace(second=0, microsecond=0)),
    "today": (0, 0, lambda: datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)),
    "minute": (1, 1, lambda d: float(_date(d).minute)), "hour": (1, 1, lambda d: float(_date(d).hour)),
    "day": (1, 1, lambda d: float(_date(d).isoweekday())),      # 1 = Monday ... 7 = Sunday
    "date": (1, 1, lambda d: float(_date(d).day)), "week": (1, 1, lambda d: float(_date(d).isocalendar()[1])),
    "month": (1, 1, lambda d: float(_date(d).month)), "year": (1, 1, lambda d: float(_date(d).year)),
    "dateAdd": (3, 3, lambda d, n, u: _add_date(_date(d), _number(n), _unit(u))),
    "dateSubtract": (3, 3, lambda d, n, u: _add_date(_date(d), -_number(n), _unit(u))),
    "dateBetween": (3, 3, lambda a, b, u: _date_diff(_date(a), _date(b), _unit(u))),
    "dateRange": (2, 2, _date_range), "dateStart": (1, 1, _date_start), "dateEnd": (1, 1, _date_end),
    "timestamp": (1, 1, lambda d: float(int(_date(d).timestamp() * 1000))),
    "fromTimestamp": (1, 1, lambda ms: datetime.fromtimestamp(_number(ms) / 1000)),
    "formatDate": (1, 2, lambda d, b="MMMM D, YYYY": _format_date(_date(d), _text(b))),
    "parseDate": (1, 1, _parse_date),
    "dateDiff": (2, 2, lambda a, b: _date_diff(_date(a), _date(b), "days")),   # for old formulas: difference in days
    # list
    "at": (2, 2, _at), "first": (1, 1, lambda l: _at(l, 0)), "last": (1, 1, lambda l: _at(l, -1)),
    "slice": (2, 3, _slice), "reverse": (1, 1, lambda l: _text(l)[::-1] if isinstance(l, str) else list(reversed(_list(l)))),
    "unique": (1, 1, _unique), "includes": (2, 2, lambda l, v: any(_equal(x, v) for x in _list(l))),
    "flat": (1, 1, _flat), "count": (1, 1, lambda l: float(len(_list(l)))),
    # person
    "name": (1, 1, lambda k: _text(k)), "email": (1, 1, lambda k: ""),
}

FUNCTION_NAMES = sorted(set(_FUNCTIONS) | _LAZY | {"prop", "id"})


def _output(x):
    """Converts the result to a JSON-compatible form (date -> text; whole-number floats are kept)."""
    if isinstance(x, (datetime, Range)): return _text(x)
    if isinstance(x, list): return [_output(i) for i in x]
    if isinstance(x, float) and (math.isnan(x) or math.isinf(x)): raise FormulaError("Result is undefined (NaN/infinity)")
    return x


def evaluate(source: str, read_property: Callable[[str], Any], row_id: str | None = None) -> Any:
    """Evaluates the formula. Raises FormulaError on error."""
    if not source or not source.strip():
        return None
    if len(source) > 4000:
        raise FormulaError("Formula is too long")
    try:
        tree = parse_formula(source)
        return _output(_Interpreter(read_property, row_id).run(tree, {}))
    except RecursionError:
        raise FormulaError("Formula nesting is too deep") from None

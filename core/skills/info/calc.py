"""B12 quick answers offline: arithmetic, percentages, unit conversion; currency via the free Frankfurter API (ECB rates)."""
import ast
import json
import math
import operator as op
import re
import urllib.request

from skills._common import S, Result, skill

_OPS = {ast.Add: op.add, ast.Sub: op.sub, ast.Mult: op.mul, ast.Div: op.truediv, ast.Pow: op.pow, ast.Mod: op.mod,
        ast.USub: op.neg, ast.UAdd: op.pos, ast.FloorDiv: op.floordiv}
_FN = {"sqrt": math.sqrt, "sin": lambda x: math.sin(math.radians(x)), "cos": lambda x: math.cos(math.radians(x)),
       "tan": lambda x: math.tan(math.radians(x)), "log": math.log10, "ln": math.log, "abs": abs, "round": round}


def safe_eval(expr: str) -> float:
    """AST walk: numbers, + - * / ** % //, and a few math functions. No names, no attributes, no calls beyond _FN."""
    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
            return n.value
        if isinstance(n, ast.BinOp) and type(n.op) in _OPS:
            a, b = ev(n.left), ev(n.right)
            if isinstance(n.op, ast.Pow) and abs(b) > 100:
                raise ValueError("too big")
            return _OPS[type(n.op)](a, b)
        if isinstance(n, ast.UnaryOp) and type(n.op) in _OPS:
            return _OPS[type(n.op)](ev(n.operand))
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in _FN and len(n.args) == 1:
            return _FN[n.func.id](ev(n.args[0]))
        raise ValueError("unsupported")
    if len(expr) > 120:
        raise ValueError("too long")
    return ev(ast.parse(expr, mode="eval"))


_WORDS = [(r"\b(\d+(?:\.\d+)?) (?:ko|se) (\d+(?:\.\d+)?) (?:se|ko)? ?(?:divide|bhag)(?: karo| do| kardo)?", r"\1 / \2"),
          (r"\b(\d+(?:\.\d+)?) (?:ko|se) (\d+(?:\.\d+)?) (?:se|ko)? ?(?:multiply|guna)(?: karo| do| kardo)?", r"\1 * \2"),(r"\b(?:plus|jod|aur|add)\b", "+"), (r"\b(?:minus|ghata|less)\b", "-"), (r"\b(?:times|into|multiplied by|guna|x)\b", "*"),
          (r"\b(?:divided by|by|bhag|upon)\b", "/"), (r"\b(?:to the power(?: of)?|power|raised to)\b", "**"), (r"\bsquare root of\b", "sqrt "),
          (r"\bmod\b", "%"), (r"×", "*"), (r"÷", "/"), (r"\^", "**")]


def to_expr(t: str) -> str:
    t = t.lower()
    m = re.match(r"(\d+(?:\.\d+)?) ?(?:%|percent|pratishat) (?:of|ka|ki) (\d+(?:\.\d+)?)", t)
    if m:
        return f"{m.group(1)}/100*{m.group(2)}"
    m = re.match(r"(\d+(?:\.\d+)?) (?:ka|ki|ke) (\d+(?:\.\d+)?) ?(?:%|percent)", t)
    if m:
        return f"{m.group(2)}/100*{m.group(1)}"
    for a, b in _WORDS:
        t = re.sub(a, b if "\\" in b else f" {b} ", t)
    t = re.sub(r"sqrt\s+(\d+(?:\.\d+)?)", r"sqrt(\1)", t)
    t = re.sub(r"\s+", "", t)
    return t


def fmt(x: float) -> str:
    return f"{x:,.0f}" if abs(x - round(x)) < 1e-9 and abs(x) < 1e15 else f"{x:,.4f}".rstrip("0").rstrip(".")


def _calc(ctx, expression: str) -> Result:
    try:
        v = safe_eval(to_expr(expression))
    except ZeroDivisionError:
        return Result(False, ctx.t("Can't divide by zero.", "Zero se divide nahi hota."))
    except Exception:
        return Result(False, ctx.t("I couldn't read that sum.", "Ye calculation samajh nahi aaya."))
    return Result(True, ctx.t(f"{expression.strip()} = {fmt(v)}", f"{expression.strip()} = {fmt(v)}"), data=v)


_U = {  # unit: (dimension, factor to base)
    "km": ("len", 1000), "kilometer": ("len", 1000), "kilometers": ("len", 1000), "m": ("len", 1), "meter": ("len", 1), "meters": ("len", 1),
    "cm": ("len", .01), "mm": ("len", .001), "mile": ("len", 1609.344), "miles": ("len", 1609.344), "ft": ("len", .3048), "feet": ("len", .3048),
    "foot": ("len", .3048), "inch": ("len", .0254), "inches": ("len", .0254), "yard": ("len", .9144),
    "kg": ("mass", 1), "kilo": ("mass", 1), "g": ("mass", .001), "gram": ("mass", .001), "grams": ("mass", .001), "lb": ("mass", .45359237),
    "lbs": ("mass", .45359237), "pound": ("mass", .45359237), "pounds": ("mass", .45359237), "oz": ("mass", .0283495),
    "l": ("vol", 1), "litre": ("vol", 1), "liter": ("vol", 1), "liters": ("vol", 1), "litres": ("vol", 1), "ml": ("vol", .001), "gallon": ("vol", 3.78541),
    "gb": ("data", 1e9), "mb": ("data", 1e6), "tb": ("data", 1e12), "kb": ("data", 1e3),
    "hour": ("time", 3600), "hours": ("time", 3600), "minute": ("time", 60), "minutes": ("time", 60), "day": ("time", 86400), "days": ("time", 86400), "week": ("time", 604800),
}
_TEMP = {"c": "c", "celsius": "c", "f": "f", "fahrenheit": "f", "k": "k", "kelvin": "k"}
_CUR = {"usd": "USD", "dollar": "USD", "dollars": "USD", "$": "USD", "inr": "INR", "rupee": "INR", "rupees": "INR", "rupaye": "INR", "rs": "INR",
        "eur": "EUR", "euro": "EUR", "euros": "EUR", "gbp": "GBP", "pound sterling": "GBP", "yen": "JPY", "jpy": "JPY", "aed": "AED", "dirham": "AED"}


def _convert(ctx, value: float, from_unit: str, to_unit: str) -> Result:
    a, b = from_unit.lower().strip(), to_unit.lower().strip()
    if a in _TEMP and b in _TEMP:
        c = {"c": value, "f": (value - 32) * 5 / 9, "k": value - 273.15}[_TEMP[a]]
        out = {"c": c, "f": c * 9 / 5 + 32, "k": c + 273.15}[_TEMP[b]]
        return Result(True, f"{fmt(value)}°{_TEMP[a].upper()} = {fmt(out)}°{_TEMP[b].upper()}")
    if a in _CUR and b in _CUR:
        try:
            with urllib.request.urlopen(f"https://api.frankfurter.app/latest?amount={value}&from={_CUR[a]}&to={_CUR[b]}", timeout=6) as r:
                v = json.load(r)["rates"][_CUR[b]]
        except Exception:
            return Result(False, ctx.t("Couldn't get exchange rates (offline?).", "Exchange rate nahi mila (internet?)."))
        return Result(True, ctx.t(f"{fmt(value)} {_CUR[a]} ≈ {fmt(v)} {_CUR[b]} (ECB rate).", f"{fmt(value)} {_CUR[a]} ≈ {fmt(v)} {_CUR[b]} (ECB rate)."))
    if a in _U and b in _U and _U[a][0] == _U[b][0]:
        return Result(True, f"{fmt(value)} {a} = {fmt(value * _U[a][1] / _U[b][1])} {b}")
    return Result(False, ctx.t("I can't convert those units.", "Ye units convert nahi kar sakta."))


_N = r"(?P<v>\d+(?:\.\d+)?)"
_UN = r"(?P<a>[a-z$]+(?: sterling)?)"
CALC = skill(
    "calculate", "info", "Arithmetic and percentages, offline.", _calc,
    examples=["what is 23 times 47", "18 percent of 2500", "250 plus 375", "144 ka square root", "15% of 80"],
    params={"expression": S}, required=["expression"], level="L0", priority=18,
    patterns=[r"(?:what is |whats |calculate |compute |kitna hota hai |kitna hai )?(?P<e>[\d(][\d\s.+\-*/x×÷^%()]*[\d)])(?: kitna (?:hota )?hai| equals| =)?",
              r"(?:what is |whats |calculate )?(?P<e>\d+(?:\.\d+)? (?:plus|minus|times|into|multiplied by|divided by|by|guna|power|mod|to the power of) \d+(?:\.\d+)?)(?: kitna (?:hota )?hai)?",
              r"(?:what is |whats )?(?P<e>\d+(?:\.\d+)? ?(?:%|percent) (?:of|ka|ki) \d+(?:\.\d+)?)(?: kitna (?:hota )?hai)?",
              r"(?P<e>\d+(?:\.\d+)? (?:ka|ki|ke) \d+(?:\.\d+)? ?(?:%|percent))(?: kitna (?:hota |hoga )?(?:hai)?)?",
              r"(?:how much is |whats |what is )?(?P<e>\d+(?:\.\d+)? ?(?:%|percent) (?:of|ka|ki) \d+(?:\.\d+)?)(?: kitna (?:hoga|hai))?",
              r"(?P<e>\d+(?:\.\d+)? (?:ko|se) \d+(?:\.\d+)? (?:se |ko )?(?:divide|bhag|multiply|guna)(?: karo| do| kardo)?)",
              r"(?:what is )?(?:the )?(?P<e>square root of \d+(?:\.\d+)?)", r"(?P<n>\d+(?:\.\d+)?) ka square root(?: kya hai| kitna hai)?"],
    parse=lambda m, c: {"expression": m.groupdict().get("e") or f"sqrt {m.group('n')}"} if re.search(r"[+\-*/x×÷^%]|plus|minus|times|into|by|guna|power|mod|percent|sqrt|square|divide|bhag|multiply", (m.groupdict().get("e") or "sqrt")) else None)
CONV = skill(
    "convert_units", "info", "Convert units, temperature, or currency.", _convert,
    examples=["convert 5 km to miles", "100 dollar in rupees", "30 celsius to fahrenheit", "70 kg kitne pound"],
    params={"value": {"type": "number"}, "from_unit": S, "to_unit": S}, required=["value", "from_unit", "to_unit"], level="L0", priority=18,
    patterns=[rf"(?:convert )?{_N} ?{_UN} (?:to|in|into|mein|me) (?P<b>[a-z$]+)(?: kitna (?:hota )?hai| kitne hote hain)?",
              rf"{_N} ?{_UN} (?:kitne|kitna) (?P<b>[a-z$]+)(?: (?:hote|hota) (?:hai|hain)| hain| hai)?",
              rf"{_N} ?{_UN} (?P<b>[a-z$]+) (?:mein|me) (?:kitna|kitne)(?: (?:hota|hote))?(?: hai| hain)?",
              rf"(?:how many|kitne) (?P<b>[a-z]+) (?:in|is|are) {_N} ?{_UN}"],
    parse=lambda m, c: {"value": float(m.group("v")), "from_unit": m.group("a"), "to_unit": m.group("b")}
    if all(x in _U or x in _TEMP or x in _CUR for x in (m.group("a"), m.group("b"))) else None)

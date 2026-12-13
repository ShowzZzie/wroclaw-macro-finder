"""Deterministic item categorisation for the Order Builder.

Menu items carry no category in the source data, so we derive one from the
(Polish / English) item name with ordered keyword rules. Misses are fixed in
``data/manual/category_overrides.csv`` rather than by adding fragile rules.

Also provides:
- ``variant_group``: a size-stripped name, so two sizes of one dish share a key
  and are never put in the same order;
- ``macro_suspect``: flags rows whose macros cannot be right.
"""

from __future__ import annotations

import csv
import re
import unicodedata
from pathlib import Path
from typing import Literal, get_args

Category = Literal["main", "side", "snack", "dessert", "drink", "sauce", "extra", "set"]
CATEGORIES: frozenset[str] = frozenset(get_args(Category))

OVERRIDES_CSV = (
    Path(__file__).resolve().parents[2] / "data" / "manual" / "category_overrides.csv"
)


def _rx(*words: str) -> re.Pattern[str]:
    """Word-ish match on any of ``words`` (accent-folded, lowercase)."""
    return re.compile(r"(?<![a-z0-9])(?:" + "|".join(words) + r")(?![a-z0-9])")


# Order matters: first match wins. Sets before everything (a "set with fries
# and cola" is a set), then sauces (a "fries dip" is a sauce), drinks, etc.
_RULES: list[tuple[Category, re.Pattern[str]]] = [
    (
        "set",
        _rx(
            r"zestaw\w*",
            r"lunch set",
            r"super set",
            r"vege set",
            r"vege sushi set",
            r"set",
            r"combo",
            r"bento\w*",
            r"\w*box",
            r"kubelek",
            r"bucket",
            r"menu",
        ),
    ),
    (
        "sauce",
        _rx(
            r"sos\w*",
            r"sauce",
            r"dipy?",
            r"dressing\w*",
            r"ketchup",
            r"mayo",
            r"majonez\w*",
            r"aioli",
            r"wasabi",
            r"imbir\w*",
            r"olive oil",
            r"oliwa",
            r"mustard",
            r"musztarda",
            r"vinaigrette",
            r"salsa",
            r"guacamole",
            r"kwasna smietana",
            r"sour cream",
            r"chipotle southwest",
            r"sweet onion",
            r"h&h bbq",
            r"light mayo",
            r"majo\w*",
            # Sweet add-ons and toppings live in the same bucket: never a meal alone.
            r"dodatek",
            r"topping\w*",
            r"syrop\w*",
            r"polewa",
            r"plaster\w*",
            r"cups",
            r"saszetk\w*",
            r"miod",
        ),
    ),
    (
        # Paid burger add-ons ("Extra wołowina"): only ever on top of a main.
        "extra",
        _rx(r"extra"),
    ),
    (
        "drink",
        _rx(
            r"coca[- ]?cola",
            r"cola",
            r"pepsi\w*",
            r"sprite",
            r"7 ?up",
            r"fanta",
            r"mirinda",
            r"lipton\w*",
            r"ice ?tea",
            r"tea",
            r"herbata",
            r"sok\w*",
            r"juice",
            r"lemoniad\w*",
            r"lemonade",
            r"kawa",
            r"coffee",
            r"cappuccino",
            r"latte\w*",
            r"espresso",
            r"americano",
            r"flat white",
            r"mocha",
            r"frappe\w*",
            r"woda",
            r"water",
            r"mleko",
            r"milk",
            r"milkshake",
            r"shake\w*",
            r"koktajl\w*",
            r"smoothie",
            r"bubble tea",
            r"dolewk\w*",
            r"refill",
            r"napoj\w*",
            r"drink",
            r"piwo",
            r"beer",
            r"kakao",
            r"czekolada na goraco",
            r"hot chocolate(?! cookie)",
            r"hibiskus",
            r"mucho mango",
            r"tymbark",
            r"kombucha",
            r"matcha latte",
            r"coffe",
            r"mocc?ha",
            r"goraca czekolada\w*",
            r"lech",
            r"fuze ?tea",
            r"cappy",
            r"puszka",
        ),
    ),
    (
        # Unambiguous meal words, checked before side/dessert so that e.g.
        # "Jalapeño Burger" or "Coleslaw Chicken Sandwich" stay mains.
        "main",
        _rx(
            r"\w*burger\w*",
            r"kanapk\w*",
            r"sandwich\w*",
            r"wrap\w*",
            r"kebab\w*",
            r"burrito\w*",
            r"poke",
            r"\w*bowl",
            r"muffin 'n' egg",
            r"smash",
            r"ryz i bites",
            r"tempura z",
        ),
    ),
    (
        "dessert",
        _rx(
            r"deser\w*",
            r"dessert",
            r"cookie\w*",
            r"ciastk\w*",
            r"ciast\w*",
            r"mochi",
            r"lody",
            r"lod",
            r"ice cream",
            r"sundae",
            r"mcflurry",
            r"shake",
            r"muffin\w*",
            r"donut\w*",
            r"paczek",
            r"brownie\w*",
            r"sernik\w*",
            r"cheesecake",
            r"szarlotk\w*",
            r"apple pie",
            r"pie",
            r"strudel",
            r"croissant",
            r"rogal\w*",
            r"chia",
            r"tiramisu",
            r"churros",
            r"gofr\w*",
            r"nutella",
            r"cinnamon",
            r"cynamon\w*",
            r"vanilla cream",
            r"krem waniliowy",
            r"vanilla",
            r"wanili\w*",
            r"sweet bread",
            r"sweet cheese",
            r"cherry",
            r"wisni\w*",
            r"jogurt z granola",
            r"owsianka",
            r"oatmeal",
            r"pudding",
            r"budyn\w*",
            r"sorbet",
            r"twister lody",
            r"krower\w*",
            r"cookie dough",
            r"pancake\w*",
            r"nalesnik\w* (?:z|na) slodko",
            r"kruszonk\w*",
            r"mcpops\w*",
            r"makaronik\w*",
            r"galka lodow",
            r"sticky rice",
            r"\w*cake",
            r"ciach\w*",
            r"creamies",
            r"bananofie",
            r"dubai style chocolate",
        ),
    ),
    (
        "side",
        _rx(
            r"frytk\w*",
            r"fries",
            r"wedges",
            r"krazk\w*",
            r"krazek",
            r"onion rings?",
            r"nachos",
            r"nacho chips",
            r"surowk\w*",
            r"coleslaw",
            r"colesław",
            r"ziemniak\w*",
            r"potato\w*",
            r"batat\w*",
            r"edamame",
            r"kimchi",
            r"oshinko",
            r"goma wakame",
            r"warzywa japonskie",
            r"zupa",
            r"soup",
            r"krem z \w+",
            r"miso",
            r"apple bites",
            r"paluch\w*",
            r"bread",
            r"pieczywo",
            r"bulka",
            r"hummus",
            r"salatka coleslaw",
            r"side salad",
            r"mini salatka",
            r"cheese ?sticks?",
            r"mozzarella sticks?",
            r"hash ?brown\w*",
            r"placek ziemniaczany",
            r"kukurydza z maslem",
            r"corn cob",
            r"papryczki jalapeno",
            r"jalapenos",
            r"marchew\w*",
            r"carrot\w*",
            r"owoce",
            r"fruit\w*",
            r"jablk\w*",
            r"apple slices",
        ),
    ),
]

# Per-restaurant rules run before the generic ones.
_RESTAURANT_RULES: dict[str, list[tuple[Category, re.Pattern[str]]]] = {
    # Sushi Corner single nigiri/hosomaki pieces are tiny; still mains-ish, but
    # these named pieces are plainly sides/condiments.
    "Sushi Corner": [
        ("side", re.compile(r"^(?:awokado|tamago|gyoza \w+ 3 szt\.?)$")),
    ],
    "Burger King": [("dessert", _rx(r"fusion"))],
    # Filled pretzels are meals; plain/seeded ones snacks; sweet ones desserts.
    "Pan Precel": [
        (
            "dessert",
            _rx(
                r"bounty",
                r"kinder",
                r"krowka",
                r"borowka",
                r"czekolad\w*",
                r"z miodem",
                r"z cynamonem",
            ),
        ),
        (
            "snack",
            re.compile(
                r"^(?:z makiem|z sezamem|z sola|bez posypki|mix nasion"
                r"|ze slonecznikiem)$"
            ),
        ),
    ],
    # Coffee chains: branded drink names carry no generic drink word, and
    # savoury croissants/rolls must not fall into the generic "croissant" rule.
    "Starbucks": [
        (
            "main",
            _rx(r"bagietka", r"bajgiel", r"croissant (?:szynka|caprese)\w*"),
        ),
        (
            "drink",
            _rx(
                r"frappuccino",
                r"refresha\w*",
                r"cold brew",
                r"\w*aerocano",
                r"cortado",
                r"macchiato",
                r"tonic",
                r"herbal blend",
                r"(?:hot|iced)(?: \w+)* chocolate(?: matcha)?",
                r"flavour chocolate",
            ),
        ),
        (
            "snack",
            _rx(
                r"wafel",
                r"waffel",
                r"zelki",
                r"meteorities",
                r"medallion",
                r"cookie straw",
                r"flapjack",
                r"rawbite",
                r"fruit balls",
                r"migdaly",
                r"precel",
            ),
        ),
        ("dessert", _rx(r"tarta", r"nalesniki", r"croissan")),
    ],
    "Costa Coffee": [
        (
            "main",
            _rx(
                r"bulka balkanska",
                r"wrap",
                r"croissant z (?:jajkiem|szynka|pasta|kozim)",
            ),
        ),
        (
            "drink",
            _rx(
                r"macchiato",
                r"flat black",
                r"napar",
                r"czokoloko",
                r"mango berry",
                r"yellow passion",
                r"avocado spin",
                r"orange matcha",
            ),
        ),
        (
            "dessert",
            _rx(
                r"rurka",
                r"ruka",
                r"tarta",
                r"miodownik",
                r"piernik",
                r"drozdzowka",
                r"panettone",
            ),
        ),
    ],
    "Pizza Hut": [
        # Dips and crust add-ons with bare names ("Czosnkowy", "Serowy crunch").
        (
            "sauce",
            re.compile(
                r"^(?:bbq|czosnkowy|pomidorowy|miodowo\W*musztardowy|doritos|miod"
                r"|puree z \w+)(?: cups| saszetka xxl)?$|crunch$"
            ),
        ),
    ],
}

_SIZE_PATTERNS: list[re.Pattern[str]] = [
    # "(powiększona / larger portion)", "(powiększony / larger portion)"
    re.compile(r"\(\s*powieksz\w*\s*/\s*larger portion\s*\)"),
    re.compile(r"\(\s*(?:mala|maly|male|srednia|sredni|srednie|duza|duzy|duze)\s*\)"),
    # "(4)", "(12)", "(120g)", "(80 g)"
    re.compile(r"\(\s*\d+(?:[.,]\d+)?\s*(?:g|ml|l|cm|szt\.?|pcs?|pc's)?\s*\)"),
    # "6 szt.", "300g", "0,4l", "30 cm", "500 ml", "3 pc's"
    re.compile(
        r"(?<![a-z])\d+(?:[.,]\d+)?\s*(?:szt\.?|sztuk\w*|pcs?|pc's|cm|ml|g|kg|l)"
        r"(?![a-z])"
    ),
    # Leading count: "20 Chicken NUGGETS", "3 KRISPPER Tenders"
    re.compile(r"(?:^|(?<=/))\s*\d+\s+"),
    re.compile(
        r"(?<![a-z])(?:mala|maly|male|mała|srednia|sredni|srednie|duza|duzy|duze"
        r"|small|medium|large|regular|xxl|xl|wielka|wielki|maxi|mini|wiekszy|"
        r"wieksza|powiekszon\w*|podwojn\w*|double|triple|potrojn\w*)(?![a-z])"
    ),
    re.compile(r"(?<![a-z])(?:dolewka|refill)(?![a-z])"),
]


def fold(text: str) -> str:
    """Lowercase, strip diacritics (ł→l included), collapse whitespace."""
    text = text.replace("ł", "l").replace("Ł", "L")
    norm = unicodedata.normalize("NFKD", text)
    no_marks = "".join(ch for ch in norm if not unicodedata.combining(ch))
    no_marks = no_marks.replace("®", " ").replace("™", " ")
    return re.sub(r"\s+", " ", no_marks.lower()).strip()


# Qualifiers describing what comes *with* a dish ("z sosem BBQ", "(spicy
# sauce)", "z polewą") must not decide its category: "Nuggets z sosem" is a
# main, not a sauce. They are cut before the rules run.
_QUALIFIERS: list[re.Pattern[str]] = [
    re.compile(r"\([^)]*\)"),
    re.compile(
        r"(?<![a-z])z (?:\w+ )?(?:sosem|sosami|polewa|dodatkami|dipem|bita smietank\w*)"
        r"(?![a-z]).*$"
    ),
    re.compile(r"(?<![a-z])with\b[^/]*\bsauce\b"),
    re.compile(r"(?<![a-z])bez (?:sosu|dipu|sosow)(?![a-z])"),
]


def _head(food_name: str) -> str:
    name = fold(food_name)
    for pattern in _QUALIFIERS:
        name = pattern.sub(" ", name)
    return re.sub(r"\s+", " ", name).strip() or fold(food_name)


def categorize_by_rules(restaurant_name: str, food_name: str) -> Category:
    name = _head(food_name)
    for category, pattern in _RESTAURANT_RULES.get(restaurant_name, []):
        if pattern.search(name):
            return category
    for category, pattern in _RULES:
        if pattern.search(name):
            return category
    return "main"


OverrideKey = tuple[str, str, str]


def load_overrides(path: Path = OVERRIDES_CSV) -> dict[OverrideKey, Category]:
    """``(restaurant_name, food_name, size) -> category`` from the manual CSV.

    ``size`` is optional in the CSV (empty = every size). It is for names that
    a chain reuses for different things, e.g. MAX's "Tatarski" burger (202 g)
    and "Tatarski" dip (40 g).
    """
    if not path.exists():
        return {}
    out: dict[OverrideKey, Category] = {}
    with path.open(encoding="utf-8", newline="") as fh:
        for i, row in enumerate(csv.DictReader(fh), start=2):
            cat = (row.get("category") or "").strip()
            if cat not in CATEGORIES:
                raise ValueError(f"{path.name}:{i}: unknown category {cat!r}")
            key = (
                row["restaurant_name"].strip(),
                row["food_name"].strip(),
                (row.get("size") or "").strip(),
            )
            out[key] = cat  # type: ignore[assignment]
    return out


def categorize(
    restaurant_name: str,
    food_name: str,
    overrides: dict[OverrideKey, Category] | None = None,
    size: str | None = None,
) -> Category:
    if overrides:
        name = food_name.strip()
        hit = overrides.get((restaurant_name, name, (size or "").strip()))
        hit = hit or overrides.get((restaurant_name, name, ""))
        if hit:
            return hit
    return categorize_by_rules(restaurant_name, food_name)


def variant_group(food_name: str) -> str:
    """Name with size/portion tokens removed: sizes of one dish share a key."""
    name = fold(food_name)
    for pattern in _SIZE_PATTERNS:
        name = pattern.sub(" ", name)
    # Bilingual names: "Nazwa PL / Name EN" — keep both halves; just tidy up.
    name = re.sub(r"[()\[\]]", " ", name)
    name = re.sub(r"\s*/\s*", " / ", name)
    name = re.sub(r"\s+", " ", name).strip(" -/,.")
    return name or fold(food_name)


def macro_suspect(kcal: float, protein: float, carbs: float, fats: float) -> bool:
    """True when the macros cannot plausibly describe the portion."""
    if kcal <= 0:
        # Black coffee, tea, water: genuinely zero. Zero kcal with macros is not.
        return bool(protein or carbs or fats)
    if kcal <= 50:
        return False  # tiny values: rounding dominates, don't judge
    atwater = 4 * protein + 4 * carbs + 9 * fats
    return abs(atwater - kcal) / kcal > 0.25

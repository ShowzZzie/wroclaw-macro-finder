"""Estimated protein/fat for chains whose source publishes only kcal + carbs.

Pan Precel's nutrition poster lists energy and carbohydrates per pretzel, no
protein or fat. Rather than store zeros (which made every pretzel look like
pure carbs), we estimate them from a reference and mark the rows
``estimated`` in data/macros.csv so the UI never shows them as official.

Model, per pretzel:

* Base: a plain salted pretzel ("Z solą": 265 kcal, 52 g carbs) is taken as
  9 g protein and 3 g fat (4*9 + 4*52 + 9*3 = 271 kcal, close to 265).
* Carbs are the published value. Carbs above the base's 52 g are the filling's.
* The kcal left after the base and those extra carbs come from the filling's
  protein and fat, split by kcal share: savoury fillings (cheese, meat) 30 %
  protein, seeds 15 %, sweet fillings 8 %.

So 4*P + 9*F + 4*C lands within a few kcal of the published kcal.
"""

from __future__ import annotations

import re

from app.categorize import fold
from app.macro_schema import FoodRow

# Chains whose protein/fat are always estimated by this module.
ESTIMATED_CHAINS = frozenset({"Pan Precel"})

BASE_KCAL = 265.0
BASE_CARBS = 52.0
BASE_PROTEIN = 9.0
BASE_FAT = 3.0

_SWEET = re.compile(
    r"bounty|kinder|krowk|borowk|czekolad|miod|cynamon|nutell|karmel|slodk"
)
_SEEDS = re.compile(r"makiem|sezam|nasion|slonecznik")

PROTEIN_SHARE = {"savoury": 0.30, "seeds": 0.15, "sweet": 0.08}


def filling_kind(food_name: str) -> str:
    name = fold(food_name)
    # "Kurczak na słodko" is a chicken pretzel with a sweet sauce: savoury.
    if name.startswith("kurczak"):
        return "savoury"
    if _SWEET.search(name):
        return "sweet"
    if _SEEDS.search(name):
        return "seeds"
    return "savoury"


def estimate_protein_fat(
    food_name: str, kcal: float, carbs: float
) -> tuple[float, float]:
    """``(protein, fat)`` in grams, rounded to whole grams."""
    extra_carb_kcal = 4 * max(carbs - BASE_CARBS, 0.0)
    rest = max(kcal - BASE_KCAL - extra_carb_kcal, 0.0)
    share = PROTEIN_SHARE[filling_kind(food_name)]
    protein = BASE_PROTEIN + rest * share / 4
    fat = BASE_FAT + rest * (1 - share) / 9
    return float(round(protein)), float(round(fat))


def apply_estimates(chain: str, rows: list[FoodRow]) -> list[FoodRow]:
    """Fill protein/fat for ``ESTIMATED_CHAINS``; other chains pass through."""
    if chain not in ESTIMATED_CHAINS:
        return rows
    out: list[FoodRow] = []
    for r in rows:
        p, f = estimate_protein_fat(r.food_name, r.kcal, r.carbs)
        out.append(r.model_copy(update={"protein": p, "fats": f}))
    return out

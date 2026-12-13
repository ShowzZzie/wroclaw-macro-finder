"""Export SQLite → frontend/public/data/order_items.json for the Order Builder.

Separate from ``export_static_json.py`` on purpose: the item finder's
``foods.json`` stays untouched. Adds per-item ``category``, ``variant_group``
and ``macro_suspect`` (see ``app.categorize``), plus ``outdated`` (item no longer
in the chain's current source).

    python scripts/export_order_items.py            # write + summary
    python scripts/export_order_items.py --list main  # also print one category
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from app.categorize import (  # noqa: E402
    categorize,
    load_overrides,
    macro_suspect,
    variant_group,
)

DB = ROOT / "data" / "main_database.db"
OUT = ROOT / "frontend" / "public" / "data" / "order_items.json"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--list", metavar="CATEGORY", help="print items in a category")
    args = parser.parse_args()

    conn = sqlite3.connect(DB)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        """
        SELECT
            f.food_name,
            f.size,
            f.kcal_in_portion  AS kcal,
            f.protein_in_portion AS protein,
            f.fats_in_portion  AS fats,
            f.carbs_in_portion AS carbs,
            r.name             AS restaurant_name,
            f.obsolete         AS outdated,
            f.estimated        AS estimated
        FROM food f
        JOIN restaurant r ON f.restaurant_id = r.id
        ORDER BY r.name, f.food_name, f.size
        """
    ).fetchall()
    conn.close()

    overrides = load_overrides()
    data = []
    for r in rows:
        item = dict(r)
        item["outdated"] = bool(item["outdated"])
        item["estimated"] = bool(item["estimated"])
        item["category"] = categorize(
            item["restaurant_name"], item["food_name"], overrides, item["size"]
        )
        item["variant_group"] = variant_group(item["food_name"])
        item["macro_suspect"] = macro_suspect(
            item["kcal"], item["protein"], item["carbs"], item["fats"]
        )
        data.append(item)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

    counts = Counter(d["category"] for d in data)
    n_out = sum(d["outdated"] for d in data)
    print(f"Exported {len(data)} items ({n_out} outdated) → {OUT.relative_to(ROOT)}")
    print("Categories: " + ", ".join(f"{k}={v}" for k, v in counts.most_common()))
    used = {
        (d["restaurant_name"], d["food_name"].strip(), (d["size"] or "").strip())
        for d in data
    }
    used |= {(r, n, "") for r, n, _ in used}  # a size-less override hits any size
    stale = sorted(k for k in overrides if k not in used)
    if stale:
        print(f"Overrides matching no item ({len(stale)}):")
        for rest, name, size in stale:
            print(f"  {rest} | {name}" + (f" | {size}" if size else ""))

    suspects = [d for d in data if d["macro_suspect"]]
    print(f"Macro-suspect items skipped by the solver: {len(suspects)}")
    for d in suspects:
        print(
            f"  {d['restaurant_name']} | {d['food_name']} | {d['kcal']} kcal "
            f"P{d['protein']} C{d['carbs']} F{d['fats']}"
        )

    if args.list:
        for d in data:
            if d["category"] == args.list:
                print(f"  [{d['restaurant_name']}] {d['food_name']} ({d['kcal']})")


if __name__ == "__main__":
    main()

"""Export the SQLite database to a static JSON file for the frontend."""

import json
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "data" / "main_database.db"
OUT = ROOT / "frontend" / "public" / "data" / "foods.json"
CHAINS_OUT = ROOT / "frontend" / "public" / "data" / "chains.json"


def main() -> None:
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
        ORDER BY r.name, f.food_name
        """
    ).fetchall()
    chains = [
        dict(r)
        for r in conn.execute(
            """
            SELECT name, data_as_of, macro_table_link AS source
            FROM restaurant
            ORDER BY name
            """
        ).fetchall()
    ]
    conn.close()

    # `outdated`: no longer in the chain's current source; hidden by default in the UI.
    # `estimated`: protein/fat are our estimates, not the chain's (badged in the UI).
    data = [
        {**dict(r), "outdated": bool(r["outdated"]), "estimated": bool(r["estimated"])}
        for r in rows
    ]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        json.dumps(data, ensure_ascii=False),
        encoding="utf-8",
    )
    # Per-chain "data as of" date and source link, shown in the UI.
    CHAINS_OUT.write_text(json.dumps(chains, ensure_ascii=False), encoding="utf-8")
    n_out = sum(d["outdated"] for d in data)
    print(f"Exported {len(data)} foods ({n_out} outdated) → {OUT}")


if __name__ == "__main__":
    main()

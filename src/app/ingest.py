import csv
from pathlib import Path

from sqlmodel import Session, delete

from app.db import (
    get_update_create_food,
    get_update_create_restaurant,
    list_restaurants,
)
from app.models import Food

root = Path(__file__).resolve().parents[2]
sources = Path(root / "data" / "sources.csv").resolve()
foods = Path(root / "data" / "macros.csv").resolve()


def import_restaurants(session: Session) -> None:
    with open(sources) as src:
        src_reader = csv.DictReader(src)
        for dic in src_reader:
            get_update_create_restaurant(
                session=session,
                name=dic["Name"],
                macro_table_link=dic["Macro table link"],
                macro_table_format=dic["Macro table format"],
                notes=dic["Notes"],
                menu_link=dic["Menu"],
                data_as_of=(dic.get("Data as of") or "").strip(),
            )


def import_foods(session: Session):
    # Replace-all from CSV so removed/renamed items do not linger in SQLite.
    session.exec(delete(Food))

    restaurants = list_restaurants(session)
    restaurant_ids = {r.name: rid for r in restaurants if (rid := r.id) is not None}

    with open(foods) as f:
        food_reader = csv.DictReader(f)
        for dic in food_reader:
            res_id = restaurant_ids[dic["restaurant_name"]]
            get_update_create_food(
                session=session,
                food_name=dic["food_name"],
                size=dic["size"] or None,
                restaurant_id=res_id,
                kcal=float(dic["kcal"]),
                protein=float(dic["protein"]),
                fats=float(dic["fats"]),
                carbs=float(dic["carbs"]),
                obsolete=(dic.get("outdated") or "").strip() == "1",
                estimated=(dic.get("estimated") or "").strip() == "1",
            )

from pathlib import Path

import pytest

from app.categorize import (
    categorize,
    categorize_by_rules,
    load_overrides,
    macro_suspect,
    variant_group,
)


@pytest.mark.parametrize(
    ("restaurant", "name", "expected"),
    [
        ("McDonald's", "WieśMac® Podwójny", "main"),
        ("Burger King", "Cheester Beef King Double Burger", "main"),
        ("McDonald's", "Jalapeño Burger", "main"),
        ("Popeye's", "Kanapka Coleslaw Chicken Sandwich Classic", "main"),
        ("Popeye's", "3 Nuggetsy z kurczaka z sosem Bold BBQ/ 3 pc's", "main"),
        ("LUCA", "LUCA sandwich with chicken (spicy sauce)", "main"),
        (
            "Taco Bell",
            "Chrupiące polędwiczki z kurczaka (3szt.) z kremowym sosem jalapeno",
            "main",
        ),
        ("KFC", "Poke Bowl California Sun z ryżem i bites", "main"),
        ("Sushi Corner", "Sos sojowy", "sauce"),
        ("Salad Story", "Dressing Vinaigrette (powiększony / larger portion)", "sauce"),
        ("Burger King", "Chipotle DIP", "sauce"),
        ("Pasibus", "Extra grillowany boczek", "extra"),
        ("Pasibus", "Extra wołowina", "extra"),
        ("KFC", "Sos Extra Spicy ( Carolina sauce)", "sauce"),
        ("Pizza Hut", "Czosnkowy cups", "sauce"),
        ("KFC", "Pepsi MAX Wielka Dolewka XL / Pepsi MAX Refill XL", "drink"),
        ("Burger King", "Cappuccino 200ML", "drink"),
        ("Salad Story", "Lemoniada Z Truskawkami / Strawberry Lemonade", "drink"),
        ("Pasibus", "Średnie Frytki", "side"),
        ("Subway", "Waffle Fries (120g)", "side"),
        ("Sushi Corner", "Edamame", "side"),
        ("McDonald's", "McFlurry® KitKat® z polewą karmelową", "dessert"),
        ("KFC", "Pancakes (2 szt.) z sosem truskawkowym", "dessert"),
        ("Sushi Corner", "Mochi yuzu", "dessert"),
        ("Pizza Hut", "Hot Chocolate Cookie", "dessert"),
        ("Sushi Corner", "Lunch Set 1", "set"),
        (
            "Popeye's",
            "Zestaw 3 polędwiczek z kurczaka Mild/Hot / 3 Mild Hot Tenders",
            "set",
        ),
    ],
)
def test_categorize_rules(restaurant: str, name: str, expected: str) -> None:
    assert categorize_by_rules(restaurant, name) == expected


def test_overrides_win_over_rules(tmp_path: Path) -> None:
    csv_path = tmp_path / "overrides.csv"
    csv_path.write_text(
        "restaurant_name,food_name,category\n"
        'KFC,"Kubełek Frytek/ French fries bucket",side\n',
        encoding="utf-8",
    )
    overrides = load_overrides(csv_path)
    name = "Kubełek Frytek/ French fries bucket"
    assert categorize_by_rules("KFC", name) == "set"
    assert categorize("KFC", name, overrides) == "side"


def test_overrides_reject_unknown_category(tmp_path: Path) -> None:
    csv_path = tmp_path / "overrides.csv"
    csv_path.write_text(
        "restaurant_name,food_name,category\nKFC,X,lunch\n", encoding="utf-8"
    )
    with pytest.raises(ValueError, match="unknown category"):
        load_overrides(csv_path)


def test_repo_overrides_are_valid() -> None:
    assert load_overrides()  # parses, every category known


@pytest.mark.parametrize(
    "names",
    [
        ["Ham Sub", "Ham Sub"],  # Subway: size lives in the size column
        [
            "Cezar / Caesar",
            "Cezar / Caesar (powiększona / larger portion)",
        ],
        [
            "Dressing Teriyaki",
            "Dressing Teriyaki (powiększony / larger portion)",
        ],
        ["Gyoza kurczak 3 szt.", "Gyoza kurczak 6 szt."],
        ["Chicken Bites (4)", "Chicken Bites (8)", "Chicken Bites (12)"],
        [
            "4 Chicken NUGGETS/ 4 Chicken Nuggets",
            "20 Chicken NUGGETS/ 20 Chicken Nuggets",
        ],
        ["Małe FRYTKI/ Small Fries", "Średnie FRYTKI/ Medium Fries"],
        ["Crispy fries - Duże", "Crispy fries - Małe"],
        ["Sprite Duży", "Sprite Mały"],
        ["Bubble Tea Pink Grapefruit 180 ml", "Bubble Tea Pink Grapefruit 500 ml"],
    ],
)
def test_variant_group_merges_sizes(names: list[str]) -> None:
    assert len({variant_group(n) for n in names}) == 1


def test_variant_group_keeps_distinct_dishes_apart() -> None:
    assert variant_group("Chicken Teriyaki Sub") != variant_group("Turkey Breast Sub")
    assert variant_group("Frytki") != variant_group("Frytki Zakręcone")


def test_macro_suspect() -> None:
    assert not macro_suspect(0, 0, 0, 0)  # black coffee, water
    assert macro_suspect(466, 0, 55, 0)  # Pan Precel OCR rows: protein/fat lost
    assert not macro_suspect(441, 31, 43, 16)  # Subway BBQ Chicken & Bacon
    assert not macro_suspect(18, 0, 4, 0)  # tiny values: not judged


def test_coffee_chain_drinks_and_savoury_croissants():
    from app.categorize import categorize

    assert categorize("Starbucks", "Cool Lime Starbucks Refresha™") == "drink"
    assert categorize("Starbucks", "Caramel Frappuccino®") == "drink"
    assert categorize("Starbucks", "Croissant Szynka&Gouda") == "main"
    assert categorize("Starbucks", "Croissant maślany") == "dessert"
    assert categorize("Costa Coffee", "Croissant z szynką i serem") == "main"
    assert categorize("Costa Coffee", "Flat black") == "drink"


def test_size_specific_override(tmp_path: Path) -> None:
    csv_path = tmp_path / "overrides.csv"
    csv_path.write_text(
        "restaurant_name,food_name,size,category\nMAX Burgers,Tatarski,40 g,sauce\n",
        encoding="utf-8",
    )
    overrides = load_overrides(csv_path)
    assert categorize("MAX Burgers", "Tatarski", overrides, "40 g") == "sauce"
    assert categorize("MAX Burgers", "Tatarski", overrides, "202 g") == "main"


def test_pan_precel_categories() -> None:
    assert categorize("Pan Precel", "Z solą") == "snack"
    assert categorize("Pan Precel", "Kinder") == "dessert"
    assert categorize("Pan Precel", "Z miodem i orzechami") == "dessert"
    assert categorize("Pan Precel", "Kurczak musztardowo-miodowy") == "main"
    assert categorize("Pan Precel", "Drwal") == "main"


def test_zero_kcal_drinks_not_suspect() -> None:
    assert not macro_suspect(0, 0, 0, 0)
    assert macro_suspect(0, 10, 20, 5)

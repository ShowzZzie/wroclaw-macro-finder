from app.estimates import apply_estimates, estimate_protein_fat, filling_kind
from app.macro_schema import FoodRow


def test_plain_pretzel_matches_reference() -> None:
    # JK's reference: plain saltless pretzel ≈ 9 g protein, 3 g fat.
    assert estimate_protein_fat("Bez posypki", 265, 52) == (9.0, 3.0)


def test_estimates_are_kcal_consistent() -> None:
    for name, kcal, carbs in [
        ("Drwal", 438, 54),
        ("Kinder", 544, 79),
        ("Z makiem", 318, 55),
        ("Wykwintny", 512, 59),
        ("Borówka", 328, 67),
    ]:
        p, f = estimate_protein_fat(name, kcal, carbs)
        assert abs(4 * p + 9 * f + 4 * carbs - kcal) / kcal < 0.05, name


def test_filling_kind() -> None:
    assert filling_kind("Kinder") == "sweet"
    assert filling_kind("Z cynamonem") == "sweet"
    assert filling_kind("Kurczak na słodko") == "savoury"
    assert filling_kind("Mix nasion") == "seeds"
    assert filling_kind("Salami hot") == "savoury"


def test_apply_estimates_only_touches_estimated_chains() -> None:
    row = FoodRow(
        restaurant_name="KFC", food_name="X", kcal=100, protein=0, fats=0, carbs=25
    )
    assert apply_estimates("KFC", [row]) == [row]
    pp = row.model_copy(update={"restaurant_name": "Pan Precel"})
    (out,) = apply_estimates("Pan Precel", [pp])
    assert out.protein > 0 and out.fats > 0

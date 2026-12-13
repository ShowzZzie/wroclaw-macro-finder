from app.macro_extract.pdf_tables import (
    _portion_columns,
    _sushi_corner_lines,
    atwater_ok,
    parse_number,
    reconcile_kcal,
)


def test_parse_number_handles_polish_formats():
    assert parse_number("1 219") == 1219.0
    assert parse_number("19,85") == 19.85
    assert parse_number("-") is None
    assert parse_number(None) is None


def test_atwater_accepts_normal_label_drift():
    # Whopper: 626 kcal, P 27, F 35, C 53 → 635 estimated.
    assert atwater_ok(626, 27, 35, 53)


def test_atwater_counts_fibre_at_two_kcal_per_gram():
    # 4·10 + 4·30 + 9·5 = 205; with 20 g fibre the label says ~245.
    assert not atwater_ok(290, 10, 5, 30)
    assert atwater_ok(290, 10, 5, 30, fibre=20)


def test_reconcile_drops_contradicting_rows():
    # Pizza Hut wings: 2478 kcal but 0 g of every macro.
    assert reconcile_kcal(2477.6, 0, 0, 0.8) is None


def test_reconcile_fixes_swapped_kj_kcal_cells_only_with_evidence():
    # Burger King Krispper Tenders: kJ cell 244, kcal cell 1020.
    assert reconcile_kcal(1020, 17, 12, 17, kj=244) == 244
    # Without a kJ cell proving the swap, the row is dropped.
    assert reconcile_kcal(1020, 17, 12, 17) is None
    # Small items must not be "fixed" by coincidence.
    assert reconcile_kcal(43, 0.3, 0.3, 1.0) is None


def test_estimated_rows_pass_validation():
    from app.estimates import apply_estimates
    from app.extract_macros import validate_rows
    from app.macro_schema import FoodRow

    bad = FoodRow(
        restaurant_name="Pan Precel",
        food_name="Amerykański",
        kcal=466,
        protein=0,
        fats=0,
        carbs=55,
    )
    # Zero protein/fat contradicts the kcal, so the raw row is dropped...
    assert validate_rows("Pan Precel", [bad]) == []
    # ...but once protein/fat are estimated it is consistent and kept.
    (est,) = validate_rows("Pan Precel", apply_estimates("Pan Precel", [bad]))
    assert est.protein > 0 and est.fats > 0


def test_portion_columns_found_in_rotated_headers():
    # KFC 11/2026 prints the sub-headers rotated; pdfplumber reads them reversed.
    sub = ["", None]
    for _ in range(8):
        sub += ["g 001", "/ajcrop noitrop", "/]%[ ]%[\n*SWR *IR"]
    table = [[None] * len(sub), ["title"] + [None] * (len(sub) - 1), sub]
    found = _portion_columns(table)
    assert found is not None
    header_idx, cols = found
    assert header_idx == 2
    assert cols[:2] == [3, 6]
    assert len(cols) == 8


def test_sushi_corner_splits_rows_merged_into_first_cell():
    # pdfplumber folds some Sushi Corner rows into cell 0, one item per line.
    merged = ["Filadelfia 185 333 13 3 40 6 14 0,1\nKrab 195 324 8 1 54 11 8 1,9"]
    merged += [None] * 8
    lines = _sushi_corner_lines(merged)
    assert lines[0] == ["Filadelfia", "185", "333", "13", "3", "40", "6", "14", "0,1"]
    assert lines[1][0] == "Krab"
    # Normal rows pass through untouched.
    row = ["Akari", "591", "1209", "40", "7", "164", "35", "44", "1,4"]
    assert _sushi_corner_lines(row) == [row]


def test_starbucks_keeps_only_default_milk_variant():
    from app.macro_extract.pdf_tables import _sbx_drink_name

    assert _sbx_drink_name("Caffe Latte - z mlekiem 1,5% tł.") == "Caffe Latte"
    assert _sbx_drink_name("Iced Mocha -z mlekiem 1,5% tł.") == "Iced Mocha"
    assert _sbx_drink_name("Java Chip Frappuccino® - mleko 1,5% tł.") == (
        "Java Chip Frappuccino®"
    )
    assert _sbx_drink_name("Caffe Latte - z mlekiem 3,2% tł.") is None
    assert _sbx_drink_name("Mocha - z napojem owsianym") is None
    assert _sbx_drink_name("Cold Brew") == "Cold Brew"


def test_split_stacked_cells_moves_second_value_down():
    from app.macro_extract.pdf_tables import _split_stacked_cells

    table = [
        [None, None, "Grande", "1187\n1497", "283\n357"],
        [None, None, "Venti", None, None],
    ]
    out = _split_stacked_cells(table)
    assert out[0][3:] == ["1187", "283"]
    assert out[1][3:] == ["1497", "357"]

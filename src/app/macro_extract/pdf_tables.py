"""Deterministic parsers for chains that publish text-based (non-scanned) PDF tables.

Every parser reads the per-portion ("porcja") columns straight from the PDF's ruled
table via ``pdfplumber``. Columns are located from the header row, not hard-coded
indices, because the same document can contain tables with different column counts.

Rows are dropped when the per-portion numbers fail a basic Atwater sanity check
(``kcal ≈ 4·protein + 4·carbs + 9·fat + 2·fibre``) so a misaligned row never reaches
the CSV. Every drop is printed, so it is visible in the extraction log.
"""

from __future__ import annotations

import io
import re
from collections import Counter
from typing import Any, Callable, Iterable, Sequence

from app.macro_schema import FoodRow

# Order of nutrient groups as they appear left-to-right in each chain's table.
WEIGHT, SODIUM = "weight", "sodium"
KJ, KCAL, FAT, SAT, CARBS, SUGAR, FIBRE, PROTEIN, SALT = (
    "kj",
    "kcal",
    "fat",
    "sat",
    "carbs",
    "sugar",
    "fibre",
    "protein",
    "salt",
)
ORDER_8 = (KJ, KCAL, FAT, SAT, CARBS, SUGAR, PROTEIN, SALT)
ORDER_MCD = (KJ, KCAL, FAT, SAT, CARBS, SUGAR, FIBRE, PROTEIN, SALT)
ORDER_TACO_BELL = (
    WEIGHT,
    KJ,
    KCAL,
    FAT,
    SAT,
    SODIUM,
    SALT,
    CARBS,
    SUGAR,
    FIBRE,
    PROTEIN,
)

_NUM_RE = re.compile(r"^-?\d+(?:[.,]\d+)?$")

# Ligature glyphs that some PDF exports drop or remap ("ti" → "H", "tt" → "P", …).
_GLYPH_FIXES: tuple[tuple[str, str], ...] = (
    ("DrumsHck", "Drumstick"),
    ("BuPer", "Butter"),
    ("LaPe", "Latte"),
    ("PaPy", "Patty"),
    ("BoPle", "Bottle"),
    ("addiHon", "addition"),
    ("Addi,on", "Addition"),
    ("Mocchca", "Moccha"),
)


def parse_number(raw: Any) -> float | None:
    """Parse ``'1 219'``, ``'19,85'``, ``'4.9'``; return None for blanks and dashes."""
    if raw is None:
        return None
    s = str(raw).replace("\n", " ").strip()
    s = re.sub(r"(?<=\d)\s+(?=\d{3}\b)", "", s)  # thousands separators
    s = s.replace(" ", "")
    if not _NUM_RE.match(s):
        return None
    return float(s.replace(",", "."))


def clean_name(raw: str) -> str:
    s = " ".join(raw.replace("\n", " ").split())
    for bad, good in _GLYPH_FIXES:
        s = s.replace(bad, good)
    return s.strip(" *")


KJ_PER_KCAL = 4.184


def atwater_estimate(
    protein: float, fats: float, carbs: float, fibre: float | None = None
) -> float:
    """Energy implied by the macros, using EU label factors (fibre = 2 kcal/g)."""
    return 4 * protein + 4 * carbs + 9 * fats + 2 * (fibre or 0.0)


def atwater_ok(
    kcal: float,
    protein: float,
    fats: float,
    carbs: float,
    fibre: float | None = None,
) -> bool:
    """True when the macros plausibly explain the stated energy.

    Generous tolerance (25 % or 30 kcal): polyols, organic acids, alcohol in
    sauces and rounding of each macro make real labels drift by 10-20 %, and
    fibre is counted when the table lists it. A column misread (fat↔protein,
    per-100 g vs portion) or a typo usually lands far outside this band.
    """
    est = atwater_estimate(protein, fats, carbs, fibre)
    return abs(est - kcal) <= max(30.0, 0.25 * max(kcal, est))


def reconcile_kcal(
    kcal: float,
    protein: float,
    fats: float,
    carbs: float,
    fibre: float | None = None,
    *,
    kj: float | None = None,
    label: str = "",
) -> float | None:
    """Return the kcal to store, or None to drop a self-contradicting row.

    Some rows swap the kJ and kcal cells (Burger King's Krispper Tenders print
    ``244 | 1020`` under ``kJ | kcal``). That is only corrected when the row's
    own kJ cell proves it: kcal cell ≈ 4.184 × kJ cell, and the kJ cell then
    agrees with the macros.
    """
    if atwater_ok(kcal, protein, fats, carbs, fibre):
        return kcal
    est = atwater_estimate(protein, fats, carbs, fibre)
    if (
        kj is not None
        and kj > 0
        and abs(kcal - kj * KJ_PER_KCAL) <= max(5.0, 0.02 * kcal)
        and atwater_ok(kj, protein, fats, carbs, fibre)
    ):
        print(f"  fix (kJ/kcal cells swapped): {label} {kcal:g} → {kj:g} kcal")
        return kj
    print(f"  drop (kcal≠macros in source): {label} {kcal:g} kcal vs ~{est:.0f}")
    return None


def _portion_columns(table: Sequence[Sequence[Any]]) -> tuple[int, list[int]] | None:
    """Find the header row and the indices of its per-portion columns."""

    def is_portion(cell: Any) -> bool:
        s = str(cell).replace("\n", "").lower()
        # Rotated header cells come out reversed ("/ajcrop noitrop" in KFC 11/2026).
        return "porc" in s or "porc" in s[::-1]

    for i, row in enumerate(table[:8]):
        cols = [j for j, cell in enumerate(row) if cell and is_portion(cell)]
        if len(cols) >= 4:
            return i, cols
    return None


def _open_pdf(pdf: bytes) -> Any:
    import pdfplumber  # noqa: PLC0415 — optional [extract] dependency

    return pdfplumber.open(io.BytesIO(pdf))


def _iter_tables(pdf: bytes) -> Iterable[list[list[Any]]]:
    with _open_pdf(pdf) as doc:
        for page in doc.pages:
            yield from page.extract_tables()


def parse_portion_tables(
    pdf: bytes,
    *,
    restaurant_name: str,
    order: Sequence[str],
    weight_col: int | None = None,
    name_col: int = 0,
    name_for: Callable[[str, str], str] | None = None,
) -> list[FoodRow]:
    """Generic parser for tables with ``100 g | porcja`` column pairs.

    ``order`` lists the nutrient groups left-to-right; the n-th per-portion column
    belongs to ``order[n]``. ``name_for(name, section)`` can rename items using the
    most recent section heading row (a row with a name and no numbers).
    """
    rows: list[FoodRow] = []
    sections: list[str] = []
    for table in _iter_tables(pdf):
        found = _portion_columns(table)
        if not found:
            continue
        header_idx, portion_cols = found
        if len(portion_cols) < len(order):
            continue
        col = dict(zip(order, portion_cols))
        section = ""
        for raw in table[header_idx + 1 :]:
            name = clean_name(str(raw[name_col] or raw[0] or ""))
            vals = {
                k: parse_number(raw[c]) if c < len(raw) else None
                for k, c in col.items()
            }
            if not name:
                continue
            if vals[KCAL] is None:
                section = name
                continue
            kcal, protein, fats, carbs = (
                vals[KCAL],
                vals[PROTEIN],
                vals[FAT],
                vals[CARBS],
            )
            if kcal is None or protein is None or fats is None or carbs is None:
                continue
            if kcal == 0 and (protein or fats or carbs):
                continue  # placeholder row with missing data
            fixed = reconcile_kcal(
                kcal,
                protein,
                fats,
                carbs,
                vals.get(FIBRE),
                kj=vals.get(KJ),
                label=name,
            )
            if fixed is None:
                continue
            kcal = fixed
            size = None
            if vals.get(WEIGHT):
                size = f"{vals[WEIGHT]:g} g"
            elif weight_col is not None and weight_col < len(raw):
                w = str(raw[weight_col] or "").replace("\n", " ").strip()
                wnum = parse_number(re.sub(r"\s*(g|ml)$", "", w))
                if wnum:
                    unit = "ml" if w.endswith("ml") else "g"
                    size = f"{wnum:g} {unit}"
            final = name_for(name, section) if name_for else name
            rows.append(
                FoodRow(
                    restaurant_name=restaurant_name,
                    food_name=final,
                    size=size,
                    kcal=kcal,
                    protein=protein,
                    fats=fats,
                    carbs=carbs,
                )
            )
            sections.append(section)
    return _disambiguate(rows, sections)


def _disambiguate(rows: list[FoodRow], sections: list[str]) -> list[FoodRow]:
    """Same name+size twice (e.g. McD cone vs cup sundaes): tag with the section;
    exact duplicates (KFC repeats some rows across pages) are dropped."""
    out: list[FoodRow] = []
    seen: set[tuple] = set()
    counts = Counter((r.food_name, r.size) for r in rows)
    for r, sec in zip(rows, sections):
        key = (r.food_name, r.size, r.kcal, r.protein, r.fats, r.carbs)
        if key in seen:
            continue
        seen.add(key)
        if counts[(r.food_name, r.size)] > 1 and sec and not r.size:
            r = r.model_copy(update={"size": sec.rstrip(":").strip()})
        out.append(r)
    return out


# --- chain-specific entry points -------------------------------------------------


def _kfc_name(name: str, section: str) -> str:
    low = section.lower()
    if "kentucky" in low and "kurczak" in low:
        return f"{name.split('/')[0].strip()} (Kentucky)"
    if ("hot&spicy" in low or "hot & spicy" in low) and "kurczak" in low:
        return f"{name.split('/')[0].strip()} (Hot&Spicy)"
    return name


def parse_kfc_pdf(pdf: bytes, restaurant_name: str = "KFC") -> list[FoodRow]:
    return parse_portion_tables(
        pdf,
        restaurant_name=restaurant_name,
        order=ORDER_8,
        weight_col=1,
        name_for=_kfc_name,
    )


def parse_mcdonalds_pdf(
    pdf: bytes, restaurant_name: str = "McDonald's"
) -> list[FoodRow]:
    return parse_portion_tables(pdf, restaurant_name=restaurant_name, order=ORDER_MCD)


def parse_popeyes_pdf(pdf: bytes, restaurant_name: str = "Popeye's") -> list[FoodRow]:
    return parse_portion_tables(
        pdf, restaurant_name=restaurant_name, order=ORDER_8, weight_col=1
    )


def parse_pizza_hut_pdf(
    pdf: bytes, restaurant_name: str = "Pizza Hut"
) -> list[FoodRow]:
    """Pizza Hut lists per-100 g values plus a minimum portion mass for most
    non-pizza items. Per-portion columns are sparsely filled and drift, so compute
    portion values from per-100 g × mass. Items without a mass (all full-size
    pizzas) are skipped: the separate GRAMATURY sheet only gives dough weight.
    """
    rows: list[FoodRow] = []
    sections: list[str] = []
    for table in _iter_tables(pdf):
        if not table or len(table[0]) < 20:
            continue
        section = ""
        for raw in table:
            name = clean_name(str(raw[0] or ""))
            if not name or name.lower().startswith("wartości odżywcze"):
                continue
            mass = parse_number(raw[1])
            kcal100 = parse_number(raw[4])
            fat100 = parse_number(raw[7])
            carb100 = parse_number(raw[13])
            prot100 = parse_number(raw[19])
            if kcal100 is None:
                if _is_heading(name):
                    section = name
                continue
            if not mass or None in (fat100, carb100, prot100):
                continue
            assert fat100 is not None and carb100 is not None and prot100 is not None
            f = mass / 100.0
            kcal, protein, fats, carbs = (
                round(kcal100 * f, 1),
                round(prot100 * f, 1),
                round(fat100 * f, 1),
                round(carb100 * f, 1),
            )
            fixed = reconcile_kcal(kcal, protein, fats, carbs, label=name)
            if fixed is None:
                continue
            kcal = fixed
            rows.append(
                FoodRow(
                    restaurant_name=restaurant_name,
                    food_name=_pizza_hut_name(name, section),
                    size=f"{mass:g} g",
                    kcal=kcal,
                    protein=protein,
                    fats=fats,
                    carbs=carbs,
                )
            )
            sections.append(section)
    return _disambiguate(rows, sections)


def _is_heading(name: str) -> bool:
    letters = [c for c in name if c.isalpha()]
    return bool(letters) and all(c.isupper() for c in letters)


def _decap(name: str) -> str:
    """'DOUBLE WHOPPER' -> 'Double Whopper'; short tokens (BBQ, XXL) stay upper."""
    if not _is_heading(name):
        return name
    return " ".join(
        w.capitalize() if w.isalpha() and len(w) > 3 else w for w in name.split()
    )


def _pizza_hut_name(name: str, section: str) -> str:
    name = _decap(name)
    sec = section.upper()
    for key, prefix in (("ZAPIEKARON", "Zapiekaron"), ("MELTS", "Melts")):
        if key in sec and not name.lower().startswith(prefix.lower()):
            return f"{prefix} {name}"
    return name


def parse_burger_king_pdf(
    pdf: bytes, restaurant_name: str = "Burger King"
) -> list[FoodRow]:
    # Same template as Popeye's (both RBI brands in Poland).
    return parse_portion_tables(
        pdf,
        restaurant_name=restaurant_name,
        order=ORDER_8,
        weight_col=1,
        name_for=lambda name, _section: _decap(name),
    )


def parse_taco_bell_pdf(
    pdf: bytes, restaurant_name: str = "Taco Bell"
) -> list[FoodRow]:
    # Column 0 is the English recipe name, column 1 the Polish one.
    return parse_portion_tables(
        pdf, restaurant_name=restaurant_name, order=ORDER_TACO_BELL, name_col=1
    )


def _sushi_corner_lines(raw: Sequence[Any]) -> list[list[Any]]:
    """Rows pdfplumber merged into the first cell (``'Krab 195 324 8 …'``, one
    item per line, other cells empty) are split back into one cell per column."""
    if any(c not in (None, "") for c in raw[1:]):
        return [list(raw)]
    out: list[list[Any]] = []
    for line in str(raw[0] or "").splitlines():
        m = re.match(r"^(.*?\D)\s+((?:-?\d+(?:,\d+)?\s*){%d})$" % (len(raw) - 1), line)
        if m:
            out.append([m.group(1), *m.group(2).split()])
    return out


def parse_sushi_corner_pdf(
    pdf: bytes, restaurant_name: str = "Sushi Corner"
) -> list[FoodRow]:
    """Sushi Corner's ``makro`` sheet: one portion column per nutrient, no kJ.

    Each table starts with a header row whose first cell is the section name
    (``ZESTAWY SUSHI``, ``HOSOMAKI`` …) followed by ``waga (g) | kcal | tłuszcze
    (g) | …``. Columns are located by their header text. ``size`` stays empty
    for dishes (the merge key is the name); condiments keep the 30 g / 30 ml
    printed in their name as size, and names that repeat across sections
    (``Ebi`` nigiri vs hosomaki) get the section as their size.
    """
    keys = {
        KCAL: lambda h: h == "kcal",
        FAT: lambda h: h.startswith("tłuszcze") and "nasycone" not in h,
        CARBS: lambda h: h.startswith("węglowodany"),
        PROTEIN: lambda h: h.startswith("białko"),
    }
    rows: list[FoodRow] = []
    sections: list[str] = []
    col: dict[str, int] = {}
    section = ""
    for table in _iter_tables(pdf):
        for raw in table:
            cells = [" ".join(str(c or "").split()).lower() for c in raw]
            found = {
                k: j
                for k, test in keys.items()
                for j, h in enumerate(cells)
                if j > 0 and test(h)
            }
            if len(found) == len(keys):
                col = found
                section = clean_name(str(raw[0] or "")).title()
                continue
            if not col:
                continue
            for line_cells in _sushi_corner_lines(raw):
                # Condiments print their 30 g / 30 ml portion in the name: it moves
                # to size. "Box Karaage 300g" (3 digits) keeps it in the name.
                name = clean_name(str(line_cells[0] or ""))
                size = None
                m = re.match(r"^(.*\S)\s+([1-4]?\d)\s*(g|ml)$", name)
                if m:
                    name, size = m.group(1), f"{m.group(2)} {m.group(3)}"
                vals = {
                    k: parse_number(line_cells[c]) if c < len(line_cells) else None
                    for k, c in col.items()
                }
                kcal_raw, protein, fats, carbs = (
                    vals[KCAL],
                    vals[PROTEIN],
                    vals[FAT],
                    vals[CARBS],
                )
                if (
                    not name
                    or kcal_raw is None
                    or protein is None
                    or fats is None
                    or carbs is None
                ):
                    continue
                kcal = reconcile_kcal(kcal_raw, protein, fats, carbs, label=name)
                if kcal is None:
                    continue
                rows.append(
                    FoodRow(
                        restaurant_name=restaurant_name,
                        food_name=name,
                        size=size,
                        kcal=kcal,
                        protein=protein,
                        fats=fats,
                        carbs=carbs,
                    )
                )
                sections.append(section)
    return _disambiguate(rows, sections)


PARSERS: dict[str, Callable[[bytes], list[FoodRow]]] = {
    "KFC": parse_kfc_pdf,
    "McDonald's": parse_mcdonalds_pdf,
    "Popeye's": parse_popeyes_pdf,
    "Pizza Hut": parse_pizza_hut_pdf,
    "Taco Bell": parse_taco_bell_pdf,
    "Burger King": parse_burger_king_pdf,
    "Sushi Corner": parse_sushi_corner_pdf,
}

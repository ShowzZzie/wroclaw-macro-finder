"""Local PDF extraction (install `pdfplumber` via `pip install '.[extract]'`).

Chains whose PDFs have a text layer and ruled tables are parsed deterministically in
``app.macro_extract.pdf_tables``. Scanned PDFs (no text layer) return no rows here;
those go through the human-approved ``app.llm_fallback``.
"""

from __future__ import annotations

from pathlib import Path

from app.macro_schema import FoodRow


def pdf_bytes_to_food_rows(pdf: bytes, *, restaurant_name: str) -> list[FoodRow]:
    try:
        import pdfplumber  # noqa: F401, PLC0415  # pylint: disable=unused-import
    except ImportError:
        return []
    from app.macro_extract.pdf_tables import PARSERS  # noqa: PLC0415

    parser = PARSERS.get(restaurant_name)
    if parser is None:
        return []
    return parser(pdf)


def try_pdf_local_file(path: Path, restaurant_name: str) -> list[FoodRow]:
    if not path.is_file():
        return []
    raw = path.read_bytes()
    return pdf_bytes_to_food_rows(raw, restaurant_name=restaurant_name)

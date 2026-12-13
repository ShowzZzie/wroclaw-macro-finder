import csv
import json
from pathlib import Path
from typing import Any

import pytest

from app import auto_refresh
from app.auto_refresh import (
    FALLBACK_MARKER,
    Outcome,
    render_issue,
    triage,
    validate,
)
from app.macro_schema import FoodRow


def _row(name: str, kcal: float = 400, p: float = 20, f: float = 16, c: float = 44):
    return FoodRow(
        restaurant_name="KFC",
        food_name=name,
        size=None,
        kcal=kcal,
        protein=p,
        fats=f,
        carbs=c,
    )


def _existing(names: list[str], chain: str = "KFC") -> list[dict[str, str]]:
    return [
        {
            "restaurant_name": chain,
            "food_name": n,
            "size": "",
            "kcal": "400.0",
            "protein": "20.0",
            "fats": "16.0",
            "carbs": "44.0",
            "outdated": "",
            "estimated": "",
        }
        for n in names
    ]


NAMES = [f"Item {i}" for i in range(10)]


def test_validate_passes_clean_refresh() -> None:
    rows = [_row(n) for n in NAMES]
    assert validate("KFC", rows, len(rows), _existing(NAMES)) == []


def test_validate_empty() -> None:
    assert validate("KFC", [], 0, _existing(NAMES)) == [
        "the extractor returned no rows"
    ]


def test_validate_many_kcal_mismatches_dropped() -> None:
    rows = [_row(n) for n in NAMES[:7]]
    (problem,) = validate("KFC", rows, 10, _existing(NAMES))
    assert "3 of 10 rows had kcal" in problem


def test_validate_count_swing_and_renames() -> None:
    rows = [_row(n) for n in NAMES[:3]]
    problems = validate("KFC", rows, 3, _existing(NAMES))
    assert any("swung from 10 to 3" in p for p in problems)
    assert any("7 of 10 current items would become outdated" in p for p in problems)


def test_validate_zero_rows_and_absurd_values() -> None:
    rows = [_row(n) for n in NAMES[:8]] + [
        _row("Z1", 0, 0, 0, 0),
        _row("Z2", 0, 0, 0, 0),
    ]
    rows.append(_row("Bucket", 9000, 300, 250, 1500))
    problems = validate("KFC", rows, len(rows), _existing(NAMES))
    assert any("all zeros" in p for p in problems)
    assert any("impossible values" in p for p in problems)


def test_validate_new_chain_has_no_count_baseline() -> None:
    assert validate("KFC", [_row("A")], 1, []) == []


def test_triage() -> None:
    def ch(kind: str, detail: str = "x") -> dict[str, Any]:
        return {
            "name": "C",
            "kind": kind,
            "detail": detail,
            "url": "https://c.pl/a.pdf",
        }

    broken = triage("KFC", [ch("broken", "was 200, now 404")])
    assert broken is not None and broken.status == "human"
    lost = triage("KFC", [ch("discovery")])
    assert lost is not None and lost.status == "human"
    scanned = triage("Pasibus", [ch("rotated", "site now links https://p.pl/new.pdf")])
    assert scanned is not None and scanned.status == "fallback"
    assert scanned.url == "https://p.pl/new.pdf"
    assert triage("KFC", [ch("content")]) is None
    assert triage("KFC", [ch("discovery"), ch("content")]) is None


def _write_csv(path: Path, rows: list[dict[str, str]]) -> None:
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


@pytest.fixture
def workspace(tmp_path: Path) -> Path:
    _write_csv(
        tmp_path / "sources.csv",
        [
            {
                "Name": "KFC",
                "Macro table link": "https://kfc.pl/old.pdf",
                "Notes": "",
                "Data as of": "2026-11-23",
            },
            {
                "Name": "MAX Burgers",
                "Macro table link": "https://max.pl/",
                "Notes": "",
                "Data as of": "2026-12-12",
            },
        ],
    )
    _write_csv(
        tmp_path / "macros.csv",
        _existing(NAMES) + _existing(["Burger"], chain="MAX Burgers"),
    )
    return tmp_path


def _refresh(
    ws: Path, monkeypatch: pytest.MonkeyPatch, changes: list[dict[str, Any]], rows: Any
) -> dict[str, Any]:
    def fake_extract(row: dict[str, str]) -> tuple[list[FoodRow], int]:
        out = rows(row)
        return out, len(out)

    monkeypatch.setattr(auto_refresh, "extract_chain", fake_extract)
    monkeypatch.delenv("GITHUB_OUTPUT", raising=False)
    (ws / "changes.json").write_text(json.dumps(changes))
    auto_refresh.main(
        [
            "refresh",
            "--changes", str(ws / "changes.json"),
            "--out", str(ws / "result.json"),
            "--summary", str(ws / "summary.md"),
            "--sources", str(ws / "sources.csv"),
            "--macros", str(ws / "macros.csv"),
            "--today", "2026-12-14",
        ]
    )  # fmt: skip
    result: dict[str, Any] = json.loads((ws / "result.json").read_text())
    return result


def _csv(path: Path) -> list[dict[str, str]]:
    with path.open(newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def test_refresh_rotated_link_updates_rows_and_sources(
    workspace: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[str] = []

    def rows(row: dict[str, str]) -> list[FoodRow]:
        seen.append(row["Macro table link"])
        return [_row(n) for n in NAMES[1:]] + [_row("Item new", 500, 30, 20, 50)]

    changes = [
        {
            "name": "KFC",
            "kind": "rotated",
            "detail": "site now links https://kfc.pl/new.pdf",
        }
    ]
    result = _refresh(workspace, monkeypatch, changes, rows)
    (o,) = result["outcomes"]
    assert seen == ["https://kfc.pl/new.pdf"]
    assert (o["status"], o["added"], o["newly_outdated"]) == ("refreshed", 1, 1)
    kfc = next(r for r in _csv(workspace / "sources.csv") if r["Name"] == "KFC")
    assert kfc["Macro table link"] == "https://kfc.pl/new.pdf"
    assert kfc["Data as of"] == "2026-12-14"
    macros = _csv(workspace / "macros.csv")
    gone = next(r for r in macros if r["food_name"] == "Item 0")
    assert gone["outdated"] == "1"
    assert any(r["restaurant_name"] == "MAX Burgers" for r in macros)


def test_refresh_identical_rows_change_nothing(
    workspace: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    before = (workspace / "macros.csv").read_text()
    sources_before = (workspace / "sources.csv").read_text()
    changes = [{"name": "KFC", "kind": "content", "detail": "content hash changed"}]
    result = _refresh(
        workspace, monkeypatch, changes, lambda _r: [_row(n) for n in NAMES]
    )
    assert result["outcomes"][0]["status"] == "unchanged"
    assert (workspace / "macros.csv").read_text() == before
    assert (workspace / "sources.csv").read_text() == sources_before


def test_refresh_bad_rows_go_to_fallback_and_write_nothing(
    workspace: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    before = (workspace / "macros.csv").read_text()

    def boom(_row: dict[str, str]) -> list[FoodRow]:
        raise ValueError("table layout changed")

    changes = [
        {"name": "KFC", "kind": "content", "detail": "x"},
        {"name": "MAX Burgers", "kind": "content", "detail": "x"},
    ]
    calls = iter([boom, lambda _r: []])

    def rows(row: dict[str, str]) -> list[FoodRow]:
        return next(calls)(row)

    result = _refresh(workspace, monkeypatch, changes, rows)
    statuses = {o["chain"]: (o["status"], o["reason"]) for o in result["outcomes"]}
    assert statuses["KFC"][0] == "fallback"
    assert "table layout changed" in statuses["KFC"][1]
    assert statuses["MAX Burgers"] == ("fallback", "the extractor returned no rows")
    assert (workspace / "macros.csv").read_text() == before


def test_issue_lists_fallback_chains_in_marker() -> None:
    result = {
        "outcomes": [
            vars(Outcome("Pasibus", "fallback", "scan", "https://p.pl/a.pdf")),
            vars(Outcome("Wrap Me!", "human", "link broken", "https://w.pl/")),
            vars(Outcome("KFC", "refreshed")),
        ]
    }
    body = render_issue(result, "## report")
    assert "/approve-llm" in body and "Needs a human" in body
    assert f'<!-- {FALLBACK_MARKER}: ["Pasibus"] -->' in body
    assert "KFC" not in body.split("<details>")[0]

"""Code-only refresh of chains whose nutrition source changed.

Driven by the weekly **Source refresh** workflow, after ``app.source_check``:

    python -m app.auto_refresh refresh --changes changes.json --out result.json
    python -m app.auto_refresh rebuild          # SQLite + frontend JSON exports
    python -m app.auto_refresh issue --result result.json --report source_report.md

For every changed chain ``refresh`` runs the chain's deterministic extractor and
checks the rows with :func:`validate`. Passing chains are merged into
data/macros.csv (dropped items become ``outdated``); the workflow then commits and
merges them. Everything else is only *reported*:

* ``fallback``: code couldn't produce trustworthy rows. An LLM could read the
  source, but this module never calls one: the chain goes into the one open
  issue, and ``app.llm_fallback`` runs only after the repo owner approves it.
* ``human``: the link broke or vanished from the chain's site. No model can fix
  that; someone has to find the new source.

No network access beyond the chains' own sources, no API keys.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import subprocess
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Sequence

from app.extract_macros import (
    MANUAL_PREFIXES,
    extract_chain,
    is_outdated,
    load_macros_csv,
    merge_macro_rows,
    write_macros_csv,
)
from app.macro_schema import FoodRow

ROOT = Path(__file__).resolve().parents[2]
SOURCES_CSV = ROOT / "data" / "sources.csv"
MACROS_CSV = ROOT / "data" / "macros.csv"

# Marker in the issue body listing the chains waiting for LLM approval; the
# LLM fallback workflow reads it when the owner approves without naming chains.
FALLBACK_MARKER = "llm-fallback-chains"

# ------------------------------------------------------------------ validation

MAX_DROPPED_SHARE = 0.15  # rows whose kcal contradicts 4P + 4C + 9F
MAX_ZERO_SHARE = 0.10  # rows with kcal and every macro at 0
MIN_COUNT_RATIO = 0.5  # new current rows vs. previous current rows
MAX_COUNT_RATIO = 2.0
MAX_OUTDATED_SHARE = 0.40  # previous current items missing from the new rows
MAX_DUPLICATE_SHARE = 0.05
MAX_KCAL = 8000.0  # one portion (sushi sharing sets reach ~5700)
MAX_GRAMS = 1000.0  # protein / fat / carbs in one portion


def _key(name: str | None, size: str | None) -> tuple[str, str]:
    return ((name or "").strip().casefold(), (size or "").strip().casefold())


def current_rows(existing: list[dict[str, str]], chain: str) -> list[dict[str, str]]:
    return [
        r for r in existing if r.get("restaurant_name") == chain and not is_outdated(r)
    ]


def validate(
    chain: str,
    rows: Sequence[FoodRow],
    extracted: int,
    existing: list[dict[str, str]],
) -> list[str]:
    """Reasons not to trust ``rows`` for ``chain``; empty list = passes.

    ``extracted`` is the row count before ``validate_rows`` dropped rows whose
    kcal contradicts their macros; ``existing`` is data/macros.csv as it is now.
    """
    n = len(rows)
    if n == 0:
        return ["the extractor returned no rows"]
    problems: list[str] = []

    dropped = max(extracted - n, 0)
    if extracted and dropped / extracted > MAX_DROPPED_SHARE:
        problems.append(
            f"{dropped} of {extracted} rows had kcal that doesn't match "
            "4×protein + 4×carbs + 9×fat"
        )

    zero = sum(1 for r in rows if r.kcal == r.protein == r.fats == r.carbs == 0)
    if zero / n > MAX_ZERO_SHARE:
        problems.append(f"{zero} of {n} rows are all zeros")

    absurd = [
        r.food_name
        for r in rows
        if r.kcal > MAX_KCAL
        or max(r.protein, r.fats, r.carbs) > MAX_GRAMS
        or min(r.kcal, r.protein, r.fats, r.carbs) < 0
    ]
    if absurd:
        problems.append(
            f"{len(absurd)} rows with impossible values (e.g. {absurd[0]!r})"
        )

    keys = [_key(r.food_name, r.size) for r in rows]
    dupes = n - len(set(keys))
    if dupes / n > MAX_DUPLICATE_SHARE:
        problems.append(f"{dupes} duplicate item names")

    prev = current_rows(existing, chain)
    if len(prev) >= 5:
        ratio = n / len(prev)
        if not MIN_COUNT_RATIO <= ratio <= MAX_COUNT_RATIO:
            problems.append(f"item count swung from {len(prev)} to {n}")
        gone = {_key(r.get("food_name"), r.get("size")) for r in prev} - set(keys)
        if len(gone) / len(prev) > MAX_OUTDATED_SHARE:
            problems.append(
                f"{len(gone)} of {len(prev)} current items would become outdated "
                "(names changed or the parser misread the sheet)"
            )
    return problems


# -------------------------------------------------------------------- planning


@dataclass
class Outcome:
    chain: str
    status: str  # refreshed | unchanged | fallback | human
    reason: str = ""
    url: str = ""
    rows: int = 0
    added: int = 0
    newly_outdated: int = 0
    changes: list[str] = field(default_factory=list)


def group_changes(changes: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    by_chain: dict[str, list[dict[str, Any]]] = {}
    for c in changes:
        by_chain.setdefault(c["name"], []).append(c)
    return by_chain


def rotated_url(chain_changes: list[dict[str, Any]]) -> str | None:
    for c in chain_changes:
        if c["kind"] == "rotated":
            prefix = "site now links "
            detail = str(c["detail"])
            return detail[len(prefix) :] if detail.startswith(prefix) else None
    return None


def triage(chain: str, chain_changes: list[dict[str, Any]]) -> Outcome | None:
    """Outcome decided without extracting, or None when the extractor should run."""
    kinds = {c["kind"] for c in chain_changes}
    detail = "; ".join(str(c["detail"]) for c in chain_changes)
    url = str(chain_changes[0].get("url") or "")
    if "broken" in kinds:
        return Outcome(chain, "human", f"link broken ({detail})", url)
    if kinds == {"discovery"}:
        return Outcome(
            chain,
            "human",
            f"couldn't find the nutrition link on the chain's site ({detail})",
            url,
        )
    if chain in MANUAL_PREFIXES:
        new_url = rotated_url(chain_changes) or url
        return Outcome(
            chain,
            "fallback",
            "no code extractor for this chain: its rows are typed in from the source",
            new_url,
        )
    return None


# ------------------------------------------------------------------- csv i/o


def load_sources(path: Path = SOURCES_CSV) -> tuple[list[str], list[dict[str, str]]]:
    with path.open(newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        return list(reader.fieldnames or []), list(reader)


def write_sources(
    fields: list[str], rows: list[dict[str, str]], path: Path = SOURCES_CSV
) -> None:
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def _row_set(rows: list[dict[str, str]]) -> set[tuple[str, ...]]:
    cols = ("food_name", "size", "kcal", "protein", "fats", "carbs", "estimated")
    out: set[tuple[str, ...]] = set()
    for r in rows:
        vals = []
        for c in cols:
            v = (r.get(c) or "").strip()
            if c in {"kcal", "protein", "fats", "carbs"} and v:
                v = f"{float(v):g}"
            vals.append(v)
        out.add(tuple(vals))
    return out


def apply_rows(
    chain: str,
    rows: list[FoodRow],
    existing: list[dict[str, str]],
) -> tuple[list[dict[str, str]], Outcome]:
    """Merge ``rows`` into ``existing``; report what changed for ``chain``."""
    merged = merge_macro_rows(existing, {chain: rows})
    before = current_rows(existing, chain)
    after = current_rows(merged, chain)
    prev_keys = {_key(r.get("food_name"), r.get("size")) for r in before}
    new_keys = {_key(r.food_name, r.size) for r in rows}
    out = Outcome(
        chain,
        "unchanged" if _row_set(before) == _row_set(after) else "refreshed",
        rows=len(rows),
        added=len(new_keys - prev_keys),
        newly_outdated=len(prev_keys - new_keys),
    )
    return merged, out


# ------------------------------------------------------------------- commands


def cmd_refresh(args: argparse.Namespace) -> int:
    changes = json.loads(Path(args.changes).read_text(encoding="utf-8"))
    by_chain = group_changes(changes)
    for name in (n.strip() for n in (args.force or "").split(",")):
        if not name:
            continue
        by_chain.setdefault(
            name, [{"name": name, "kind": "content", "detail": "forced"}]
        )

    fields, sources = load_sources(args.sources)
    by_name = {r["Name"]: r for r in sources}
    existing = load_macros_csv(args.macros)
    today = args.today or dt.date.today().isoformat()
    outcomes: list[Outcome] = []
    touched_sources = False

    for chain in sorted(by_chain):
        cc = by_chain[chain]
        row = by_name.get(chain)
        if row is None:
            print(f"{chain}: not in sources.csv, skipped", file=sys.stderr)
            continue
        decided = triage(chain, cc)
        if decided is not None:
            decided.url = decided.url or row.get("Macro table link", "")
            decided.changes = [c["kind"] for c in cc]
            outcomes.append(decided)
            print(f"{chain}: {decided.status} ({decided.reason})", file=sys.stderr)
            continue

        new_url = rotated_url(cc)
        candidate = dict(row)
        if new_url:
            candidate["Macro table link"] = new_url
        url = candidate.get("Macro table link", "")
        print(f"{chain}: extracting from {url}", file=sys.stderr)
        try:
            rows, extracted = extract_chain(candidate)
        except Exception as e:  # any extractor crash = fallback, never fatal
            rows, extracted = [], 0
            problems = [f"extractor crashed: {type(e).__name__}: {e}"[:300]]
        else:
            problems = validate(chain, rows, extracted, existing)
        if problems:
            o = Outcome(chain, "fallback", "; ".join(problems), url)
            o.changes = [c["kind"] for c in cc]
            outcomes.append(o)
            print(f"{chain}: fallback ({o.reason})", file=sys.stderr)
            continue

        existing, o = apply_rows(chain, rows, existing)
        o.url = url
        o.changes = [c["kind"] for c in cc]
        if new_url:
            row["Macro table link"] = new_url
            touched_sources = True
        if o.status == "refreshed":
            row["Data as of"] = today
            touched_sources = True
        outcomes.append(o)
        print(
            f"{chain}: {o.status} ({o.rows} rows, +{o.added} new, "
            f"{o.newly_outdated} now outdated)",
            file=sys.stderr,
        )

    if not args.dry_run:
        if any(o.status == "refreshed" for o in outcomes):
            write_macros_csv(args.macros, existing)
        if touched_sources:
            write_sources(fields, sources, args.sources)

    result = {"date": today, "outcomes": [asdict(o) for o in outcomes]}
    Path(args.out).write_text(
        json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    Path(args.summary).write_text(render_summary(outcomes), encoding="utf-8")
    write_outputs(outcomes)
    return 0


def write_outputs(outcomes: list[Outcome]) -> None:
    """GitHub Actions step outputs (no-op locally)."""
    import os  # noqa: PLC0415

    gh_out = os.environ.get("GITHUB_OUTPUT")
    if not gh_out:
        return

    refreshed = [o.chain for o in outcomes if o.status == "refreshed"]
    pending = any(o.status in {"fallback", "human"} for o in outcomes)
    with open(gh_out, "a", encoding="utf-8") as f:
        f.write(f"data_changed={str(bool(refreshed)).lower()}\n")
        f.write(f"refreshed={', '.join(refreshed)}\n")
        f.write(f"pending={str(pending).lower()}\n")


STATUS_LABEL = {
    "refreshed": "✅ Refreshed",
    "unchanged": "➖ Re-read, data identical",
    "fallback": "🤖 Needs LLM fallback (awaiting approval)",
    "human": "🧑 Needs a human",
}


def render_summary(outcomes: list[Outcome]) -> str:
    lines = ["## Auto-refresh", ""]
    if not outcomes:
        return "\n".join(lines + ["Nothing to refresh.", ""])
    lines += ["| Chain | Result | Detail |", "|---|---|---|"]
    for o in outcomes:
        if o.status in {"refreshed", "unchanged"}:
            detail = f"{o.rows} rows, {o.added} new, {o.newly_outdated} marked outdated"
        else:
            detail = o.reason
        detail = detail.replace("|", "\\|")
        lines.append(f"| {o.chain} | {STATUS_LABEL[o.status]} | {detail} |")
    return "\n".join(lines + [""])


def render_issue(result: dict[str, Any], report: str, run_url: str = "") -> str:
    outcomes = [Outcome(**o) for o in result.get("outcomes", [])]
    fallback = [o for o in outcomes if o.status == "fallback"]
    human = [o for o in outcomes if o.status == "human"]
    lines = [
        "Weekly source check found chains that code couldn't refresh on its own.",
        "",
    ]
    if fallback:
        names = ", ".join(o.chain for o in fallback)
        lines += [
            "### 🤖 Waiting for your approval: LLM fallback",
            "",
            "Code couldn't produce trustworthy rows for these. Claude can read the "
            "source instead, **but that costs API credits, so nothing runs until "
            "you approve it.**",
            "",
            "| Chain | Why code couldn't do it | Source |",
            "|---|---|---|",
        ]
        for o in fallback:
            reason = o.reason.replace("|", "\\|")
            lines.append(f"| {o.chain} | {reason} | [link]({o.url}) |")
        lines += [
            "",
            "**To approve**, comment on this issue (only the repo owner's comment "
            "counts):",
            "",
            "- `/approve-llm` for all of them, or",
            f"- `/approve-llm {fallback[0].chain}` for some (comma-separated: "
            f"{names}).",
            "",
            "Or run the **LLM fallback** workflow by hand. Each approved run reports "
            "its token cost and opens a pull request for you to review: LLM rows "
            "are never merged automatically.",
            "",
        ]
    if human:
        lines += [
            "### 🧑 Needs a human (no LLM can fix these)",
            "",
            "| Chain | Problem | Link |",
            "|---|---|---|",
        ]
        for o in human:
            reason = o.reason.replace("|", "\\|")
            lines.append(f"| {o.chain} | {reason} | [link]({o.url}) |")
        lines += [
            "",
            "Fix the link in `data/sources.csv` (or the discovery pattern in "
            "`src/app/source_check.py`), then run **Source refresh** again.",
            "",
        ]
    lines += [
        "<details><summary>Full source report</summary>",
        "",
        report.strip(),
        "",
        "</details>",
        "",
    ]
    if run_url:
        lines += [f"_Updated by {run_url}_", ""]
    lines.append(
        f"<!-- {FALLBACK_MARKER}: "
        f"{json.dumps([o.chain for o in fallback], ensure_ascii=False)} -->"
    )
    return "\n".join(lines) + "\n"


def cmd_issue(args: argparse.Namespace) -> int:
    result = json.loads(Path(args.result).read_text(encoding="utf-8"))
    report = Path(args.report).read_text(encoding="utf-8")
    Path(args.out).write_text(
        render_issue(result, report, args.run_url or ""), encoding="utf-8"
    )
    return 0


def rebuild() -> None:
    """Re-ingest SQLite from the CSVs, then re-export the frontend JSON."""
    from sqlmodel import Session  # noqa: PLC0415

    from app.db import create_db_and_tables, engine  # noqa: PLC0415
    from app.ingest import import_foods, import_restaurants  # noqa: PLC0415

    create_db_and_tables()
    with Session(engine) as session:
        import_restaurants(session)
        session.flush()
        import_foods(session)
        session.commit()
    for script in ("export_static_json.py", "export_order_items.py"):
        subprocess.run([sys.executable, str(ROOT / "scripts" / script)], check=True)


def cmd_rebaseline(args: argparse.Namespace) -> int:
    """Accept the current source state for chains whose rows are now current."""
    from app import source_check  # noqa: PLC0415

    result = json.loads(Path(args.result).read_text(encoding="utf-8"))
    # refresh_result.json is {"outcomes": [...]}; llm_result.json a bare list.
    entries = result if isinstance(result, list) else result.get("outcomes", [])
    names = [o["chain"] for o in entries if o["status"] in set(args.status)]
    if not names:
        print("nothing to re-baseline", file=sys.stderr)
        return 0
    return source_check.main(
        [
            "--only",
            *names,
            "--update",
            "--report",
            "rebaseline_report.md",
            "--current",
            "rebaseline_snapshot.json",
        ]
    )


def cmd_rebuild(_args: argparse.Namespace) -> int:
    rebuild()
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("refresh", help="extract + validate changed chains")
    r.add_argument("--changes", type=Path, required=True)
    r.add_argument("--out", type=Path, default=Path("refresh_result.json"))
    r.add_argument("--summary", type=Path, default=Path("refresh_summary.md"))
    r.add_argument("--sources", type=Path, default=SOURCES_CSV)
    r.add_argument("--macros", type=Path, default=MACROS_CSV)
    r.add_argument("--force", metavar="A,B", help="chains to treat as changed")
    r.add_argument("--today", help="date for 'Data as of' (default: today)")
    r.add_argument("--dry-run", action="store_true", help="write no data files")
    r.set_defaults(func=cmd_refresh)

    i = sub.add_parser("issue", help="render the consolidated issue body")
    i.add_argument("--result", type=Path, required=True)
    i.add_argument("--report", type=Path, required=True)
    i.add_argument("--out", type=Path, default=Path("issue.md"))
    i.add_argument("--run-url")
    i.set_defaults(func=cmd_issue)

    rb = sub.add_parser("rebaseline", help="update the source baseline")
    rb.add_argument("--result", type=Path, required=True)
    rb.add_argument(
        "--status", nargs="+", default=["refreshed", "unchanged"], metavar="STATUS"
    )
    rb.set_defaults(func=cmd_rebaseline)

    b = sub.add_parser("rebuild", help="SQLite + frontend JSON from the CSVs")
    b.set_defaults(func=cmd_rebuild)

    args = ap.parse_args(list(argv) if argv is not None else None)
    rc: int = args.func(args)
    return rc


if __name__ == "__main__":
    raise SystemExit(main())

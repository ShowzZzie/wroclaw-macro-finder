"""LLM fallback: Claude reads a chain's nutrition source when code can't.

**Costs API credits. Only the LLM fallback workflow runs this, and only after the
repo owner approves it** (an ``/approve-llm`` comment on the refresh issue, or a
manual run). Nothing else in the repo imports it.

    ANTHROPIC_API_KEY=... python -m app.llm_fallback --chains Pasibus "Salad Story"

For each chain: find the current source (following the chain's site for rotated
PDF links), send it to Claude with a JSON schema for the rows, then run the same
validation as the code-only refresh. Rows that pass are written:

* scanned / hand-typed chains -> a new ``data/manual/<prefix>_<date>.csv``
  (the newest file wins in ``app.extract_macros``);
* other chains -> merged into data/macros.csv (their code extractor still needs
  fixing; the PR says so).

The workflow then opens a pull request. Nothing here merges anything.
"""

from __future__ import annotations

import argparse
import base64
import csv
import datetime as dt
import json
import re
import sys
import unicodedata
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Sequence
from urllib.parse import unquote, urljoin

import httpx
from bs4 import BeautifulSoup
from pydantic import BaseModel

from app.auto_refresh import (
    FALLBACK_MARKER,
    MACROS_CSV,
    SOURCES_CSV,
    apply_rows,
    current_rows,
    load_sources,
    validate,
    write_sources,
)
from app.estimates import ESTIMATED_CHAINS, apply_estimates
from app.extract_macros import (
    MANUAL_DIR,
    MANUAL_PREFIXES,
    load_macros_csv,
    validate_rows,
    write_macros_csv,
)
from app.macro_schema import FoodRow
from app.source_check import DISCOVERY, HEADERS, Renderer, discover, fetch_source

DEFAULT_MODEL = "claude-opus-5-5"
DEFAULT_EFFORT = "medium"
# USD per million tokens (input, output), for the cost line in the PR.
PRICES = {
    "claude-opus-5-5": (4.0, 20.0),
    "claude-sonnet-5-5": (2.0, 10.0),
    "claude-haiku-5-5": (0.10, 0.50),
}
MAX_IMAGES = 8
MAX_PAGE_CHARS = 150_000
MANUAL_FIELDS = [
    "restaurant_name",
    "food_name",
    "size",
    "kcal",
    "protein",
    "fats",
    "carbs",
]


# ---------------------------------------------------------------------- schema


class LlmItem(BaseModel):
    food_name: str
    size: str | None
    kcal: float
    protein: float | None
    fats: float | None
    carbs: float | None


class LlmExtraction(BaseModel):
    data_as_of: str | None
    items: list[LlmItem]


def _nullable(t: str) -> dict[str, Any]:
    return {"anyOf": [{"type": t}, {"type": "null"}]}


OUTPUT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "data_as_of": {
            **_nullable("string"),
            "description": "Date printed on the sheet (YYYY-MM-DD or YYYY-MM), "
            "null if none.",
        },
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "food_name": {"type": "string"},
                    "size": _nullable("string"),
                    "kcal": {"type": "number"},
                    "protein": _nullable("number"),
                    "fats": _nullable("number"),
                    "carbs": _nullable("number"),
                },
                "required": ["food_name", "size", "kcal", "protein", "fats", "carbs"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["data_as_of", "items"],
    "additionalProperties": False,
}

SYSTEM = """You transcribe restaurant nutrition tables into rows.

Rules:
- One row per menu item and portion size, values PER PORTION (not per 100 g).
  If the source gives only per-100 g values and a portion weight, multiply.
  If it gives only per-100 g values and no portion weight, skip the item.
- kcal is kilocalories, never kJ. fats = total fat, carbs = total carbohydrates
  (not saturates or sugars).
- size: the portion weight/volume or variant as printed (e.g. "312 g", "30cm",
  "Grande"); null when the item has one size.
- food_name: as printed, keep Polish. When an item also appears in the list of
  names already in our database, reuse that exact spelling.
- Use null for a macro the source does not publish. Never guess a number.
- Skip allergen-only rows, headings, and items without kcal."""


# --------------------------------------------------------------------- sources


@dataclass
class Source:
    url: str
    content_type: str
    body: bytes


def _fold(s: str) -> str:
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()


_NUTRITION_IMG = re.compile(r"tabel|wartos|odzyw|alergen|makro|nutri|kcal")


def current_url(name: str, url: str) -> str:
    """The link the chain's site points to now (rotating PDFs), else ``url``."""
    d = DISCOVERY.get(name)
    if d is None:
        return url
    renderer = Renderer()
    try:
        with httpx.Client(headers=HEADERS, follow_redirects=True, timeout=45) as c:
            st = fetch_source(c, name, url)
            discover(c, renderer, st, d)
    finally:
        renderer.close()
    return st.discovered_url or url


def fetch(url: str) -> Source:
    with httpx.Client(headers=HEADERS, follow_redirects=True, timeout=60) as c:
        r = c.get(url)
        r.raise_for_status()
        ctype = r.headers.get("content-type", "").split(";")[0].strip().lower()
        if r.content[:4] == b"%PDF":
            ctype = "application/pdf"
        return Source(str(r.url), ctype, r.content)


def page_images(html: str, base: str) -> list[str]:
    """Image URLs on an HTML page that look like nutrition tables."""
    soup = BeautifulSoup(html, "html.parser")
    out: list[str] = []
    for img in soup.find_all("img"):
        src = str(
            img.get("src") or img.get("data-src") or img.get("data-lazy-src") or ""
        ).strip()
        if not src or src.startswith("data:"):
            continue
        absolute = urljoin(base, src)
        if _NUTRITION_IMG.search(_fold(unquote(absolute))) and absolute not in out:
            out.append(absolute)
    return out[:MAX_IMAGES]


def _image_block(body: bytes, ctype: str) -> dict[str, Any]:
    media = (
        ctype
        if ctype in {"image/png", "image/jpeg", "image/webp", "image/gif"}
        else "image/png"
    )
    return {
        "type": "image",
        "source": {
            "type": "base64",
            "media_type": media,
            "data": base64.standard_b64encode(body).decode(),
        },
    }


def content_blocks(src: Source) -> list[dict[str, Any]]:
    """Message content for one source: the PDF, the image(s), or the page text."""
    if src.content_type == "application/pdf":
        return [
            {
                "type": "document",
                "source": {
                    "type": "base64",
                    "media_type": "application/pdf",
                    "data": base64.standard_b64encode(src.body).decode(),
                },
            }
        ]
    if src.content_type.startswith("image/"):
        return [_image_block(src.body, src.content_type)]
    html = src.body.decode("utf-8", errors="replace")
    blocks: list[dict[str, Any]] = []
    for u in page_images(html, src.url):
        try:
            img = fetch(u)
        except httpx.HTTPError as e:
            print(f"  image skipped {u}: {e}", file=sys.stderr)
            continue
        if img.content_type.startswith("image/"):
            blocks.append(_image_block(img.body, img.content_type))
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style", "noscript", "template", "svg"]):
        tag.decompose()
    text = " ".join(soup.get_text(" ").split())[:MAX_PAGE_CHARS]
    blocks.append({"type": "text", "text": f"Page text of {src.url}:\n\n{text}"})
    return blocks


# ------------------------------------------------------------------------ call


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0

    def cost(self, model: str) -> float | None:
        price = PRICES.get(model)
        if price is None:
            return None
        return (self.input_tokens * price[0] + self.output_tokens * price[1]) / 1e6


def build_prompt(name: str, notes: str, known: list[str]) -> str:
    names = "\n".join(f"- {n}" for n in known) or "(none yet)"
    return (
        f"Restaurant: {name}\n\nOur notes on this source:\n{notes or '-'}\n\n"
        f"Names already in our database for {name}:\n{names}\n\n"
        "Transcribe every menu item in the attached source."
    )


def ask_claude(
    client: Any,
    *,
    model: str,
    effort: str,
    blocks: list[dict[str, Any]],
    prompt: str,
) -> tuple[LlmExtraction, Usage]:
    with client.beta.messages.stream(
        model=model,
        max_tokens=64000,
        system=SYSTEM,
        messages=[
            {"role": "user", "content": [*blocks, {"type": "text", "text": prompt}]}
        ],
        output_config={
            "effort": effort,
            "format": {"type": "json_schema", "schema": OUTPUT_SCHEMA},
        },
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
    ) as stream:
        msg = stream.get_final_message()
    usage = Usage(msg.usage.input_tokens or 0, msg.usage.output_tokens or 0)
    if msg.stop_reason == "refusal":
        raise RuntimeError("Claude declined the request (refusal)")
    if msg.stop_reason == "max_tokens":
        raise RuntimeError("answer cut off at max_tokens (source too long)")
    text = next(b.text for b in msg.content if b.type == "text")
    return LlmExtraction.model_validate_json(text), usage


def to_food_rows(chain: str, ext: LlmExtraction) -> tuple[list[FoodRow], int]:
    """``(rows, extracted)`` after estimates and the 4P+4C+9F check."""
    estimated = chain in ESTIMATED_CHAINS
    rows: list[FoodRow] = []
    for it in ext.items:
        if it.carbs is None or (
            not estimated and (it.protein is None or it.fats is None)
        ):
            continue
        rows.append(
            FoodRow(
                restaurant_name=chain,
                food_name=it.food_name.strip(),
                size=(it.size or "").strip() or None,
                kcal=it.kcal,
                protein=it.protein or 0.0,
                fats=it.fats or 0.0,
                carbs=it.carbs,
            )
        )
    rows = apply_estimates(chain, rows)
    return validate_rows(chain, rows), len(rows)


# ------------------------------------------------------------------- writing


def write_manual(chain: str, rows: list[FoodRow], date: str) -> Path:
    path = MANUAL_DIR / f"{MANUAL_PREFIXES[chain]}_{date}.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=MANUAL_FIELDS, lineterminator="\n")
        w.writeheader()
        for r in rows:
            d = r.model_dump()
            d["size"] = d["size"] or ""
            if chain in ESTIMATED_CHAINS:  # app.estimates refills these on load
                d["protein"] = d["fats"] = 0
            w.writerow({k: d[k] for k in MANUAL_FIELDS})
    return path


@dataclass
class Result:
    chain: str
    status: str  # proposed | rejected | failed
    detail: str
    url: str = ""
    rows: int = 0
    added: int = 0
    newly_outdated: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float | None = None


def run(
    chains: list[str], *, model: str, effort: str, client: Any, today: str
) -> list[Result]:
    fields, sources = load_sources(SOURCES_CSV)
    by_name = {r["Name"]: r for r in sources}
    existing = load_macros_csv(MACROS_CSV)
    results: list[Result] = []
    sources_dirty = macros_dirty = False

    for chain in chains:
        row = by_name[chain]
        res = Result(chain, "failed", "")
        try:
            url = current_url(chain, row["Macro table link"])
            res.url = url
            src = fetch(url)
            known = sorted({r["food_name"] for r in current_rows(existing, chain)})
            prompt = build_prompt(chain, row.get("Notes", ""), known)
            print(
                f"{chain}: asking {model} ({src.content_type}, {url})", file=sys.stderr
            )
            ext, usage = ask_claude(
                client,
                model=model,
                effort=effort,
                blocks=content_blocks(src),
                prompt=prompt,
            )
            res.input_tokens, res.output_tokens = (
                usage.input_tokens,
                usage.output_tokens,
            )
            res.cost_usd = usage.cost(model)
        except Exception as e:
            res.detail = f"{type(e).__name__}: {e}"[:300]
            results.append(res)
            print(f"{chain}: failed ({res.detail})", file=sys.stderr)
            continue

        rows, extracted = to_food_rows(chain, ext)
        problems = validate(chain, rows, extracted, existing)
        if problems:
            res.status, res.detail = "rejected", "; ".join(problems)
            results.append(res)
            print(f"{chain}: rejected ({res.detail})", file=sys.stderr)
            continue

        merged, o = apply_rows(chain, rows, existing)
        res.status = "proposed"
        res.rows, res.added, res.newly_outdated = o.rows, o.added, o.newly_outdated
        if chain in MANUAL_PREFIXES:
            path = write_manual(chain, rows, today)
            res.detail = f"new transcription {path.relative_to(MANUAL_DIR.parents[1])}"
        else:
            res.detail = (
                "merged into data/macros.csv; the code extractor still needs a fix"
            )
        existing = merged
        macros_dirty = True
        if url != row["Macro table link"]:
            row["Macro table link"] = url
        as_of = (ext.data_as_of or "").strip()
        row["Data as of"] = (
            as_of if re.fullmatch(r"\d{4}-\d{2}(-\d{2})?", as_of) else today
        )
        sources_dirty = True
        results.append(res)
        print(f"{chain}: proposed {res.rows} rows", file=sys.stderr)

    if macros_dirty:
        write_macros_csv(MACROS_CSV, existing)
    if sources_dirty:
        write_sources(fields, sources, SOURCES_CSV)
    return results


def render_results(results: list[Result], model: str, effort: str) -> str:
    total = sum(r.cost_usd or 0.0 for r in results)
    lines = [
        f"LLM fallback with `{model}` (effort `{effort}`), approved by the repo owner.",
        "",
        "| Chain | Result | Rows | New | Now outdated | Tokens in/out | Cost |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in results:
        cost = f"${r.cost_usd:.2f}" if r.cost_usd is not None else "?"
        detail = r.detail.replace("|", "\\|")
        lines.append(
            f"| {r.chain} | **{r.status}**: {detail} | {r.rows} | {r.added} | "
            f"{r.newly_outdated} | {r.input_tokens:,}/{r.output_tokens:,} | {cost} |"
        )
    lines += ["", f"**Total cost: ~${total:.2f}**", ""]
    return "\n".join(lines)


def parse_chain_list(raw: str, known: set[str]) -> tuple[list[str], list[str]]:
    """Split ``"Pasibus, Salad Story"`` into (known chains, unknown names)."""
    folded = {_fold(k): k for k in known}
    good: list[str] = []
    bad: list[str] = []
    for part in re.split(r"[,\n]", raw):
        name = part.strip()
        if not name:
            continue
        hit = folded.get(_fold(name))
        if hit is None:
            bad.append(name)
        elif hit not in good:
            good.append(hit)
    return good, bad


APPROVE = re.compile(r"^\s*/approve-llm\b[ \t]*(.*)$", re.M)


def chains_from_approval(comment: str, issue_body: str) -> str | None:
    """Chains an ``/approve-llm [names]`` comment approves, comma-separated.

    Without names it approves every chain the issue lists as waiting. None when
    the comment is not an approval.
    """
    m = APPROVE.search(comment)
    if m is None:
        return None
    named = m.group(1).strip()
    if named:
        return named
    marker = re.search(rf"<!-- {FALLBACK_MARKER}: (\[.*?\]) -->", issue_body)
    waiting: list[str] = json.loads(marker.group(1)) if marker else []
    return ", ".join(waiting)


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--chains", help="comma-separated chain names")
    ap.add_argument(
        "--approval-comment",
        type=Path,
        help="file with an '/approve-llm [names]' comment (instead of --chains)",
    )
    ap.add_argument(
        "--issue-body",
        type=Path,
        help="refresh issue body: '/approve-llm' alone approves the chains it lists",
    )
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--effort", default=DEFAULT_EFFORT)
    ap.add_argument("--out", type=Path, default=Path("llm_result.json"))
    ap.add_argument("--summary", type=Path, default=Path("llm_summary.md"))
    args = ap.parse_args(list(argv) if argv is not None else None)

    raw = args.chains or ""
    if args.approval_comment:
        body = args.issue_body.read_text(encoding="utf-8") if args.issue_body else ""
        approved = chains_from_approval(
            args.approval_comment.read_text(encoding="utf-8"), body
        )
        if approved is None:
            ap.error("the comment is not an /approve-llm approval")
        raw = approved
    _, sources = load_sources(SOURCES_CSV)
    chains, unknown = parse_chain_list(raw, {r["Name"] for r in sources})
    if unknown:
        ap.error(f"not in sources.csv: {', '.join(unknown)}")
    if not chains:
        ap.error("no chains given")

    import anthropic  # noqa: PLC0415  (optional dependency: pip install '.[llm]')

    client = anthropic.Anthropic()
    results = run(
        chains,
        model=args.model,
        effort=args.effort,
        client=client,
        today=dt.date.today().isoformat(),
    )
    args.out.write_text(
        json.dumps([asdict(r) for r in results], indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    args.summary.write_text(
        render_results(results, args.model, args.effort), encoding="utf-8"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

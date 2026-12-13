# Wrocław Macro Finder

[![CI](https://github.com/ShowzZzie/wroclaw-macro-finder/actions/workflows/ci.yml/badge.svg)](https://github.com/ShowzZzie/wroclaw-macro-finder/actions/workflows/ci.yml)

Nutrition data from the fast-food and restaurant chains I eat at in Wrocław, in one place, so I can pick something that fits my macros without opening 19 PDFs.

Live: https://wroclaw-macro-finder.vercel.app

Two views:

- **Item finder** (`#/`): every menu item, filtered by max kcal and min/max protein, fats and carbs, one restaurant or all, sorted by protein per 100 kcal, protein, fats, carbs or kcal (high or low first). Toggles for add-ons ≤150 kcal and outdated items.
- **Order builder** (`#/orders`): finds 1 to 5 items from **one** restaurant whose total hits a kcal range and protein/carbs/fats targets (each off, min, max or range). Options: close matches within ±kcal/±g tolerance, the same item twice, drinks, sauces & extras, outdated items. Sort by protein per kcal, closest to target, protein, kcal, fat or carbs, either direction. Per result: pin an item (must include), ban an item, hide a restaurant, swap one item for alternatives. **Share** copies a link that restores the constraints and, optionally, one picked order. **Saved**: the bookmark on any order card keeps it in a Saved panel (header button), stored in this browser's localStorage by item ids; totals are recomputed from current data, outdated items are flagged and orders whose items left the data stay listed, struck through, with their totals at save time.

Both views have a dark mode and a **Data sources & dates** footer listing each chain's source and how fresh it is.

| Item finder | Order builder |
|---|---|
| ![Item finder](docs/screenshots/desktop.png) | ![Order builder](docs/screenshots/orders-desktop.png) |

| Mobile · item finder | Mobile · order builder |
|---|---|
| ![Mobile item finder](docs/screenshots/mobile.png) | ![Mobile order builder](docs/screenshots/orders-mobile.png) |

## Data coverage

19 chains, 2,292 rows (2,161 current, 131 marked outdated). Item counts and dates as of Dec 13 2026; `data/sources.csv` is the source of truth.

| Chain | Items | Data as of | How it's read |
|---|---:|---|---|
| Burger King | 165 | 2026-12-07 | PDF, pdfplumber parser |
| Costa Coffee | 144 | 2026-11-26 | PDF parser (default milk / milk-free only) |
| HulThai | 25 | 2026-12-12 | HTML scraper |
| KFC | 331 (93 outdated) | 2026-11-23 | PDF parser |
| LUCA | 36 | 2026-12-12 | HTML scraper (per-product pages) |
| MAX Burgers | 132 | 2026-12-12 | HTML scraper |
| McDonald's | 224 | 2026-11-16 | PDF parser |
| Pan Precel | 60 | 2025-12 | Hand-typed from an image; protein/fat **estimated** |
| Pasibus | 99 | 2026-11 | Scanned PDF, hand-typed CSV |
| Pizza Hut | 80 | 2026-03 | PDF parser (full-size pizzas skipped: no portion weight) |
| Pizzatopia | 1 | 2026-12-13 | Hand-typed (only the High Protein pizza has macros) |
| Popeye's | 169 | 2026-10-22 | PDF parser |
| Salad Story | 127 | 2026-09-07 | Scanned PDF, hand-typed CSV |
| Shrimp House | 13 | 2026-12-12 | Images, OCR (tesseract) |
| Starbucks | 361 | 2026-10 | PDF parser (default 1.5% milk only) |
| Subway | 59 | 2024-05 | PDF, no parser; rows maintained by hand (still the current sheet); 30cm = 2× 15cm per Subway's footnote |
| Sushi Corner | 142 | 2025-08-28 | PDF parser |
| Taco Bell | 86 | 2026-12-12 | PDF parser |
| Wrap Me! | 38 (all outdated) | 2026-05 | Source gone from the site; kept, hidden by default |

Row flags:

- **Outdated** (`outdated=1`): the chain's current source no longer lists the item (or it was renamed). Rows are never deleted on refresh; they are flagged, hidden by default and shown with the **Outdated** toggle.
- **Estimated** (`estimated=1`): protein/fat are ours, not the chain's. Only Pan Precel (publishes kcal + carbs only), modelled in `src/app/estimates.py`. Shown with a **~ Est.** badge and `~` before the numbers.
- **Data as of**: the date the chain published its sheet, or when we last read it if the sheet has no date. Filenames lie (McDonald's PDF is still named `8-11-2023`), so check the PDF itself.

Not covered and why (Dec 2026): Domino's (allergens only), North Fish (site cert expired), Bobby Burger (no official data), Żabka (no nutrition on site).

## How it works

```
data/sources.csv            one row per chain: source link, format, notes, Data as of
        │
        ▼  python -m app.extract_macros       (HTML scrapers, pdfplumber parsers, OCR,
        │                                      newest data/manual/<chain>_<date>.csv)
data/macros.csv             every item: restaurant, name, size, kcal, P, F, C, outdated, estimated
        │
        ▼  python -m app.auto_refresh rebuild (= ingest + both exports)
data/main_database.db       SQLite, tracked in git
        │
        ▼  scripts/export_static_json.py, scripts/export_order_items.py
frontend/public/data/       foods.json, order_items.json, chains.json
        │
        ▼  merge to main → Vercel builds frontend/ and serves it as static files
```

The site is a static Vite + React + TypeScript SPA. It loads the JSON once (network-first, so a data deploy shows up immediately) and does everything in the browser. The order builder's search runs in a Web Worker (`frontend/src/modules/orders/solver.worker.ts`). No Python runs in production.

Repo layout:

| Path | What |
|---|---|
| `src/app/extract_macros.py` | Extraction entry point; picks the extractor per chain, applies estimates, validates, merges into `macros.csv` |
| `src/app/macro_extract/` | `html_scrapers.py` (HulThai, MAX, LUCA), `pdf_tables.py` (per-chain PDF parsers), `image_pipeline.py` (OCR) |
| `src/app/categorize.py` | Keyword rules: main / side / drink / sauce / extra… for the order builder |
| `src/app/source_check.py` | Hashes every source and compares with `data/source_snapshot.json` |
| `src/app/auto_refresh.py` | Code-only refresh + validation, issue rendering, rebaseline, rebuild |
| `src/app/llm_fallback.py` | Claude reads a source code can't; only runs after owner approval |
| `src/app/api.py`, `src/main.py` | FastAPI dev server and interactive CLI (local only, not used by the site) |
| `data/manual/` | Hand-typed chains (`<chain>_<date>.csv`, newest wins) and `category_overrides.csv` |
| `frontend/` | The SPA. `src/modules/orders/` is the order builder |

## Run locally

Python side (needed only to touch data), with [uv](https://docs.astral.sh/uv/):

```bash
uv sync --extra dev                 # add --extra extract for OCR (also needs tesseract + Polish data)
uv run pytest
uv run ruff check . && uv run ruff format --check . && uv run mypy src/
```

Frontend (Node 20+):

```bash
cd frontend
npm ci
npm run dev                         # http://localhost:5173, serves public/data/*.json
npm test                            # vitest: solver, share-link encoding, saved orders
npm run build                       # tsc + vite → frontend/dist
```

Optional local tools:

```bash
cd src && uv run python main.py     # interactive CLI search; --reingest-database rebuilds SQLite
cd src && uv run uvicorn app.api:app --reload   # http://127.0.0.1:8000/docs
```

## Updating data by hand

```bash
uv run python -m app.extract_macros --only "KFC" "Burger King"   # re-extract, merge into macros.csv
uv run python -m app.auto_refresh rebuild                        # SQLite + all three JSON files
uv run python scripts/export_order_items.py --list main          # review one order-builder category
```

Then bump **Data as of** in `data/sources.csv` for the chains you touched and commit `data/` plus `frontend/public/data/`. After re-extracting or changing a source link, accept the new state as the freshness baseline (dispatch **Source refresh** with `update_baseline`, or `uv run python -m app.source_check --update --only "<chain>"`).

- Merging replaces only the extracted chains' rows; anything the new source no longer lists becomes `outdated`. `--no-merge` writes only this run's rows (wipes other chains from the output).
- Hand-typed chain: add a newer `data/manual/<chain>_<YYYY-MM-DD>.csv` (same columns as `macros.csv`); the newest file wins.
- Wrong order-builder category: add a line to `data/manual/category_overrides.csv` (`restaurant_name,food_name,size,category`).
- New PDF chain: add a parser to `PARSERS` in `src/app/macro_extract/pdf_tables.py`, a row to `sources.csv`, and a test in `tests/test_pdf_tables.py`.

## Automatic refresh

Two GitHub Actions workflows. **No LLM is ever called without the owner's approval.**

**Source refresh** (`.github/workflows/source-freshness.yml`), Mondays 06:00 UTC and on demand:

1. `app.source_check` fetches every source, follows rotating PDF links on the chains' own pages (BK, Popeyes, KFC, Pizza Hut, McDonald's, Pasibus, Salad Story) and compares hashes with `data/source_snapshot.json`.
2. `app.auto_refresh refresh` re-runs the **code-only** extractor for each changed chain and validates: kcal must match 4·P + 4·C + 9·F (at most 15% of rows dropped), item count can't fall below half or double, at most 40% of items may turn outdated, no all-zero, duplicate or impossible rows.
3. Chains that pass go to an `auto-refresh/<date>-<run>` branch, get SQLite + JSON rebuilt, `pytest` and the frontend build run, then a PR is opened and merged (merge commit). Vercel deploys. Branches are kept.
4. Everything else lands in **one** open issue labelled `source-freshness`: chains needing the LLM fallback (scanned sources, extractor errors, failed validation) and chains needing a human (broken link, link gone from the site).

Dispatch inputs: `force_chains` (re-extract even if unchanged), `dry_run`, `update_baseline`.

**LLM fallback** (`.github/workflows/llm-fallback.yml`) runs only when the repo owner comments `/approve-llm` (all waiting chains) or `/approve-llm Pasibus, Salad Story` on that issue, or dispatches it by hand. It sends the source to Claude (`claude-opus-5-5`, structured JSON output), applies the same validation, reports token cost and opens a PR for review. It never merges. Needs the repo secret `ANTHROPIC_API_KEY` (install locally with `uv sync --extra llm`).

## Deploy

Vercel, static (`vercel.json`): build `cd frontend && npm ci && npm run build`, output `frontend/dist`. Every merge to `main` deploys to production. CI (`.github/workflows/ci.yml`) runs ruff, mypy, pytest, typecheck, vitest and the build on every PR.

## Notes

- `data/main_database.db` is tracked on purpose so the exports can be rebuilt from any clone.
- The Python core (data model, ingest, search, API, CLI) was written by hand; the baseline is tagged [`mvp-self-snapshot-v1`](https://github.com/ShowzZzie/wroclaw-macro-finder/tree/mvp-self-snapshot-v1). Extractors, frontend and automation were built with AI coding agents and reviewed.
- Personal tool. Data is copied from the chains' public nutrition sheets and can be wrong or stale; the footer shows each source.

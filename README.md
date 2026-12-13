# Wrocław Macro Finder
[![CI](https://github.com/ShowzZzie/wroclaw-macro-finder/actions/workflows/ci.yml/badge.svg)](https://github.com/ShowzZzie/wroclaw-macro-finder/actions/workflows/ci.yml)

Find high-protein, low-kcal items at restaurants around Wrocław. Filter by max kcal, min protein, restaurant, and sort by protein density or total protein per portion.

**Live demo:** https://wroclaw-macro-finder.vercel.app

## Screenshots

| Desktop | Tablet |
|---|---|
| ![Desktop](docs/screenshots/desktop.png) | ![Tablet](docs/screenshots/tablet.png) |

| Mobile · default | Mobile · filter sheet |
|---|---|
| ![Mobile](docs/screenshots/mobile.png) | ![Mobile sheet](docs/screenshots/mobile-sheet.png) |

On mobile, the filter controls collapse into a chunky bottom pill (`FILTERS · ≤800 · ≥30g · all`) that opens a full-screen sheet — every control stays under thumb, and the sort options spell out exactly what they do (protein per 100 kcal, protein in portion, kcal ascending, kcal descending).

## Overview

Two parts in this repo:

- **Static SPA (`frontend/`)** — Vite + React + TypeScript. The deployed app is purely static: it loads a single bundled JSON file at runtime and filters in-browser.
- **Python toolkit (`src/`, `scripts/`)** — interactive CLI, FastAPI dev server, deterministic macro extractors (HTML scrapers + PDF parsing), and the SQLite database the frontend's JSON is exported from.

You only need Python locally if you are refreshing data or running the API/CLI. The deployed site needs nothing beyond static hosting.

## Data

Macros come from each restaurant's public sources via a deterministic pipeline (HTML scrapers + PDF parsing). A weekly GitHub Action re-extracts changed sources by code and merges them when they pass validation; anything code can't read waits for an owner-approved LLM run (see [Automatic refresh](#automatic-refresh)).

## Data flow

```
sources.csv ──▶ extractors ──▶ macros.csv ──▶ ingest ──▶ SQLite
                                                            │
                                            export_static_json.py
                                                            ▼
                                          frontend/public/data/foods.json
                                                            │
                                                       npm run build
                                                            ▼
                                                Vercel static deploy
```

## Data layout

| Path | Role |
|------|------|
| `data/sources.csv` | Restaurants, links to macro sources, formats, notes |
| `data/macros.csv` | Per-item nutrition (produced before or alongside DB ingest) |
| `data/main_database.db` | SQLite database (paths resolved relative to project root in `app/db.py`) |
| `frontend/public/data/foods.json` | Static export consumed by the deployed SPA |

## Run the frontend

The deployed app is fully static — no backend required.

Requirements: **Node.js 20+**, **npm**.

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173
```

The dev server serves `frontend/public/data/foods.json` directly. To regenerate that file from SQLite, see [Refresh the data](#refresh-the-data).

Production build:

```bash
npm run build        # static files in frontend/dist/
npm run preview
```

## Run the Python toolkit

For the interactive CLI, the FastAPI dev server, and the macro extractors.

Requirements: **Python 3.11+**.

```bash
python -m venv .venv
source .venv/bin/activate    # Windows: .venv\Scripts\activate
pip install -e .
```

### Interactive CLI

```bash
cd src
python main.py
```

Re-import both CSVs into the database (sources first, then foods):

```bash
cd src
python main.py --reingest-database
```

The CLI prompts for max kcal, min protein, optional restaurant id, low-kcal add-on inclusion, result limit, and sort mode.

### HTTP API (development only)

Useful for poking at the data with curl or via http://127.0.0.1:8000/docs.

```bash
cd src
uvicorn app.api:app --reload --host 127.0.0.1 --port 8000
```

Example:

```http
GET /foods/search?max_kcal=800&min_protein=40&limit=10&sort_by=protein_ratio_desc
```

The API also exposes `GET /restaurants`. **Note:** the deployed frontend does not use this API — it reads `foods.json` directly. The API exists for local tooling and exploratory work.

### Refresh the data

After re-extracting or re-ingesting, re-export the static JSON the SPA consumes:

```bash
python scripts/export_static_json.py
```

The Order Builder (`#/orders`) reads its own file, with each item's category (main / side / drink / sauce…), size-variant group and a flag for implausible macros:

```bash
python scripts/export_order_items.py              # prints category counts + skipped items
python scripts/export_order_items.py --list main  # review one category
```

Categories come from keyword rules in `src/app/categorize.py`. Fix misfires in `data/manual/category_overrides.csv` (`restaurant_name,food_name,category`).

Then commit the updated `frontend/public/data/foods.json` and `frontend/public/data/order_items.json` (and `data/main_database.db` per the [MVP Data Policy](#mvp-data-policy)).

### Automatic refresh

`.github/workflows/source-freshness.yml` (**Source refresh**) runs every Monday and on demand:

1. `app.source_check` fetches every link in `data/sources.csv`, follows rotating PDF links on the chains' own pages (BK, Popeyes, KFC, Pizza Hut, ...) and compares hashes with `data/source_snapshot.json`.
2. `app.auto_refresh` re-runs the **code-only** extractor of each changed chain and validates the rows: kcal must match 4×protein + 4×carbs + 9×fat (at most 15 % of rows dropped), the item count may not swing below half or above double, at most 40 % of current items may turn `outdated`, no all-zero, duplicate or impossible rows.
3. Chains that pass are merged to `main` on an `auto-refresh/<date>-<run>` branch (PR + merge commit; branches are kept), after SQLite, the JSON exports, `pytest` and the frontend build. Vercel deploys. Their baseline is updated.
4. Everything else goes into **one** open issue labelled `source-freshness`: chains that need the LLM fallback (scanned/typed-in sources, extractor errors, failed validation) and chains that need a human (broken link, link gone from the site).

**No LLM is called without approval.** `.github/workflows/llm-fallback.yml` runs only when the repo owner comments `/approve-llm` (all waiting chains) or `/approve-llm Pasibus, Salad Story` on that issue, or runs it by hand. It sends the source (PDF, images or page text) to Claude (`claude-opus-5-5`, structured JSON output), applies the same validation, reports the token cost and opens a **pull request for review**; it never merges. Requires the repository secret `ANTHROPIC_API_KEY`. Scanned chains get a new `data/manual/<chain>_<date>.csv` (the newest file per chain is used).

Manual options: dispatch **Source refresh** with `force_chains` to re-extract chains, `dry_run` to see what would happen, or `update_baseline` to accept the current state. Locally: `python -m app.source_check`, `python -m app.auto_refresh refresh --changes changes.json --dry-run`.

## Extract macros

Reads `data/sources.csv` and updates `data/macros.csv`. Uses HTTP + HTML/PDF parsing only (never a billable API) and merges into the existing CSV so other restaurants are left untouched.

```bash
cd src
python -m app.extract_macros --only "HulThai" "MAX Burgers"
```

- Merging replaces each extracted chain's rows. A row the chain's new source no longer lists is kept with `outdated=1` instead of being deleted; it flows into SQLite as `food.obsolete` and into both JSON exports as `outdated`. The site hides these by default and shows them under the **Outdated** toggle (both modules). Renamed items show up the same way: the new name is current, the old spelling becomes outdated.
- `estimated=1` marks rows whose protein/fat are ours, not the chain's: chains in `app.estimates.ESTIMATED_CHAINS` (Pan Precel publishes only kcal + carbs) get them from `app.estimates`. Both JSON exports carry `estimated`; the UI shows a **~ Est.** badge and `~` on those numbers.
- `Data as of` in `data/sources.csv` is the date the chain published its sheet (or, if the sheet has no date, when we last read it). Update it whenever you re-extract a chain; `scripts/export_static_json.py` writes it to `frontend/public/data/chains.json` for the **Data sources & dates** footer.
- `--no-merge`: write only rows produced in this run (overwrites unrelated restaurants' rows in the output file).
- Scanned or typed-in sources (Pasibus, Salad Story, Pan Precel, Pizzatopia) are read from the newest `data/manual/<chain>_<date>.csv`. PDF chains without a parser in `app.macro_extract.pdf_tables` return no rows. The old OpenAI path is gone; the only LLM path is the approved fallback above.

## Deployment

Deployed to Vercel as static files (`vercel.json`):

- Build command: `cd frontend && npm ci && npm run build`
- Output: `frontend/dist/`

No Python runs in production.

## Development

Optional quality checks (install tools in your venv if missing):

```bash
ruff check .
ruff format --check .
mypy src/
pytest
```

## MVP Data Policy

`data/main_database.db` is **intentionally tracked in Git** so the static export can be regenerated from any clone without rebuilding the data pipeline. This is an MVP-stage decision — once the data layer is hosted elsewhere, the file will be re-ignored in `.gitignore`.

If you update the DB, make sure changes are intentional and don't include sensitive information.

## How this was built

I first built the Python core myself: the data model, ingest pipeline, search/sort logic, FastAPI service, CLI flow, and initial search tests. That baseline is preserved at git tag [`mvp-self-snapshot-v1`](https://github.com/ShowzZzie/wroclaw-macro-finder/tree/mvp-self-snapshot-v1).

After the core was working, I used AI coding tools (Claude Code and Cursor) to accelerate frontend implementation, source-specific extraction adapters under `src/app/macro_extract/`, UI polish, deployment wiring, and follow-up refinements. I reviewed, tested, and integrated the generated changes.

## License / status

Early-stage personal project; behaviour and data coverage may change.

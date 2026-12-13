# CLAUDE.md

Notes for coding agents working in this repo. Read README.md first for the pipeline and commands.

## Hard rules

- **No credit-consuming LLM call without explicit human approval.** `app.llm_fallback` runs only from `llm-fallback.yml` after the owner's `/approve-llm` comment or a manual dispatch. Never import it elsewhere or call the Anthropic API from scripts, tests or other workflows.
- **Never delete branches**, including merged ones. One working state = one branch kept as history. `auto-refresh/*` branches are kept too.
- Never delete rows from `data/macros.csv` because a source dropped them: merging flags them `outdated=1`.
- Don't hand-edit `frontend/public/data/*.json` or `data/main_database.db`: change the CSVs, then `uv run python -m app.auto_refresh rebuild`.
- Estimated values must stay flagged (`estimated=1`); never show estimates as official.

## Data gotchas

- Filenames lie. McDonald's PDF is named `8-11-2023` but was created 2026-11-16; Sushi Corner's `05_01_2024` PDF is the 2025-08-28 sheet. Read the date inside the document for **Data as of**.
- Several chains rotate their PDF URL (Sanity hashes, seasonal folders, dated filenames). `src/app/source_check.py` `DISCOVERY` finds the current link on the chain's page; update `data/sources.csv` when it changes.
- Scanned / image sources (Pasibus, Salad Story, Pan Precel, Pizzatopia) come from the newest `data/manual/<chain>_<date>.csv`, not from code.
- Subway: 15cm rows from the May 2024 PDF (still current), 30cm rows doubled. The owner decided to keep Subway as is; don't propose bread/veggie splits or estimates.
- Coffee chains keep only the default milk (Starbucks 1.5%, Costa UHT 2% / milk-free).
- After changing a source or re-extracting, re-baseline it: `uv run python -m app.source_check --update --only "<chain>"`.

## Frontend rules

- Zero layout shift and no flashes: skeleton only after 200 ms (`useDelayedFlag`), keyed skeleton/app trees, no progress bar over results. Check CLS with Playwright when touching loading or layout.
- Logos come from one self-hosted sprite (`frontend/src/assets/restaurant-logos.webp`, 64 px tiles, order in `src/lib/logoSprite.ts`). Append new tiles at the end. No hotlinked favicons.
- Data loaders are network-first (`cache: "no-cache"` + localStorage fallback); cache-first hid data deploys.
- Order-builder URL state (`src/modules/orders/urlState.ts`) is a public format in shared links: keep old links decoding.

## Checks before a PR

```bash
uv run ruff check . && uv run ruff format --check . && uv run mypy src/ && uv run pytest
cd frontend && npm run typecheck && npm test && npm run build
```

Merging to `main` deploys to production on Vercel.

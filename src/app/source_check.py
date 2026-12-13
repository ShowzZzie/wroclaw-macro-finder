"""Source freshness check.

For every row in data/sources.csv with an http(s) macro-table link:

* fetch the link and record HTTP status + a content hash (raw bytes for PDFs and
  images, normalised visible text for HTML pages, so nonces/scripts don't churn);
* for chains whose PDF URL rotates (new hash / season / date in the filename),
  open the page that links to the PDF and read the current link from it.

The result is compared with the committed baseline in data/source_snapshot.json
and written as a Markdown report. Nothing in the data pipeline changes: the
report tells you which chains need a re-extract.

    python -m app.source_check                 # compare, write report
    python -m app.source_check --update        # also overwrite the baseline
    python -m app.source_check --only KFC --update   # re-baseline one chain

``--changes-json`` writes the changes machine-readably for ``app.auto_refresh``.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urljoin

import httpx
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parents[2]
SOURCES_CSV = ROOT / "data" / "sources.csv"
SNAPSHOT_JSON = ROOT / "data" / "source_snapshot.json"

# Browser-like headers: Subway answers HTTP 466 to obvious bots.
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/pdf,*/*;q=0.8",
    "Accept-Language": "pl-PL,pl;q=0.9,en;q=0.8",
}


@dataclass(frozen=True)
class Discovery:
    """Where a chain links its current nutrition PDF, and how to recognise it."""

    page: str
    pattern: str  # regex matched against the (URL-decoded) href
    render: bool = False  # page is a JS app: needs a headless browser


# Chains whose PDF URL changes when they publish a new sheet. Patterns match the
# href on the listed page; the first match is taken as "current".
DISCOVERY: dict[str, Discovery] = {
    "Burger King": Discovery(
        "https://burgerking.pl/pl/allergens",
        r"cdn\.sanity\.io/files/.+\.pdf",
        render=True,
    ),
    "Popeye's": Discovery(
        "https://www.popeyeschicken.pl/pl/nutrition",
        r"cdn\.sanity\.io/files/.+\.pdf",
        render=True,
    ),
    "Salad Story": Discovery(
        "https://www.saladstory.com/",
        r"Alergeny.*Warto.*\.pdf",
    ),
    "KFC": Discovery(
        "https://kfc.pl/kcal-wartosci-odzywcze-alergeny-skladniki",
        r"wartosci_odzywcze.*\.pdf",
        render=True,
    ),
    "Pizza Hut": Discovery(
        "https://pizzahut.pl/alergeny-wartosci-odzywcze",
        r"ALERGENY_WARTOSCI.*\.pdf",
        render=True,
    ),
    "Pasibus": Discovery(
        "https://pasibus.pl/tabela-wartosci-odzywczych-i-alergenow/",
        r"ALERGENY_WROCLAW.*\.pdf",
    ),
    "McDonald's": Discovery(
        "https://mcdonalds.pl/",
        r"tabela-wo.*\.pdf",
        render=True,
    ),
    "Sushi Corner": Discovery(
        "https://sushicorner.pl/makro-alergeny/",
        r"makro.*\.pdf",
    ),
    "Taco Bell": Discovery(
        "https://tacobell.pl/regulaminy",
        r"warto.*od.*ywcze.*\.pdf",
        render=True,
    ),
}


@dataclass
class SourceState:
    name: str
    url: str
    status: int | None = None  # HTTP status; None = network error
    error: str | None = None
    content_type: str | None = None
    sha256: str | None = None
    discovered_url: str | None = None
    discovery_error: str | None = None


@dataclass
class Change:
    name: str
    kind: str  # broken | fixed | content | rotated | new | discovery
    detail: str
    url: str = ""
    extra: dict[str, Any] = field(default_factory=dict)


# --------------------------------------------------------------------------- io


def load_sources(path: Path = SOURCES_CSV) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    with path.open(newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            name = (row.get("Name") or "").strip()
            link = (row.get("Macro table link") or "").strip()
            if name and link.startswith(("http://", "https://")):
                out.append((name, link))
    return out


def load_snapshot(path: Path = SNAPSHOT_JSON) -> dict[str, dict[str, Any]]:
    if not path.exists():
        return {}
    data: dict[str, dict[str, Any]] = json.loads(path.read_text(encoding="utf-8"))
    return data


def save_snapshot(
    states: list[SourceState],
    path: Path = SNAPSHOT_JSON,
    *,
    keep: dict[str, dict[str, Any]] | None = None,
) -> None:
    """Write ``states``; entries in ``keep`` for other chains are carried over."""
    payload: dict[str, Any] = dict(keep or {})
    payload.update({s.name: asdict(s) for s in states})
    payload = {k: payload[k] for k in sorted(payload)}
    path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


# ---------------------------------------------------------------------- hashing


def normalise_html(html: str) -> str:
    """Visible text plus image/PDF targets, whitespace collapsed."""
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style", "noscript", "template", "svg"]):
        tag.decompose()
    text = " ".join(soup.get_text(" ").split())
    # Pages like Pan Precel / Shrimp House carry the data in images: a new upload
    # shows up as a new src. Drop query strings (cache busters).
    targets: set[str] = set()
    for el in soup.find_all(["img", "a"]):
        ref = str(el.get("src") or el.get("href") or "").split("?")[0]
        if re.search(r"\.(pdf|png|jpe?g|webp)$", ref, re.I):
            targets.add(ref)
    return text + "\n" + "\n".join(sorted(targets))


def content_hash(body: bytes, content_type: str) -> str:
    if "html" in content_type:
        body = normalise_html(body.decode("utf-8", errors="replace")).encode()
    return hashlib.sha256(body).hexdigest()


# --------------------------------------------------------------------- fetching


def fetch_source(client: httpx.Client, name: str, url: str) -> SourceState:
    st = SourceState(name=name, url=url)
    try:
        r = client.get(url)
    except httpx.HTTPError as e:
        st.error = f"{type(e).__name__}: {e}"[:200]
        return st
    st.status = r.status_code
    st.content_type = r.headers.get("content-type", "").split(";")[0].strip()
    if r.status_code == 200:
        st.sha256 = content_hash(r.content, st.content_type)
    return st


def pick_link(hrefs: list[str], base: str, pattern: str) -> str | None:
    rx = re.compile(pattern, re.I)
    for href in hrefs:
        absolute = urljoin(base, href.strip())
        if rx.search(unquote(absolute)):
            return absolute
    return None


def hrefs_static(client: httpx.Client, page: str) -> list[str]:
    r = client.get(page)
    r.raise_for_status()
    soup = BeautifulSoup(r.text, "html.parser")
    return [str(a.get("href")) for a in soup.find_all("a") if a.get("href")]


class Renderer:
    """Lazy headless Chromium for JS-only pages (BK/Popeyes are Sanity SPAs)."""

    def __init__(self) -> None:
        self._pw: Any = None
        self._browser: Any = None

    def hrefs(self, page: str) -> list[str]:
        if self._browser is None:
            from playwright.sync_api import sync_playwright

            self._pw = sync_playwright().start()
            self._browser = self._pw.chromium.launch()
        ctx = self._browser.new_context(
            user_agent=HEADERS["User-Agent"], locale="pl-PL"
        )
        try:
            p = ctx.new_page()
            p.goto(page, wait_until="networkidle", timeout=60_000)
            hrefs: list[str] = p.eval_on_selector_all(
                "a[href]", "els => els.map(e => e.href)"
            )
            return hrefs
        finally:
            ctx.close()

    def close(self) -> None:
        if self._browser is not None:
            self._browser.close()
            self._pw.stop()


def discover(
    client: httpx.Client, renderer: Renderer, st: SourceState, d: Discovery
) -> None:
    try:
        hrefs = renderer.hrefs(d.page) if d.render else hrefs_static(client, d.page)
    except Exception as e:  # report, never crash the run
        st.discovery_error = f"{type(e).__name__}: {e}"[:200]
        return
    link = pick_link(hrefs, d.page, d.pattern)
    if link is None:
        st.discovery_error = f"no link matching /{d.pattern}/ on {d.page}"
    else:
        st.discovered_url = link


def collect(sources: list[tuple[str, str]]) -> list[SourceState]:
    renderer = Renderer()
    states: list[SourceState] = []
    with httpx.Client(headers=HEADERS, follow_redirects=True, timeout=45.0) as client:
        try:
            for name, url in sources:
                st = fetch_source(client, name, url)
                if name in DISCOVERY:
                    discover(client, renderer, st, DISCOVERY[name])
                states.append(st)
                print(
                    f"{name:15} {st.status or st.error}  "
                    f"{(st.sha256 or '')[:12]}  {st.discovered_url or ''}"
                    f"{st.discovery_error or ''}",
                    file=sys.stderr,
                )
        finally:
            renderer.close()
    return states


# -------------------------------------------------------------------- comparing


def _same_url(a: str, b: str) -> bool:
    return unquote(a).rstrip("/") == unquote(b).rstrip("/")


def compare(
    states: list[SourceState], baseline: dict[str, dict[str, Any]]
) -> list[Change]:
    changes: list[Change] = []
    for st in states:
        old = baseline.get(st.name)
        ok_now = st.status == 200

        if st.discovered_url and not _same_url(st.discovered_url, st.url):
            changes.append(
                Change(
                    st.name,
                    "rotated",
                    f"site now links {st.discovered_url}",
                    st.url,
                )
            )
        if st.discovery_error and not (old and old.get("discovery_error")):
            changes.append(Change(st.name, "discovery", st.discovery_error, st.url))

        if old is None:
            changes.append(
                Change(
                    st.name,
                    "new",
                    f"no baseline yet (status {st.status if st.status else st.error})",
                    st.url,
                )
            )
            continue

        if not _same_url(old.get("url", ""), st.url):
            # sources.csv link was edited: baseline refers to another file.
            changes.append(
                Change(st.name, "new", "link in sources.csv changed", st.url)
            )
            continue

        ok_then = old.get("status") == 200
        if ok_then and not ok_now:
            changes.append(
                Change(
                    st.name,
                    "broken",
                    f"was 200, now {st.status or st.error}",
                    st.url,
                )
            )
        elif ok_now and not ok_then:
            changes.append(
                Change(st.name, "fixed", f"was {old.get('status')}, now 200", st.url)
            )
        elif ok_now and old.get("sha256") != st.sha256:
            changes.append(Change(st.name, "content", "content hash changed", st.url))
    return changes


KIND_LABEL = {
    "rotated": "🔁 New file linked",
    "content": "✏️ Content changed",
    "broken": "❌ Link broken",
    "fixed": "✅ Link works again",
    "discovery": "⚠️ Couldn't find link on site",
    "new": "🆕 No baseline",
}


def render_report(changes: list[Change], states: list[SourceState]) -> str:
    lines = ["## Source freshness report", ""]
    if not changes:
        lines.append("All sources match the baseline.")
    else:
        lines += [
            "Re-extract the affected chains, update `data/sources.csv` if the "
            "link moved, then run the **Source freshness** workflow with "
            "`update_baseline` ticked to accept the new state.",
            "",
            "| Chain | Change | Detail |",
            "|---|---|---|",
        ]
        order = list(KIND_LABEL)
        for c in sorted(changes, key=lambda c: (order.index(c.kind), c.name)):
            detail = c.detail.replace("|", "\\|")
            lines.append(f"| {c.name} | {KIND_LABEL[c.kind]} | {detail} |")
    lines += [
        "",
        "<details><summary>All sources</summary>",
        "",
        "| Chain | HTTP | sha256 | Linked on site |",
        "|---|---|---|---|",
    ]
    for s in states:
        lines.append(
            f"| [{s.name}]({s.url}) | {s.status or s.error} | "
            f"`{(s.sha256 or '-')[:12]}` | "
            f"{s.discovered_url or s.discovery_error or ''} |".replace("\n", " ")
        )
    lines += ["", "</details>", ""]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--update", action="store_true", help="overwrite baseline")
    ap.add_argument("--report", type=Path, default=Path("source_report.md"))
    ap.add_argument(
        "--current",
        type=Path,
        default=Path("source_snapshot.current.json"),
        help="where to write this run's snapshot (for inspection)",
    )
    ap.add_argument(
        "--only",
        nargs="+",
        metavar="NAME",
        help="check only these chains; with --update the others keep their baseline",
    )
    ap.add_argument(
        "--changes-json",
        type=Path,
        help="also write the changes as JSON (input of app.auto_refresh)",
    )
    args = ap.parse_args(argv)

    sources = load_sources()
    if args.only:
        unknown = set(args.only) - {n for n, _ in sources}
        if unknown:
            ap.error(f"not in sources.csv: {', '.join(sorted(unknown))}")
        sources = [(n, u) for n, u in sources if n in set(args.only)]
    states = collect(sources)
    baseline = load_snapshot()
    changes = compare(states, baseline)
    args.report.write_text(render_report(changes, states), encoding="utf-8")
    save_snapshot(states, args.current)
    if args.changes_json:
        args.changes_json.write_text(
            json.dumps([asdict(c) for c in changes], indent=2, ensure_ascii=False)
            + "\n",
            encoding="utf-8",
        )
    if args.update:
        # --only keeps every other chain's baseline entry as it was.
        save_snapshot(states, keep=baseline if args.only else None)
        print(f"baseline written: {SNAPSHOT_JSON}", file=sys.stderr)

    if gh_out := os.environ.get("GITHUB_OUTPUT"):
        with open(gh_out, "a", encoding="utf-8") as f:
            f.write(f"changed={'true' if changes else 'false'}\n")
            f.write(f"count={len(changes)}\n")
    print(f"{len(changes)} change(s)", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

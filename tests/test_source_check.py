from app.source_check import (
    DISCOVERY,
    SourceState,
    compare,
    content_hash,
    load_sources,
    pick_link,
    render_report,
)


def _st(**kw: object) -> SourceState:
    base: dict[str, object] = {
        "name": "X",
        "url": "https://x.pl/a.pdf",
        "status": 200,
        "sha256": "h1",
    }
    base.update(kw)
    return SourceState(**base)  # type: ignore[arg-type]


def _kinds(states: list[SourceState], baseline: dict) -> list[str]:  # type: ignore[type-arg]
    return [c.kind for c in compare(states, baseline)]


BASE = {"X": {"url": "https://x.pl/a.pdf", "status": 200, "sha256": "h1"}}


def test_unchanged_source_reports_nothing() -> None:
    assert _kinds([_st()], BASE) == []


def test_content_hash_change() -> None:
    assert _kinds([_st(sha256="h2")], BASE) == ["content"]


def test_broken_and_fixed() -> None:
    assert _kinds([_st(status=404, sha256=None)], BASE) == ["broken"]
    assert _kinds([_st(status=None, error="ConnectError")], BASE) == ["broken"]
    gone = {"X": {"url": "https://x.pl/a.pdf", "status": 404, "sha256": None}}
    assert _kinds([_st()], gone) == ["fixed"]
    # Known-broken source stays quiet.
    assert _kinds([_st(status=404, sha256=None)], gone) == []


def test_new_source_and_edited_link() -> None:
    assert _kinds([_st()], {}) == ["new"]
    assert _kinds([_st(url="https://x.pl/b.pdf")], BASE) == ["new"]


def test_rotated_link_ignores_url_encoding() -> None:
    same = _st(url="https://x.pl/a%20b.pdf", discovered_url="https://x.pl/a b.pdf")
    base = {"X": {"url": "https://x.pl/a%20b.pdf", "status": 200, "sha256": "h1"}}
    assert _kinds([same], base) == []
    moved = _st(discovered_url="https://x.pl/c.pdf")
    assert _kinds([moved], BASE) == ["rotated"]


def test_discovery_error_only_reported_when_new() -> None:
    st = _st(discovery_error="no link")
    assert _kinds([st], BASE) == ["discovery"]
    base = {"X": {**BASE["X"], "discovery_error": "no link"}}
    assert _kinds([st], base) == []


def test_pick_link_matches_decoded_href() -> None:
    hrefs = [
        "/Wartosci",
        "https://cdn/x/Obowiazek_informacyjny.pdf",
        "https://cdn/x/Alergeny%20i%20Wartosci%20ZIMA_27_strona_apka.pdf",
    ]
    got = pick_link(
        hrefs, "https://www.saladstory.com/", DISCOVERY["Salad Story"].pattern
    )
    assert got is not None and "ZIMA_27" in got
    assert pick_link(["/a.pdf"], "https://x.pl/", r"nope") is None


def test_html_hash_ignores_scripts_and_cache_busters() -> None:
    a = b'<html><script>var n="1"</script><p>Kcal 100</p><img src="/a.png?v=1"></html>'
    b = b'<html><script>var n="2"</script><p>Kcal  100</p><img src="/a.png?v=2"></html>'
    c = b'<html><p>Kcal 120</p><img src="/a.png"></html>'
    assert content_hash(a, "text/html") == content_hash(b, "text/html")
    assert content_hash(a, "text/html") != content_hash(c, "text/html")
    assert content_hash(b"%PDF-1", "application/pdf") != content_hash(
        b"%PDF-2", "application/pdf"
    )


def test_discovery_names_exist_in_sources_csv() -> None:
    names = {n for n, _ in load_sources()}
    assert set(DISCOVERY) <= names


def test_report_lists_changes() -> None:
    states = [_st(sha256="h2")]
    md = render_report(compare(states, BASE), states)
    assert "Content changed" in md and "| X |" in md
    assert "All sources match" in render_report([], [_st()])

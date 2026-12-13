"""LLM fallback logic, with a fake client: these tests never call the API."""

import json
from types import SimpleNamespace
from typing import Any

from app.llm_fallback import (
    OUTPUT_SCHEMA,
    LlmExtraction,
    LlmItem,
    Usage,
    ask_claude,
    chains_from_approval,
    page_images,
    parse_chain_list,
    to_food_rows,
)

ISSUE = 'text\n<!-- llm-fallback-chains: ["Pasibus", "Salad Story"] -->\n'
KNOWN = {"Pasibus", "Salad Story", "Pan Precel", "KFC"}


def test_approval_without_names_takes_issue_list() -> None:
    assert chains_from_approval("/approve-llm", ISSUE) == "Pasibus, Salad Story"
    assert chains_from_approval("/approve-llm\nthanks", ISSUE) == "Pasibus, Salad Story"


def test_approval_with_names_and_non_approvals() -> None:
    assert chains_from_approval("/approve-llm Pasibus", ISSUE) == "Pasibus"
    assert chains_from_approval("looks good", ISSUE) is None
    assert chains_from_approval("/approve-llmx", ISSUE) is None


def test_parse_chain_list_is_lenient_about_case_and_accents() -> None:
    good, bad = parse_chain_list("pasibus, salad story,  Pan precel, Żabka", KNOWN)
    assert good == ["Pasibus", "Salad Story", "Pan Precel"]
    assert bad == ["Żabka"]


def test_to_food_rows_validates_and_estimates() -> None:
    ext = LlmExtraction(
        data_as_of="2026-12",
        items=[
            LlmItem(
                food_name="Z solą",
                size=None,
                kcal=265,
                protein=None,
                fats=None,
                carbs=52,
            ),
            LlmItem(
                food_name="No carbs",
                size=None,
                kcal=100,
                protein=None,
                fats=None,
                carbs=None,
            ),
        ],
    )
    rows, extracted = to_food_rows("Pan Precel", ext)
    assert extracted == 1 and len(rows) == 1
    assert (rows[0].protein, rows[0].fats) == (9.0, 3.0)

    bad = LlmExtraction(
        data_as_of=None,
        items=[
            LlmItem(
                food_name="Ok", size="30 g", kcal=400, protein=20, fats=16, carbs=44
            ),
            LlmItem(
                food_name="kJ not kcal",
                size=None,
                kcal=1670,
                protein=20,
                fats=16,
                carbs=44,
            ),
            LlmItem(
                food_name="No protein",
                size=None,
                kcal=400,
                protein=None,
                fats=16,
                carbs=44,
            ),
        ],
    )
    rows, extracted = to_food_rows("KFC", bad)
    assert extracted == 2 and [r.food_name for r in rows] == ["Ok"]


def test_page_images_picks_nutrition_tables() -> None:
    html = (
        '<img src="/logo.png">'
        '<img src="/uploads/Tabela-warto%C5%9Bci-od%C5%BCywczych.png">'
        '<img data-src="images/alergeny1.png">'
    )
    assert page_images(html, "https://x.pl/faq/") == [
        "https://x.pl/uploads/Tabela-warto%C5%9Bci-od%C5%BCywczych.png",
        "https://x.pl/faq/images/alergeny1.png",
    ]


class _FakeStream:
    def __init__(self, msg: Any) -> None:
        self.msg = msg

    def __enter__(self) -> "_FakeStream":
        return self

    def __exit__(self, *exc: object) -> None:
        return None

    def get_final_message(self) -> Any:
        return self.msg


def test_ask_claude_sends_schema_and_parses() -> None:
    sent: dict[str, Any] = {}
    item = {"food_name": "A", "size": None, "kcal": 400, "protein": 20, "fats": 16}
    payload = json.dumps({"data_as_of": None, "items": [{**item, "carbs": 44}]})
    msg = SimpleNamespace(
        stop_reason="end_turn",
        usage=SimpleNamespace(input_tokens=1000, output_tokens=200),
        content=[SimpleNamespace(type="text", text=payload)],
    )

    def stream(**kw: Any) -> _FakeStream:
        sent.update(kw)
        return _FakeStream(msg)

    client = SimpleNamespace(
        beta=SimpleNamespace(messages=SimpleNamespace(stream=stream))
    )
    ext, usage = ask_claude(
        client, model="claude-opus-5-5", effort="medium", blocks=[], prompt="p"
    )
    assert ext.items[0].food_name == "A"
    assert sent["output_config"]["format"]["schema"] is OUTPUT_SCHEMA
    assert sent["fallbacks"] == "default"
    assert usage.cost("claude-opus-5-5") == (1000 * 4 + 200 * 20) / 1e6
    assert Usage(1, 1).cost("unknown-model") is None

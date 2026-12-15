"""A card and its image-options window must always agree on the image (regression tests)."""
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient

import app.main as app_main
from app.config import Settings
from app.main import create_app
from app.models import ComparisonResult, ImageResult
from app.query import search_term


class FakeRedis:
    def __init__(self):
        self.values = {}

    async def get(self, key):
        return self.values.get(key)

    async def set(self, key, value, ex=None):
        self.values[key] = value

    async def ping(self):
        return True


def url_for(query: str) -> str:
    return f"https://img.example/{quote(query)}.jpg"


class RecordingProvider:
    """Returns an image that encodes the exact query, so any query difference changes the URL."""

    def __init__(self):
        self.queries = []

    async def search_images(self, query):
        self.queries.append(query)
        return ImageResult(image_url=url_for(query), thumbnail_url=url_for(query) + "?t", title=query)


@pytest.fixture
def make_client(tmp_path, monkeypatch):
    comparison_queries = []

    async def fake_comparison(self, query, limit):
        comparison_queries.append(query)
        return [
            ComparisonResult(provider="ddgs", title=f"{query} {n}", image_url=url_for(f"{query} {n}"))
            for n in range(1, 4)
        ]

    monkeypatch.setattr(app_main.DDGSProvider, "search_comparison", fake_comparison)

    def build(**overrides):
        provider = RecordingProvider()
        settings = Settings(
            use_manual_images=False,
            manual_images_file=str(tmp_path / "manual.json"),
            uploads_dir=str(tmp_path / "uploads"),
            board_state_file=str(tmp_path / "board_state.json"),
            icrawler_data_dir=str(tmp_path / "cmp"),
            **overrides,
        )
        application = create_app(settings=settings, redis_client=FakeRedis(), provider=provider)
        return TestClient(application), provider, comparison_queries

    return build


NAMES = ["Malenia (Elden Ring)", "Link (Zelda)", "Pikachu"]


@pytest.mark.parametrize("include_context", [True, False])
def test_card_and_options_show_the_same_image(make_client, include_context):
    client, _, _ = make_client(image_search_include_context=include_context)
    with client:
        cards = client.post("/api/v1/images", json={"queries": NAMES}).json()["results"]
        for name in NAMES:
            options = client.get("/api/v1/images/options", params={"q": name}).json()
            assert options["active"]["image_url"] == cards[name]["image_url"], name


def test_single_lookup_matches_the_batch(make_client):
    client, _, _ = make_client()
    with client:
        card = client.post("/api/v1/images", json={"queries": ["Malenia (Elden Ring)"]}).json()["results"]["Malenia (Elden Ring)"]
        single = client.get("/api/v1/image", params={"q": "Malenia (Elden Ring)"}).json()
        assert single["image_url"] == card["image_url"]


def test_options_on_a_cold_cache_decides_the_card_image_too(make_client):
    """Opening options first must not leave the card free to pick a different image later."""
    client, provider, _ = make_client()
    with client:
        active = client.get("/api/v1/images/options", params={"q": "Malenia (Elden Ring)"}).json()["active"]
        calls_after_options = len(provider.queries)
        card = client.post("/api/v1/images", json={"queries": ["Malenia (Elden Ring)"]}).json()["results"]["Malenia (Elden Ring)"]
        assert card["image_url"] == active["image_url"]
        assert len(provider.queries) == calls_after_options  # served from the cache, no new search


def test_context_is_part_of_the_search_by_default(make_client):
    client, provider, comparison = make_client()
    with client:
        client.post("/api/v1/images", json={"queries": ["Malenia (Elden Ring)"]})
        client.get("/api/v1/images/options", params={"q": "Malenia (Elden Ring)"})
    assert set(provider.queries) == {"Malenia Elden Ring"}
    assert comparison == ["Malenia Elden Ring"]


def test_context_can_be_switched_off_for_every_path(make_client):
    client, provider, comparison = make_client(image_search_include_context=False)
    with client:
        client.post("/api/v1/images", json={"queries": ["Malenia (Elden Ring)"]})
        client.get("/api/v1/images/options", params={"q": "Malenia (Elden Ring)"})
    assert set(provider.queries) == {"Malenia"}
    assert comparison == ["Malenia"]


def test_spacing_and_case_do_not_create_a_second_cache_entry(make_client):
    client, provider, _ = make_client()
    with client:
        client.post("/api/v1/images", json={"queries": ["Malenia  (Elden Ring) "]})
        client.post("/api/v1/images", json={"queries": ["malenia (elden ring)"]})
    assert len(provider.queries) == 1


def test_search_term():
    assert search_term("  Malenia   (Elden Ring) ", mode="full") == "Malenia (Elden Ring)"
    assert search_term("Malenia (Elden Ring)", include_context=False) == "Malenia"
    assert search_term("(Only Context)", include_context=False) == "(Only Context)"


def test_search_modes():
    assert search_term("Malenia (Elden Ring)", mode="words") == "Malenia Elden Ring"
    assert search_term("Malenia  (Elden Ring)", mode="full") == "Malenia (Elden Ring)"
    assert search_term("Malenia (Elden Ring)", mode="name") == "Malenia"
    assert search_term("Malenia (Elden Ring)", include_context=False) == "Malenia"
    assert search_term("(Only Context)", mode="words") == "Only Context"
    assert search_term("Pikachu", mode="words") == "Pikachu"


def test_default_mode_sends_words_and_card_matches_options(make_client):
    client, provider, _ = make_client()
    client.__enter__()
    card = client.post("/api/v1/images", json={"queries": ["Malenia (Elden Ring)"]}).json()["results"]["Malenia (Elden Ring)"]
    options = client.get("/api/v1/images/options", params={"q": "Malenia (Elden Ring)"}).json()
    assert provider.queries[0] == "Malenia Elden Ring"
    assert options["active"]["image_url"] == card["image_url"]
    client.__exit__(None, None, None)

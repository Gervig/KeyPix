"""Edits made in the card window must reach every page that reads the board and the image cache."""
import pytest
from fastapi.testclient import TestClient

import app.main as app_main
from app.config import Settings
from app.main import create_app
from app.models import ImageResult


class FakeRedis:
    def __init__(self):
        self.values = {}

    async def get(self, key):
        return self.values.get(key)

    async def set(self, key, value, ex=None):
        self.values[key] = value

    async def ping(self):
        return True


class Provider:
    async def search_images(self, query):
        return ImageResult(image_url=f"https://img.example/{query.replace(' ', '_')}.jpg", title=query)


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(app_main, "load_board", lambda _p: ([["Malenia (Elden Ring)", "Link (Zelda)"], ["Pikachu", ""]], ["Kirby"]))

    async def fake_comparison(self, query, limit):
        return []

    monkeypatch.setattr(app_main.DDGSProvider, "search_comparison", fake_comparison)
    settings = Settings(
        manual_images_file=str(tmp_path / "manual.json"),
        uploads_dir=str(tmp_path / "uploads"),
        board_file=str(tmp_path / "missing.xlsx"),
        board_state_file=str(tmp_path / "board_state.json"),
        icrawler_data_dir=str(tmp_path / "cmp"),
    )
    with TestClient(create_app(settings=settings, redis_client=FakeRedis(), provider=Provider())) as test_client:
        yield test_client


def card_image(client, name):
    return client.post("/api/v1/images", json={"queries": [name]}).json()["results"][name]["image_url"]


def test_selected_image_shows_on_the_card_everywhere(client):
    name = "Malenia (Elden Ring)"
    assert card_image(client, name).endswith("Malenia_Elden_Ring.jpg")
    client.post("/api/v1/images/select", json={"query": name, "image_url": "https://img.example/chosen.jpg"})
    assert card_image(client, name) == "https://img.example/chosen.jpg"


def test_selecting_replaces_an_existing_manual_image(client):
    name = "Link (Zelda)"
    client.post("/api/v1/images/manual", json={"query": name, "image_url": "https://img.example/manual.jpg"})
    assert card_image(client, name) == "https://img.example/manual.jpg"
    client.post("/api/v1/images/select", json={"query": name, "image_url": "https://img.example/other.jpg"})
    assert card_image(client, name) == "https://img.example/other.jpg"


def test_rename_updates_the_board_for_every_page(client):
    before = client.get("/api/v1/board").json()
    response = client.post("/api/v1/board/rename", json={"name": "Pikachu", "new_name": "Pikachu (Pokemon)"})
    assert response.status_code == 200
    body = response.json()
    assert body["grid"][1][0] == "Pikachu (Pokemon)"  # same slot, so same tier
    assert body["revision"] == before["revision"] + 1
    assert client.get("/api/v1/board").json()["grid"][1][0] == "Pikachu (Pokemon)"


def test_rename_a_todo_and_keep_the_manual_image(client):
    client.post("/api/v1/images/manual", json={"query": "Kirby", "image_url": "https://img.example/kirby.jpg"})
    body = client.post("/api/v1/board/rename", json={"name": "Kirby", "new_name": "Kirby (Nintendo)"}).json()
    assert body["todos"] == ["Kirby (Nintendo)"]
    assert card_image(client, "Kirby (Nintendo)") == "https://img.example/kirby.jpg"


def test_rename_rejects_duplicates_blank_and_unknown(client):
    assert client.post("/api/v1/board/rename", json={"name": "Pikachu", "new_name": "link (zelda)"}).status_code == 409
    assert client.post("/api/v1/board/rename", json={"name": "Pikachu", "new_name": "   "}).status_code == 422
    assert client.post("/api/v1/board/rename", json={"name": "Nobody", "new_name": "Somebody"}).status_code == 404


def test_rename_to_the_same_name_is_a_no_op(client):
    revision = client.get("/api/v1/board").json()["revision"]
    body = client.post("/api/v1/board/rename", json={"name": "Pikachu", "new_name": "Pikachu"}).json()
    assert body["revision"] == revision


# --- bulk rename of a whole context group -----------------------------------------------------------------------

def rename_context(client, old, new):
    return client.put("/api/v1/board/contexts/rename", json={"old_context": old, "new_context": new})


def test_rename_context_updates_board_slots_and_todos_in_place(client):
    client.post("/api/v1/board/todos", json={"name": "Zelda Two (Zelda)"})
    client.post("/api/v1/images/manual", json={"query": "Link (Zelda)", "image_url": "https://img.example/link.jpg"})
    before = client.get("/api/v1/board").json()
    response = rename_context(client, "Zelda", "The Legend of Zelda")
    assert response.status_code == 200
    body = response.json()
    assert body["grid"][0][1] == "Link (The Legend of Zelda)"  # same slot, so same tier
    assert body["grid"][0][0] == "Malenia (Elden Ring)"  # other contexts are untouched
    assert "Zelda Two (The Legend of Zelda)" in body["todos"]
    assert body["revision"] == before["revision"] + 1  # one revision for the whole group
    assert card_image(client, "Link (The Legend of Zelda)") == "https://img.example/link.jpg"
    assert client.get("/api/v1/board").json()["grid"][0][1] == "Link (The Legend of Zelda)"


def test_rename_context_only_matches_the_exact_context(client):
    client.post("/api/v1/board/todos", json={"name": "Navi (Zelda II)"})
    body = rename_context(client, "Zelda", "TLoZ").json()
    assert "Navi (Zelda II)" in body["todos"]


def test_rename_context_accepts_wrapping_brackets_and_extra_spaces(client):
    body = rename_context(client, "Zelda", "  (Hyrule   Saga)  ").json()
    assert body["grid"][0][1] == "Link (Hyrule Saga)"


def test_rename_context_to_the_same_name_is_a_no_op(client):
    revision = client.get("/api/v1/board").json()["revision"]
    assert rename_context(client, "Zelda", "Zelda").json()["revision"] == revision


def test_rename_context_rejects_blank_brackets_and_unknown(client):
    assert rename_context(client, "Zelda", "   ").status_code == 422
    assert rename_context(client, "Zelda", "A (B)").status_code == 422
    assert rename_context(client, "Nothing", "Something").status_code == 404


def test_rename_context_is_all_or_nothing_when_a_name_would_clash(client):
    client.post("/api/v1/board/todos", json={"name": "Link (Zelda II)"})
    before = client.get("/api/v1/board").json()
    response = rename_context(client, "Zelda", "Zelda II")
    assert response.status_code == 409
    assert "Link (Zelda II)" in response.json()["detail"]
    assert client.get("/api/v1/board").json() == before


def test_rename_context_can_merge_into_an_existing_context_without_clashes(client):
    body = rename_context(client, "Zelda", "Elden Ring").json()
    assert body["grid"][0][1] == "Link (Elden Ring)"


def test_rename_context_can_change_only_the_letter_case(client):
    body = rename_context(client, "Zelda", "ZELDA").json()
    assert body["grid"][0][1] == "Link (ZELDA)"

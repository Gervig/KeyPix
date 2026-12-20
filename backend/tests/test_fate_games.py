"""User-created "Choose your fate" games live in Redis only."""
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.fate_store import GAMES_KEY, MAX_GAMES


class FakeRedis:
    def __init__(self):
        self.values = {}
        self.hashes = {}
        self.broken = False

    async def get(self, key):
        return self.values.get(key)

    async def set(self, key, value, ex=None):
        self.values[key] = value

    async def ping(self):
        return True

    def _check(self):
        if self.broken:
            raise ConnectionError("redis down")

    async def hgetall(self, key):
        self._check()
        return dict(self.hashes.get(key, {}))

    async def hget(self, key, field):
        self._check()
        return self.hashes.get(key, {}).get(field)

    async def hset(self, key, field, value):
        self._check()
        self.hashes.setdefault(key, {})[field] = value
        return 1

    async def hdel(self, key, field):
        self._check()
        return 1 if self.hashes.get(key, {}).pop(field, None) is not None else 0

    async def hlen(self, key):
        self._check()
        return len(self.hashes.get(key, {}))


class Provider:
    async def search_images(self, query):
        raise AssertionError("not used")


@pytest.fixture
def redis_fake():
    return FakeRedis()


@pytest.fixture
def client(tmp_path, redis_fake):
    settings = Settings(
        manual_images_file=str(tmp_path / "manual.json"),
        uploads_dir=str(tmp_path / "uploads"),
        board_file=str(tmp_path / "missing.xlsx"),
        board_state_file=str(tmp_path / "board_state.json"),
        icrawler_data_dir=str(tmp_path / "cmp"),
    )
    with TestClient(create_app(settings=settings, redis_client=redis_fake, provider=Provider())) as test_client:
        yield test_client


KMK = {
    "title": "Kiss, Marry, Kill",
    "description": "Match each card to a slot.",
    "slots": [{"name": "Kiss", "rank": 2}, {"name": "Marry", "rank": 1}, {"name": "Kill", "rank": 3}],
}


def test_starts_empty(client):
    assert client.get("/api/v1/fate/games").json() == []


def test_create_list_get_roundtrip(client):
    created = client.post("/api/v1/fate/games", json=KMK)
    assert created.status_code == 201
    game = created.json()
    assert game["id"] and game["created_at"]
    assert [slot["name"] for slot in game["slots"]] == ["Kiss", "Marry", "Kill"]
    assert [slot["rank"] for slot in game["slots"]] == [2, 1, 3]
    assert client.get("/api/v1/fate/games").json() == [game]
    assert client.get(f"/api/v1/fate/games/{game['id']}").json() == game


def test_games_are_only_stored_in_redis(client, redis_fake, tmp_path):
    client.post("/api/v1/fate/games", json=KMK)
    assert len(redis_fake.hashes[GAMES_KEY]) == 1
    assert not any("Kiss" in path.read_text(errors="ignore") for path in tmp_path.rglob("*") if path.is_file())


def test_whitespace_is_collapsed_and_blank_values_rejected(client):
    messy = {**KMK, "title": "  Kiss,   Marry,  Kill ", "slots": [{"name": " A  b ", "rank": 1}, {"name": "C", "rank": 2}]}
    assert client.post("/api/v1/fate/games", json=messy).json()["title"] == "Kiss, Marry, Kill"
    blank = {**KMK, "title": "   "}
    assert client.post("/api/v1/fate/games", json=blank).status_code == 422
    blank_slot = {**KMK, "slots": [{"name": "  ", "rank": 1}, {"name": "B", "rank": 2}]}
    assert client.post("/api/v1/fate/games", json=blank_slot).status_code == 422


@pytest.mark.parametrize("slots", [
    [{"name": "Only", "rank": 1}],
    [{"name": str(i), "rank": 1} for i in range(6)],
    [{"name": "A", "rank": 0}, {"name": "B", "rank": 1}],
    [{"name": "A", "rank": 6}, {"name": "B", "rank": 1}],
])
def test_slot_count_and_rank_limits(client, slots):
    assert client.post("/api/v1/fate/games", json={**KMK, "slots": slots}).status_code == 422


def test_ranks_may_be_reused(client):
    game = {**KMK, "slots": [{"name": "A", "rank": 1}, {"name": "B", "rank": 1}]}
    assert client.post("/api/v1/fate/games", json=game).status_code == 201


def test_update_and_delete(client):
    game = client.post("/api/v1/fate/games", json=KMK).json()
    changed = {**KMK, "title": "Fuck, Marry, Avoid"}
    updated = client.put(f"/api/v1/fate/games/{game['id']}", json=changed).json()
    assert updated["title"] == "Fuck, Marry, Avoid"
    assert updated["id"] == game["id"] and updated["created_at"] == game["created_at"]
    assert client.delete(f"/api/v1/fate/games/{game['id']}").status_code == 204
    assert client.get(f"/api/v1/fate/games/{game['id']}").status_code == 404
    assert client.delete(f"/api/v1/fate/games/{game['id']}").status_code == 404
    assert client.put(f"/api/v1/fate/games/{game['id']}", json=KMK).status_code == 404


def test_listed_oldest_first(client):
    first = client.post("/api/v1/fate/games", json=KMK).json()
    second = client.post("/api/v1/fate/games", json={**KMK, "title": "Second"}).json()
    assert [game["id"] for game in client.get("/api/v1/fate/games").json()] == [first["id"], second["id"]]


def test_game_limit(client, redis_fake):
    redis_fake.hashes[GAMES_KEY] = {str(i): "{}" for i in range(MAX_GAMES)}
    assert client.post("/api/v1/fate/games", json=KMK).status_code == 409


def test_corrupt_entries_are_skipped(client, redis_fake):
    client.post("/api/v1/fate/games", json=KMK)
    redis_fake.hashes[GAMES_KEY]["bad"] = "not json"
    assert len(client.get("/api/v1/fate/games").json()) == 1


def test_redis_down_gives_503(client, redis_fake):
    redis_fake.broken = True
    assert client.get("/api/v1/fate/games").status_code == 503
    assert client.post("/api/v1/fate/games", json=KMK).status_code == 503
    assert client.delete("/api/v1/fate/games/x").status_code == 503

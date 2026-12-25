import json

from fastapi.testclient import TestClient

import app.main as main_module
from app.config import Settings
from app.main import create_app


class FakeRedis:
    async def ping(self):
        return True


def build_app(tmp_path, monkeypatch):
    calls = []
    def seed(_path):
        calls.append(True)
        return [
            ["A", "B", ""],
            ["C", "", "D"],
            ["", "E", "F"],
        ], ["G", "H"]
    monkeypatch.setattr(main_module, "load_board", seed)
    settings = Settings(
        board_file=str(tmp_path / "missing.xlsx"),
        board_state_file=str(tmp_path / "board_state.json"),
    )
    return create_app(settings=settings, redis_client=FakeRedis(), provider=None), calls


def test_seeding_and_second_get_does_not_reseed(tmp_path, monkeypatch):
    application, calls = build_app(tmp_path, monkeypatch)
    with TestClient(application) as client:
        first = client.get("/api/v1/board")
        second = client.get("/api/v1/board")
    assert first.status_code == second.status_code == 200
    assert first.json()["revision"] == 1
    assert len(calls) == 1


def test_layout_persists_across_app_recreation(tmp_path, monkeypatch):
    application, _ = build_app(tmp_path, monkeypatch)
    with TestClient(application) as client:
        state = client.get("/api/v1/board").json()
        grid = [row[:] for row in state["grid"]]
        grid[0][0], grid[0][2] = grid[0][2], grid[0][0]
        response = client.put("/api/v1/board/layout", json={
            "grid": grid,
            "todos": state["todos"],
            "base_revision": state["revision"],
        })
        assert response.status_code == 200
        revision = response.json()["revision"]
    application2, _ = build_app(tmp_path, monkeypatch)
    with TestClient(application2) as client:
        reloaded = client.get("/api/v1/board").json()
    assert reloaded["grid"][0][0] == ""
    assert reloaded["grid"][0][2] == "A"
    assert reloaded["revision"] == revision


def test_layout_rejects_missing_added_duplicate_and_wrong_shape(tmp_path, monkeypatch):
    application, _ = build_app(tmp_path, monkeypatch)
    with TestClient(application) as client:
        state = client.get("/api/v1/board").json()
        cases = [
            ([row[:] for row in state["grid"]], state["todos"][:-1]),
            ([row[:] for row in state["grid"]], [*state["todos"], "NEW"]),
            ([row[:] for row in state["grid"]], [*state["todos"], state["todos"][0]]),
            ([["A", "B"], ["C", "D"]], state["todos"]),
        ]
        for grid, todos in cases:
            response = client.put("/api/v1/board/layout", json={
                "grid": grid,
                "todos": todos,
                "base_revision": state["revision"],
            })
            assert response.status_code == 422


def test_layout_rejects_stale_revision(tmp_path, monkeypatch):
    application, _ = build_app(tmp_path, monkeypatch)
    with TestClient(application) as client:
        state = client.get("/api/v1/board").json()
        response = client.put("/api/v1/board/layout", json={
            "grid": state["grid"],
            "todos": state["todos"],
            "base_revision": state["revision"] - 1,
        })
        assert response.status_code == 409
        assert "board" in response.json()["detail"]


def test_add_delete_duplicate_blank_and_board_rules(tmp_path, monkeypatch):
    application, _ = build_app(tmp_path, monkeypatch)
    with TestClient(application) as client:
        state = client.get("/api/v1/board").json()
        assert client.post("/api/v1/board/todos", json={"name": "  X  "}).status_code == 200
        assert client.post("/api/v1/board/todos", json={"name": "  x "}).status_code == 409
        assert client.post("/api/v1/board/todos", json={"name": "   "}).status_code == 422
        deleted = client.delete("/api/v1/board/todos", params={"name": "X"})
        assert deleted.status_code == 200
        assert deleted.json()["revision"] > state["revision"]
        assert client.delete("/api/v1/board/todos", params={"name": "UNKNOWN"}).status_code == 404
        assert client.delete("/api/v1/board/todos", params={"name": "A"}).status_code == 409


def test_cors_preflight_allows_put_and_delete(tmp_path, monkeypatch):
    application, _ = build_app(tmp_path, monkeypatch)
    with TestClient(application) as client:
        response = client.options(
            "/api/v1/board/layout",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "PUT",
            },
        )
        assert response.status_code == 200
        assert "PUT" in response.headers["access-control-allow-methods"]
        response = client.options(
            "/api/v1/board/todos",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "DELETE",
            },
        )
        assert "DELETE" in response.headers["access-control-allow-methods"]


def test_corrupt_file_returns_500_and_is_not_overwritten(tmp_path, monkeypatch):
    state_path = tmp_path / "board_state.json"
    state_path.write_text("{broken", encoding="utf-8")
    original = state_path.read_text(encoding="utf-8")
    application, calls = build_app(tmp_path, monkeypatch)
    with TestClient(application) as client:
        response = client.get("/api/v1/board")
    assert response.status_code == 500
    assert calls == []
    assert state_path.read_text(encoding="utf-8") == original


def test_card_context_helpers():
    from app.board_store import card_context, clean_context, with_context

    assert card_context("Link (Zelda)") == "Zelda"
    assert card_context("Sandy (Sandy) (SDV)") == "SDV"
    assert card_context("Pikachu") == ""
    assert with_context("Link (Zelda)", "TLoZ") == "Link (TLoZ)"
    assert with_context("Sandy (Sandy) (SDV)", "Stardew") == "Sandy (Sandy) (Stardew)"
    assert clean_context(" (A  b) ") == "A b"

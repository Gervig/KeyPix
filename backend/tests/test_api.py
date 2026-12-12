from fastapi.testclient import TestClient
import base64
import io
from pathlib import Path

from PIL import Image

from app.models import ImageResult
from app.main import create_app
from app.providers import ProviderError
from app.config import Settings
from app.main import make_provider
from app.providers.ddgs_provider import DDGSProvider
from app.providers.icrawler_provider import ICrawlerProvider
from app.models import ComparisonResult


class FakeRedis:
    def __init__(self):
        self.values = {}

    async def get(self, key):
        return self.values.get(key)

    async def set(self, key, value, ex):
        self.values[key] = value

    async def ping(self):
        return True


class ReadFailingRedis(FakeRedis):
    async def get(self, key):
        raise ConnectionError("redis unavailable")


class WriteFailingRedis(FakeRedis):
    async def set(self, key, value, ex):
        raise ConnectionError("redis unavailable")


class PingFailingRedis(FakeRedis):
    async def ping(self):
        raise ConnectionError("redis unavailable")


class CountingProvider:
    calls = 0
    queries = []

    async def search_images(self, query):
        self.calls += 1
        self.queries.append(query)
        return ImageResult(image_url="https://example.com/image.jpg", title=query)


class EmptyProvider:
    async def search_images(self, query):
        return None


class FailingProvider:
    async def search_images(self, query):
        raise ProviderError


def build_app():
    return create_app(redis_client=FakeRedis(), provider=CountingProvider())


def test_health():
    with TestClient(build_app()) as client:
        assert client.get("/health").json()["status"] == "ok"


def test_query_validation():
    with TestClient(build_app()) as client:
        assert client.get("/api/v1/image?q=   ").status_code == 422
        assert client.get("/api/v1/image?q=").status_code == 422


def test_mock_lookup_returns_expected_shape():
    application = build_app()
    with TestClient(application) as client:
        response = client.get("/api/v1/image?q=orange%20cat")
        assert response.status_code == 200
        assert set(response.json()) >= {"query", "image_url", "cached"}
        second = client.get("/api/v1/image?q=ORANGE%20%20CAT")
        assert second.status_code == 200
        assert second.json()["cached"] is True
        assert application.state.provider.calls == 1


def test_empty_result_is_not_found():
    with TestClient(create_app(redis_client=FakeRedis(), provider=EmptyProvider())) as client:
        assert client.get("/api/v1/image?q=unknown").status_code == 404


def test_provider_failure_is_bad_gateway():
    with TestClient(create_app(redis_client=FakeRedis(), provider=FailingProvider())) as client:
        assert client.get("/api/v1/image?q=unknown").status_code == 502


def test_redis_read_failure_falls_back_to_provider():
    application = create_app(redis_client=ReadFailingRedis(), provider=CountingProvider())
    with TestClient(application) as client:
        response = client.get("/api/v1/image?q=orange%20cat")
    assert response.status_code == 200
    assert response.json()["cached"] is False
    assert application.state.provider.calls >= 1


def test_redis_write_failure_does_not_discard_provider_result():
    with TestClient(
        create_app(redis_client=WriteFailingRedis(), provider=CountingProvider())
    ) as client:
        response = client.get("/api/v1/image?q=orange%20cat")
    assert response.status_code == 200
    assert response.json()["image_url"] == "https://example.com/image.jpg"


def test_redis_read_failure_does_not_change_readiness():
    with TestClient(create_app(redis_client=PingFailingRedis(), provider=CountingProvider())) as client:
        assert client.get("/ready").status_code == 503


def test_provider_selection():
    assert isinstance(make_provider(Settings(image_provider="ddgs")), DDGSProvider)
    assert isinstance(make_provider(Settings(image_provider="icrawler_bing")), ICrawlerProvider)


def test_default_provider_is_ddgs():
    assert isinstance(make_provider(Settings()), DDGSProvider)


def test_comparison_provider_failure_is_isolated(monkeypatch):
    class FakeDDGS:
        def __init__(self, *args):
            pass

        async def search_comparison(self, query, limit):
            return [ComparisonResult(provider="ddgs", image_url="https://example.com/a.jpg")]

    class FakeCrawler:
        def __init__(self, *args):
            pass

        async def search_comparison(self, engine, query, limit):
            return [ComparisonResult(provider="icrawler_bing", local_path="bing/a.jpg")]

    monkeypatch.setattr("app.main.DDGSProvider", FakeDDGS)
    monkeypatch.setattr("app.main.ICrawlerProvider", FakeCrawler)
    with TestClient(build_app()) as client:
        response = client.get("/api/v1/compare?q=architecture&limit=5")
    assert response.status_code == 200
    groups = {group["provider"]: group for group in response.json()}
    assert groups["ddgs"]["results"]
    assert groups["icrawler_bing"]["results"]


def test_board_endpoint_loads_workbook_shape():
    with TestClient(build_app()) as client:
        response = client.get("/api/v1/board")
    assert response.status_code == 200
    body = response.json()
    assert len(body["grid"]) == 20
    assert len(body["grid"][0]) == 20
    assert body["grid"][19][19] == "Kitagawa Marin (Dress-up Darling)"
    assert body["todos"]


def test_batch_lookup_returns_cached_shape():
    application = build_app()
    with TestClient(application) as client:
        response = client.post(
            "/api/v1/images",
            json={"queries": ["orange cat", "orange cat"]},
        )
        assert response.status_code == 200
        assert response.json()["results"]["orange cat"]["image_url"]
        assert application.state.provider.calls == 1


def test_batch_lookup_allows_cors_preflight():
    with TestClient(build_app()) as client:
        response = client.options(
            "/api/v1/images",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )
    assert response.status_code == 200
    assert response.headers["access-control-allow-methods"] == "GET, POST"


def test_batch_lookup_accepts_full_board_plus_todos():
    application = build_app()
    queries = [f"cell {index}" for index in range(412)]
    with TestClient(application) as client:
        response = client.post("/api/v1/images", json={"queries": queries})
    assert response.status_code == 200
    assert len(response.json()["results"]) == 412


def test_batch_lookup_searches_without_parenthetical_suffix():
    application = build_app()
    with TestClient(application) as client:
        response = client.post(
            "/api/v1/images",
            json={"queries": ["Kitagawa Marin (Dress-up Darling)"]},
        )
    assert response.status_code == 200
    body = response.json()
    assert body["results"]["Kitagawa Marin (Dress-up Darling)"]["title"] == "Kitagawa Marin"
    assert application.state.provider.queries[-1] == "Kitagawa Marin"


def test_batch_lookup_preserves_thumbnail_url():
    class ThumbnailProvider:
        async def search_images(self, query):
            return ImageResult(
                image_url="https://example.com/original.jpg",
                thumbnail_url="https://example.com/thumb.jpg",
            )

    with TestClient(
        create_app(redis_client=FakeRedis(), provider=ThumbnailProvider())
    ) as client:
        response = client.post("/api/v1/images", json={"queries": ["character"]})
    assert response.status_code == 200
    assert response.json()["results"]["character"]["thumbnail_url"] == "https://example.com/thumb.jpg"


def test_manual_image_override_and_crop(tmp_path):
    settings = Settings(
        manual_images_file=str(tmp_path / "manual_images.json"),
        uploads_dir=str(tmp_path / "uploads"),
        use_manual_images=True,
    )
    application = create_app(
        settings=settings,
        redis_client=FakeRedis(),
        provider=CountingProvider(),
    )
    with TestClient(application) as client:
        manual = client.post(
            "/api/v1/images/manual",
            json={
                "query": "Rebecca",
                "image_url": "https://example.com/rebecca.jpg",
            },
        )
        assert manual.status_code == 200
        crop = client.post(
            "/api/v1/images/crop",
            json={
                "query": "Rebecca",
                "image_url": "https://example.com/rebecca.jpg",
                "crop": {"x": 0.2, "y": 0.1, "width": 0.5, "height": 0.5},
            },
        )
        assert crop.status_code == 200
        batch = client.post("/api/v1/images", json={"queries": ["Rebecca"]})
        assert batch.status_code == 200
        result = batch.json()["results"]["Rebecca"]
        assert result["image_url"] == "https://example.com/rebecca.jpg"
        assert result["manual"] is True
        assert result["crop"]["width"] == 0.5


def test_manual_upload_is_stored_under_search_key(tmp_path):
    settings = Settings(
        manual_images_file=str(tmp_path / "manual_images.json"),
        uploads_dir=str(tmp_path / "uploads"),
        use_manual_images=True,
    )
    application = create_app(
        settings=settings,
        redis_client=FakeRedis(),
        provider=CountingProvider(),
    )
    with TestClient(application) as client:
        response = client.post(
            "/api/v1/images/upload",
            json={
                "query": "Rebecca",
                "filename": "rebecca.png",
                "content_base64": "aGVsbG8=",
            },
        )
        replacement = client.post(
            "/api/v1/images/upload",
            json={
                "query": "Rebecca",
                "filename": "replacement.png",
                "content_base64": "aGVsbG8=",
            },
        )
    assert response.status_code == 200
    body = response.json()
    assert body["image_url"].startswith("/uploads/rebecca_")
    assert replacement.status_code == 200
    assert replacement.json()["image_url"] != body["image_url"]


def test_missing_manual_upload_file_is_ignored(tmp_path):
    manual_path = tmp_path / "manual_images.json"
    manual_path.write_text(
        '{"rebecca": {"value": "/uploads/missing.jpg", "manual": true}}',
        encoding="utf-8",
    )
    settings = Settings(
        manual_images_file=str(manual_path),
        uploads_dir=str(tmp_path / "uploads"),
        use_manual_images=True,
    )
    application = create_app(
        settings=settings,
        redis_client=FakeRedis(),
        provider=CountingProvider(),
    )
    with TestClient(application) as client:
        response = client.post(
            "/api/v1/images",
            json={"queries": ["Rebecca"]},
        )
    assert response.status_code == 200
    result = response.json()["results"]["Rebecca"]
    assert result["manual"] is False


def test_save_crop_creates_cropped_upload(tmp_path):
    settings = Settings(
        manual_images_file=str(tmp_path / "manual_images.json"),
        uploads_dir=str(tmp_path / "uploads"),
        use_manual_images=True,
    )
    application = create_app(
        settings=settings,
        redis_client=FakeRedis(),
        provider=CountingProvider(),
    )
    output = io.BytesIO()
    Image.new("RGB", (100, 100), "blue").save(output, format="PNG")
    encoded = base64.b64encode(output.getvalue()).decode("ascii")

    with TestClient(application) as client:
        upload = client.post(
            "/api/v1/images/upload",
            json={
                "query": "Rebecca",
                "filename": "rebecca.png",
                "content_base64": encoded,
            },
        )
        assert upload.status_code == 200
        uploaded_url = upload.json()["image_url"]
        saved = client.post(
            "/api/v1/images/save",
            json={
                "query": "Rebecca",
                "image_url": uploaded_url,
                "crop_enabled": True,
                "crop": {"x": 0.2, "y": 0.2, "width": 0.6, "height": 0.6},
            },
        )
    assert saved.status_code == 200
    body = saved.json()
    assert body["image_url"].startswith("/uploads/rebecca_crop_")


def test_save_crop_uses_requested_vertical_position(tmp_path):
    settings = Settings(
        manual_images_file=str(tmp_path / "manual_images.json"),
        uploads_dir=str(tmp_path / "uploads"),
        use_manual_images=True,
    )
    application = create_app(
        settings=settings,
        redis_client=FakeRedis(),
        provider=CountingProvider(),
    )
    source = Image.new("RGB", (100, 100), "white")
    pixels = source.load()
    for y in range(100):
        for x in range(100):
            pixels[x, y] = (255, 0, 0) if y < 50 else (0, 0, 255)
    output = io.BytesIO()
    source.save(output, format="PNG")
    encoded = base64.b64encode(output.getvalue()).decode("ascii")

    with TestClient(application) as client:
        upload = client.post(
            "/api/v1/images/upload",
            json={"query": "position", "filename": "position.png", "content_base64": encoded},
        )
        uploaded_url = upload.json()["image_url"]
        upper = client.post(
            "/api/v1/images/save",
            json={
                "query": "position",
                "image_url": uploaded_url,
                "crop_enabled": True,
                "center_x": 0.5,
                "center_y": 0.25,
                "zoom": 1,
            },
        )
        upper_url = upper.json()["image_url"]
        upper_path = (tmp_path / "uploads" / Path(upper_url).name).resolve()
        upper_crop = Image.open(upper_path)
        assert upper_crop.getpixel((20, 20))[0] > 200

import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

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


class StubProvider:
    async def search_images(self, query):
        return ImageResult(image_url="https://example.com/image.jpg", title=query)


def wide_jpeg() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (800, 400), (200, 30, 30)).save(buffer, format="JPEG")
    return buffer.getvalue()


@pytest.fixture
def client(tmp_path, monkeypatch):
    calls = []

    class FakeResponse:
        content = wide_jpeg()

        def raise_for_status(self):
            return None

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def get(self, url):
            calls.append(url)
            return FakeResponse()

    monkeypatch.setattr(app_main.httpx, "AsyncClient", FakeClient)
    settings = Settings(
        manual_images_file=str(tmp_path / "manual_images.json"),
        uploads_dir=str(tmp_path / "uploads"),
        use_manual_images=True,
    )
    application = create_app(settings=settings, redis_client=FakeRedis(), provider=StubProvider())
    with TestClient(application) as test_client:
        test_client.calls = calls
        yield test_client


def test_thumbnail_is_square_small_and_cached(client):
    url = "https://example.com/big.jpg"
    first = client.get("/api/v1/images/thumb", params={"url": url, "size": 120})
    assert first.status_code == 200
    assert first.headers["content-type"] == "image/jpeg"
    assert "immutable" in first.headers["cache-control"]
    assert Image.open(io.BytesIO(first.content)).size == (120, 120)
    second = client.get("/api/v1/images/thumb", params={"url": url, "size": 120})
    assert second.content == first.content
    assert client.calls == [url]  # the second request came from disk


def test_thumbnail_rejects_non_http_urls(client):
    assert client.get("/api/v1/images/thumb", params={"url": "file:///etc/passwd"}).status_code == 422
    assert client.get("/api/v1/images/thumb", params={"url": "/uploads/x.jpg"}).status_code == 422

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

    class FakeStream:
        status_code = 200

        def raise_for_status(self):
            return None

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def aiter_bytes(self):
            yield wide_jpeg()

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        def stream(self, method, url, headers=None):
            calls.append(url)
            return FakeStream()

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
    assert client.get("/api/v1/images/thumb", params={"url": "ftp://example.com/x.jpg"}).status_code == 422
    assert client.get("/api/v1/images/thumb", params={"url": "/etc/passwd"}).status_code == 422


def test_local_upload_is_shrunk_from_disk(client, tmp_path):
    uploads = tmp_path / "uploads"
    uploads.mkdir(exist_ok=True)
    big = io.BytesIO()
    Image.new("RGB", (1600, 800), (10, 120, 220)).save(big, format="JPEG")
    (uploads / "big.jpg").write_bytes(big.getvalue())
    response = client.get("/api/v1/images/thumb", params={"url": "/uploads/big.jpg", "size": 64})
    assert response.status_code == 200
    assert Image.open(io.BytesIO(response.content)).size == (64, 64)
    assert client.calls == []  # nothing was downloaded
    assert client.get("/api/v1/images/thumb", params={"url": "/uploads/missing.jpg"}).status_code == 404
    assert client.get("/api/v1/images/thumb", params={"url": "/uploads/../secret.jpg"}).status_code in (404, 422)


def test_thumbnail_focus_picks_which_part_is_kept(client, tmp_path):
    uploads = tmp_path / "uploads"
    uploads.mkdir(exist_ok=True)
    wide = Image.new("RGB", (400, 100), (255, 0, 0))
    wide.paste((0, 0, 255), (300, 0, 400, 100))  # the right quarter is blue
    buffer = io.BytesIO()
    wide.save(buffer, format="PNG")
    (uploads / "wide.png").write_bytes(buffer.getvalue())
    left = Image.open(io.BytesIO(client.get("/api/v1/images/thumb", params={"url": "/uploads/wide.png", "size": 50, "fx": 0}).content))
    right = Image.open(io.BytesIO(client.get("/api/v1/images/thumb", params={"url": "/uploads/wide.png", "size": 50, "fx": 1}).content))
    assert left.getpixel((25, 25))[0] > 200  # red
    assert right.getpixel((25, 25))[2] > 200  # blue


def animated(format_name: str) -> bytes:
    frames = [Image.new("RGB", (300, 200), colour) for colour in ("red", "blue", "green")]
    buffer = io.BytesIO()
    frames[0].save(buffer, format=format_name, save_all=True, append_images=frames[1:], duration=100, loop=0)
    return buffer.getvalue()


@pytest.mark.parametrize("format_name", ["GIF", "WEBP"])
def test_animated_images_become_a_still_thumbnail(format_name):
    data = app_main.make_thumbnail(animated(format_name), 100)
    with Image.open(io.BytesIO(data)) as thumb:
        assert thumb.size == (100, 100)


def test_start_of_a_cut_off_gif_still_gives_a_thumbnail():
    data = animated("GIF")
    assert app_main.make_thumbnail(data[: len(data) * 3 // 4], 100)


@pytest.mark.asyncio
async def test_download_retries_with_a_referer_when_refused():
    seen = []

    class Stream:
        def __init__(self, status):
            self.status_code = status

        def raise_for_status(self):
            if self.status_code >= 400:
                raise ValueError("refused")

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def aiter_bytes(self):
            yield b"image-bytes"

    class Client:
        def stream(self, method, url, headers=None):
            seen.append(headers)
            return Stream(403 if not headers else 200)

    assert await app_main.download_image(Client(), "https://cdn.example.com/a/b.gif") == b"image-bytes"
    assert seen == [{}, {"Referer": "https://cdn.example.com/"}]

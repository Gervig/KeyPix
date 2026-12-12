import base64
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


def position_png(width: int, height: int) -> str:
    """Base64 PNG whose red channel encodes x and green channel encodes y."""
    image = Image.new("RGB", (width, height))
    pixels = image.load()
    for y in range(height):
        for x in range(width):
            pixels[x, y] = (round(x * 255 / (width - 1)), round(y * 255 / (height - 1)), 0)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode()


@pytest.fixture
def client(tmp_path, monkeypatch):
    async def no_network(self, query, limit):
        return []

    monkeypatch.setattr(app_main.DDGSProvider, "search_comparison", no_network)
    settings = Settings(
        manual_images_file=str(tmp_path / "manual_images.json"),
        uploads_dir=str(tmp_path / "uploads"),
        use_manual_images=True,
    )
    application = create_app(settings=settings, redis_client=FakeRedis(), provider=StubProvider())
    with TestClient(application) as test_client:
        test_client.uploads = tmp_path / "uploads"
        yield test_client


def upload_wide_image(client) -> str:
    response = client.post(
        "/api/v1/images/upload",
        json={"query": "Wide", "filename": "wide.png", "content_base64": position_png(400, 200)},
    )
    assert response.status_code == 200
    return response.json()["image_url"]


def save(client, image_url, crop):
    return client.post(
        "/api/v1/images/save",
        json={"query": "Wide", "image_url": image_url, "crop_enabled": True, "crop": crop},
    )


def test_save_crops_exactly_the_requested_rectangle(client):
    source = upload_wide_image(client)
    response = save(client, source, {"x": 0.25, "y": 0.1, "width": 0.2, "height": 0.4})
    assert response.status_code == 200
    body = response.json()
    # The saved file is already cropped, so the board must not crop it again.
    assert body["crop"] is None
    saved = Image.open(client.uploads / body["image_url"].rsplit("/", 1)[-1]).convert("RGB")
    assert saved.size == (80, 80)
    red, green, _ = saved.getpixel((0, 0))
    assert abs(red - 100 * 255 / 399) <= 4  # left edge = 100px
    assert abs(green - 20 * 255 / 199) <= 4  # top edge = 20px


def test_crop_is_kept_inside_the_image(client):
    source = upload_wide_image(client)
    response = save(client, source, {"x": 0.9, "y": 0.9, "width": 0.5, "height": 0.5})
    assert response.status_code == 200
    saved = Image.open(client.uploads / response.json()["image_url"].rsplit("/", 1)[-1])
    assert saved.size == (100, 100)


def test_options_work_for_a_cell_that_has_a_saved_crop(client):
    """Regression: reopening a cropped cell used to 500 with NameError: ComparisonResult."""
    source = upload_wide_image(client)
    saved_url = save(client, source, {"x": 0.25, "y": 0.1, "width": 0.2, "height": 0.4}).json()["image_url"]
    response = client.get("/api/v1/images/options", params={"q": "Wide"})
    assert response.status_code == 200
    body = response.json()
    assert body["active"]["image_url"] == saved_url
    assert any(item["provider"] == "manual" and item["image_url"] == saved_url for item in body["results"])


def test_new_crop_filename_never_overwrites_an_existing_one(client):
    source = upload_wide_image(client)
    crop = {"x": 0.0, "y": 0.0, "width": 0.5, "height": 0.5}
    names = [save(client, source, crop).json()["image_url"] for _ in range(2)]
    (client.uploads / names[0].rsplit("/", 1)[-1]).unlink()
    third = save(client, source, crop).json()["image_url"]
    assert third not in names

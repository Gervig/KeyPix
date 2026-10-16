from fastapi.testclient import TestClient

from app.models import ImageResult
from app.main import create_app
from app.providers import ProviderError


class FakeRedis:
    def __init__(self):
        self.values = {}

    async def get(self, key):
        return self.values.get(key)

    async def set(self, key, value, ex):
        self.values[key] = value

    async def ping(self):
        return True


class CountingProvider:
    calls = 0

    async def search_images(self, query):
        self.calls += 1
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

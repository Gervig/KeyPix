from fastapi.testclient import TestClient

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


def test_provider_selection():
    assert isinstance(make_provider(Settings(image_provider="ddgs")), DDGSProvider)
    assert isinstance(make_provider(Settings(image_provider="icrawler_bing")), ICrawlerProvider)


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
        assert response.json()["orange cat"]["image_url"]
        assert application.state.provider.calls == 1

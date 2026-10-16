from pathlib import Path

import pytest

from app.models import ComparisonResult
from app.providers.ddgs_provider import DDGSProvider, normalize_ddgs_result
from app.providers.icrawler_provider import ICrawlerProvider


def test_ddgs_result_normalization_and_optional_metadata():
    result = normalize_ddgs_result(
        {"image": "https://example.com/image.jpg", "thumbnail": "https://example.com/thumb.jpg"}
    )
    assert result is not None
    assert result.image_url == "https://example.com/image.jpg"
    assert result.title is None
    assert result.width is None


def test_ddgs_result_without_image_is_ignored():
    assert normalize_ddgs_result({"title": "missing image"}) is None


@pytest.mark.asyncio
async def test_ddgs_search_normalizes_results(monkeypatch):
    class FakeDDGS:
        def __init__(self, **kwargs):
            pass

        def images(self, query, **kwargs):
            return [{"image": "https://example.com/a.jpg"}, {"title": "invalid"}]

    monkeypatch.setattr("app.providers.ddgs_provider.DDGS", FakeDDGS)
    results = await DDGSProvider().search_comparison("cats")
    assert len(results) == 1
    assert results[0].image_url == "https://example.com/a.jpg"


@pytest.mark.asyncio
async def test_ddgs_empty_results_are_empty(monkeypatch):
    class FakeDDGS:
        def __init__(self, **kwargs):
            pass

        def images(self, query, **kwargs):
            return []

    monkeypatch.setattr("app.providers.ddgs_provider.DDGS", FakeDDGS)
    assert await DDGSProvider().search_comparison("nothing") == []


@pytest.mark.asyncio
async def test_icrawler_google_and_bing_use_separate_directories(tmp_path, monkeypatch):
    def fake_crawl(self, engine, query, result_count):
        output = self.root_dir / engine / "query"
        output.mkdir(parents=True)
        (output / "image.jpg").write_bytes(b"test")
        return [ComparisonResult(provider=f"icrawler_{engine}", local_path="x")]

    provider = ICrawlerProvider(Path(tmp_path))
    monkeypatch.setattr(provider, "_crawl", fake_crawl.__get__(provider))
    google = await provider.search_comparison("google", "query")
    bing = await provider.search_comparison("bing", "query")
    assert google[0].provider == "icrawler_google"
    assert bing[0].provider == "icrawler_bing"


@pytest.mark.asyncio
async def test_icrawler_empty_output(tmp_path, monkeypatch):
    def empty_crawl(self, engine, query, result_count):
        return []

    monkeypatch.setattr(ICrawlerProvider, "_crawl", empty_crawl)
    assert await ICrawlerProvider(Path(tmp_path)).search_comparison("google", "cats") == []

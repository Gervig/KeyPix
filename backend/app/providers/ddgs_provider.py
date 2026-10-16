import asyncio
import logging
from collections.abc import Mapping
from typing import Any

from ddgs import DDGS

from ..models import ComparisonResult, ImageResult
from ..providers import ProviderError

logger = logging.getLogger(__name__)


def normalize_ddgs_result(item: Mapping[str, Any]) -> ComparisonResult | None:
    image_url = item.get("image") or item.get("original")
    if not isinstance(image_url, str) or not image_url:
        return None
    return ComparisonResult(
        provider="ddgs",
        title=item.get("title") if isinstance(item.get("title"), str) else None,
        image_url=image_url,
        thumbnail_url=item.get("thumbnail")
        if isinstance(item.get("thumbnail"), str)
        else None,
        source_url=item.get("url") if isinstance(item.get("url"), str) else None,
        width=item.get("width") if isinstance(item.get("width"), int) else None,
        height=item.get("height") if isinstance(item.get("height"), int) else None,
    )


class DDGSProvider:
    """Remote image references from the public ddgs package."""

    def __init__(self, result_count: int = 20, timeout_seconds: float = 15):
        self.result_count = result_count
        self.timeout_seconds = timeout_seconds

    def _search(self, query: str, result_count: int) -> list[ComparisonResult]:
        try:
            rows = DDGS(timeout=self.timeout_seconds).images(
                query, max_results=result_count
            )
            return [
                result
                for row in rows
                if (result := normalize_ddgs_result(row)) is not None
            ]
        except Exception as exc:
            logger.warning("DDGS image search failed: %s", type(exc).__name__)
            raise ProviderError from exc

    async def search_comparison(
        self, query: str, result_count: int | None = None
    ) -> list[ComparisonResult]:
        if result_count is not None:
            return await asyncio.to_thread(self._search, query, result_count)
        return await asyncio.to_thread(self._search, query, self.result_count)

    async def search_images(self, query: str) -> ImageResult | None:
        results = await self.search_comparison(query, 1)
        if not results:
            return None
        result = results[0]
        if result.image_url is None:
            return None
        return ImageResult(
            image_url=result.image_url,
            thumbnail_url=result.thumbnail_url,
            source_url=result.source_url,
            title=result.title,
            width=result.width,
            height=result.height,
        )

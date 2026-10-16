import logging
from typing import Protocol

import httpx

from .models import ImageResult

logger = logging.getLogger(__name__)


class ImageProvider(Protocol):
    async def search_images(self, query: str) -> ImageResult | None: ...


class MockImageProvider:
    """Deterministic local provider; it never represents a real search."""

    async def search_images(self, query: str) -> ImageResult | None:
        from urllib.parse import quote

        if query.casefold().strip() in {"nothing", "no result"}:
            return None
        slug = quote(query.strip().replace(" ", "-"), safe="")
        return ImageResult(
            image_url=f"https://images.unsplash.com/photo-1500534623283-312aade485b7?w=1200&auto=format&fit=crop&q=80&keypix={slug}",
            source_url="https://unsplash.com/",
            title=f"Mock image for {query.strip()}",
            width=1200,
            height=800,
        )


class SerpApiProvider:
    def __init__(self, api_key: str, timeout_seconds: float = 8):
        self.api_key = api_key
        self.timeout = httpx.Timeout(timeout_seconds)

    async def search_images(self, query: str) -> ImageResult | None:
        try:
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                response = await client.get(
                    "https://serpapi.com/search.json",
                    params={"engine": "google_images", "q": query, "api_key": self.api_key},
                )
                response.raise_for_status()
                data = response.json()
            item = next(
                (
                    candidate
                    for candidate in data.get("images_results", [])
                    if candidate.get("original")
                ),
                None,
            )
            if item is None:
                return None
            return ImageResult(
                image_url=item["original"],
                source_url=item.get("link"),
                title=item.get("title"),
                width=item.get("original_width"),
                height=item.get("original_height"),
            )
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            logger.warning("Image provider request failed: %s", type(exc).__name__)
            raise ProviderError from exc


class ProviderError(Exception):
    """A safe, client-independent provider failure."""

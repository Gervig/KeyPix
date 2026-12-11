"""Independent image-search provider implementations."""

from typing import Protocol

from ..models import ImageResult
from ..query import image_query


class ImageProvider(Protocol):
    async def search_images(self, query: str) -> ImageResult | None: ...


class ProviderError(Exception):
    """A safe, client-independent provider failure."""


class MockImageProvider:
    """Deterministic local provider; it never represents a real search."""

    async def search_images(self, query: str) -> ImageResult | None:
        if query.casefold().strip() in {"nothing", "no result"}:
            return None
        from urllib.parse import quote

        search_query = image_query(query)
        return ImageResult(
            image_url=(
                "https://placehold.co/1200x800/171917/d6f25d.jpg?text="
                + quote(search_query or "KeyPix")
            ),
            title=f"Mock image for {search_query}",
        )

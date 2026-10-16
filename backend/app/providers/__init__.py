"""Independent image-search provider implementations."""

from typing import Protocol

from ..models import ImageResult


class ImageProvider(Protocol):
    async def search_images(self, query: str) -> ImageResult | None: ...


class ProviderError(Exception):
    """A safe, client-independent provider failure."""


class MockImageProvider:
    """Deterministic local provider; it never represents a real search."""

    async def search_images(self, query: str) -> ImageResult | None:
        if query.casefold().strip() in {"nothing", "no result"}:
            return None
        return ImageResult(
            image_url="https://placehold.co/1200x800/171917/d6f25d.jpg?text=KeyPix",
            title=f"Mock image for {query.strip()}",
        )

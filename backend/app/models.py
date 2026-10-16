from datetime import datetime, timezone

from pydantic import BaseModel, HttpUrl


class ImageResult(BaseModel):
    image_url: HttpUrl
    source_url: HttpUrl | None = None
    title: str | None = None
    width: int | None = None
    height: int | None = None


class CachedImage(ImageResult):
    normalized_query: str
    cached_at: datetime


class ImageResponse(ImageResult):
    query: str
    cached: bool


def cache_timestamp() -> datetime:
    return datetime.now(timezone.utc)

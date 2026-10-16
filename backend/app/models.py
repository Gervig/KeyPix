from datetime import datetime, timezone

from pydantic import BaseModel, Field, HttpUrl


class ImageResult(BaseModel):
    image_url: HttpUrl
    thumbnail_url: HttpUrl | None = None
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


class ComparisonResult(BaseModel):
    provider: str
    title: str | None = None
    image_url: str | None = None
    thumbnail_url: str | None = None
    source_url: str | None = None
    local_path: str | None = None
    width: int | None = None
    height: int | None = None


class ProviderComparison(BaseModel):
    provider: str
    results: list[ComparisonResult] = Field(default_factory=list)
    error: str | None = None


class ImageBatchRequest(BaseModel):
    queries: list[str] = Field(min_length=1, max_length=1000)


class ImageBatchResponse(BaseModel):
    provider: str
    results: dict[str, ImageResponse | None]


class BoardResponse(BaseModel):
    grid: list[list[str]]
    todos: list[str]


def cache_timestamp() -> datetime:
    return datetime.now(timezone.utc)

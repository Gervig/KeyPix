from datetime import datetime, timezone

from pydantic import BaseModel, Field


class ImageResult(BaseModel):
    image_url: str
    thumbnail_url: str | None = None
    source_url: str | None = None
    title: str | None = None
    width: int | None = None
    height: int | None = None
    crop: dict[str, float] | None = None
    manual: bool = False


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




class ImageBatchRequest(BaseModel):
    queries: list[str] = Field(min_length=1, max_length=1000)


class ImageBatchResponse(BaseModel):
    provider: str
    results: dict[str, ImageResponse | None]


class BoardResponse(BaseModel):
    grid: list[list[str]]
    todos: list[str]
    revision: int


class BoardLayoutRequest(BaseModel):
    grid: list[list[str]]
    todos: list[str]
    base_revision: int


class BoardTodoRequest(BaseModel):
    name: str


class BoardRenameRequest(BaseModel):
    name: str
    new_name: str


class BoardContextRenameRequest(BaseModel):
    old_context: str
    new_context: str


class ImageSelectionRequest(BaseModel):
    query: str
    image_url: str
    thumbnail_url: str | None = None
    title: str | None = None


class ManualImageRequest(BaseModel):
    query: str
    image_url: str


class UploadImageRequest(BaseModel):
    query: str
    filename: str
    content_base64: str


class CropRequest(BaseModel):
    query: str
    image_url: str
    crop: dict[str, float]


class CropRect(BaseModel):
    """Crop rectangle as fractions of the source image's width and height."""

    x: float = Field(allow_inf_nan=False)
    y: float = Field(allow_inf_nan=False)
    width: float = Field(allow_inf_nan=False, gt=0)
    height: float = Field(allow_inf_nan=False, gt=0)


class SaveImageRequest(BaseModel):
    query: str
    image_url: str
    fallback_url: str | None = None
    crop_enabled: bool = False
    crop: CropRect | None = None
    center_x: float = 0.5
    center_y: float = 0.5
    zoom: float = 1


class ImageOptionsResponse(BaseModel):
    query: str
    active: ImageResult | None = None
    results: list[ComparisonResult] = Field(default_factory=list)


def cache_timestamp() -> datetime:
    return datetime.now(timezone.utc)


class FateSlot(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    # 1 = the slot that should get the best card. Several slots may share a rank.
    rank: int = Field(ge=1, le=5)


class FateGameInput(BaseModel):
    """A user-created "Choose your fate" question, e.g. Kiss / Marry / Kill."""

    title: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=600)
    slots: list[FateSlot] = Field(min_length=2, max_length=5)


class FateGame(FateGameInput):
    id: str
    created_at: datetime

from functools import lru_cache
from pathlib import Path

from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    redis_url: str = "redis://localhost:6379/0"
    cache_ttl_seconds: int = Field(default=604800, ge=1)
    image_provider: str = "ddgs"
    ddgs_result_count: int = Field(default=20, ge=1, le=100)
    icrawler_result_count: int = Field(default=10, ge=1, le=100)
    icrawler_data_dir: str = "data/comparison"
    icrawler_timeout_seconds: float = Field(default=60, gt=0)
    board_file: str = "docs/diamond_tier_list.xlsx"
    board_state_file: str = "data/board_state.json"
    provider_timeout_seconds: float = Field(default=8, gt=0)
    cors_origins: str = "http://localhost:5173"
    use_manual_images: bool = True
    # Search for "Name (Context)" as written in the workbook. False searches the bare name.
    image_search_include_context: bool = True
    image_search_mode: Literal["words", "full", "name"] = "words"
    manual_images_file: str = "data/manual_images.json"
    uploads_dir: str = "data/uploads"
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()

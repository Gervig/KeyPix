from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    redis_url: str = "redis://localhost:6379/0"
    cache_ttl_seconds: int = Field(default=604800, ge=1)
    negative_cache_ttl_seconds: int = Field(default=0, ge=0)
    image_provider: str = "mock"
    serpapi_api_key: str | None = None
    provider_timeout_seconds: float = Field(default=8, gt=0)
    cors_origins: str = "http://localhost:5173"
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


@lru_cache
def get_settings() -> Settings:
    return Settings()

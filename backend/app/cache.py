import json
import logging
from typing import Any, Protocol

from .models import CachedImage, ImageResult, cache_timestamp
from .query import cache_key, normalize_query

logger = logging.getLogger(__name__)


class RedisClient(Protocol):
    async def get(self, key: str) -> str | bytes | None: ...
    async def set(self, key: str, value: str, ex: int) -> Any: ...
    async def ping(self) -> Any: ...


class ImageCache:
    def __init__(
        self,
        redis: RedisClient,
        ttl_seconds: int,
        negative_ttl_seconds: int = 0,
        namespace: str = "image:v1",
    ):
        self.redis = redis
        self.ttl_seconds = ttl_seconds
        self.negative_ttl_seconds = negative_ttl_seconds
        self.namespace = namespace

    async def get(self, query: str) -> CachedImage | None:
        key = cache_key(query, self.namespace)
        try:
            raw = await self.redis.get(key)
        except Exception:
            logger.exception("cache_read_failed key=%s", key)
            return None
        if raw is None:
            return None
        try:
            if isinstance(raw, bytes):
                raw = raw.decode("utf-8")
            return CachedImage.model_validate_json(raw)
        except (UnicodeDecodeError, ValueError, TypeError) as exc:
            logger.warning("cache_value_invalid key=%s error=%s", key, type(exc).__name__)
            return None

    async def put(self, query: str, result: ImageResult) -> None:
        value = CachedImage(
            normalized_query=normalize_query(query),
            cached_at=cache_timestamp(),
            **result.model_dump(),
        )
        await self.redis.set(
            cache_key(query, self.namespace), value.model_dump_json(), ex=self.ttl_seconds
        )

    async def purge_provider_entries(self) -> int:
        """Remove every provider default lookup on startup, without touching manual JSON."""
        scan = getattr(self.redis, "scan_iter", None)
        if scan is None:
            return 0
        try:
            keys = [key async for key in scan(match="image:*")]
            if not keys:
                return 0
            delete = getattr(self.redis, "delete", None)
            if delete is None:
                return 0
            deleted = await delete(*keys)
            return int(deleted or 0)
        except Exception:
            logger.exception("cache_startup_purge_failed")
            return 0

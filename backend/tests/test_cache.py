import pytest

from app.cache import ImageCache
from app.models import ImageResult
from app.query import cache_key


class FakeRedis:
    def __init__(self):
        self.values = {}
        self.expirations = {}

    async def get(self, key):
        return self.values.get(key)

    async def set(self, key, value, ex):
        self.values[key] = value
        self.expirations[key] = ex


@pytest.mark.asyncio
async def test_cache_round_trip_and_ttl():
    redis = FakeRedis()
    cache = ImageCache(redis, ttl_seconds=42)
    result = ImageResult(image_url="https://example.com/image.jpg")
    await cache.put("cats", result)
    cached = await cache.get(" CATS ")
    assert cached is not None
    assert cached.image_url == result.image_url
    assert list(redis.expirations.values()) == [42]


@pytest.mark.asyncio
async def test_corrupt_cache_is_a_miss():
    redis = FakeRedis()
    cache = ImageCache(redis, ttl_seconds=42)
    redis.values[cache_key("cats")] = "{not json"
    assert await cache.get("cats") is None

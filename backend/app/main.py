import logging
from contextlib import asynccontextmanager

import redis.asyncio as redis
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware

from .cache import ImageCache
from .config import Settings, get_settings
from .models import ImageResponse
from .providers import MockImageProvider, ProviderError, SerpApiProvider

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
logger = logging.getLogger(__name__)
MAX_QUERY_LENGTH = 500


def make_provider(settings: Settings):
    if settings.image_provider.casefold() == "serpapi":
        if not settings.serpapi_api_key:
            raise RuntimeError("SERPAPI_API_KEY is required when IMAGE_PROVIDER=serpapi")
        return SerpApiProvider(settings.serpapi_api_key, settings.provider_timeout_seconds)
    return MockImageProvider()


def create_app(
    settings: Settings | None = None,
    redis_client=None,
    provider=None,
) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        client = redis_client or redis.from_url(settings.redis_url, decode_responses=True)
        app.state.redis = client
        app.state.cache = ImageCache(
            client, settings.cache_ttl_seconds, settings.negative_cache_ttl_seconds
        )
        app.state.provider = provider or make_provider(settings)
        yield
        if redis_client is None:
            await client.aclose()

    application = FastAPI(title="KeyPix API", version="1.0.0", lifespan=lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=[origin.strip() for origin in settings.cors_origins.split(",") if origin.strip()],
        allow_methods=["GET"],
        allow_headers=["*"],
    )

    @application.get("/health")
    async def health():
        return {"status": "ok", "service": "keypix"}

    @application.get("/ready")
    async def ready(request: Request):
        try:
            await request.app.state.redis.ping()
        except Exception:
            raise HTTPException(status_code=503, detail="Redis is unavailable")
        return {"status": "ready", "redis": "ok"}

    @application.get("/api/v1/image", response_model=ImageResponse)
    async def image_lookup(
        request: Request,
        q: str = Query(..., min_length=1, max_length=MAX_QUERY_LENGTH),
    ):
        normalized = q.strip()
        if not normalized:
            raise HTTPException(status_code=422, detail="Query must not be blank")
        cache: ImageCache = request.app.state.cache
        cached = await cache.get(normalized)
        if cached:
            return ImageResponse(
                query=normalized,
                cached=True,
                **cached.model_dump(exclude={"normalized_query", "cached_at"}),
            )
        try:
            result = await request.app.state.provider.search_images(normalized)
        except ProviderError:
            raise HTTPException(status_code=502, detail="Image provider is unavailable")
        if result is None:
            raise HTTPException(status_code=404, detail="No image found for this query")
        try:
            await cache.put(normalized, result)
        except Exception:
            logger.exception("Could not cache successful image result")
        return ImageResponse(query=normalized, cached=False, **result.model_dump())

    return application


app = create_app()

import logging
import asyncio
from time import perf_counter
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

import redis.asyncio as redis
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .cache import ImageCache
from .config import Settings, get_settings
from .board import load_board
from .models import (
    BoardResponse,
    ImageBatchRequest,
    ImageBatchResponse,
    ImageResponse,
    ProviderComparison,
)
from .providers import MockImageProvider, ProviderError
from .providers.ddgs_provider import DDGSProvider
from .providers.icrawler_provider import ICrawlerProvider
from .query import image_query

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
logger = logging.getLogger(__name__)
MAX_QUERY_LENGTH = 500


def make_provider(settings: Settings):
    provider_name = settings.image_provider.casefold()
    if provider_name == "ddgs":
        return DDGSProvider(settings.ddgs_result_count, settings.provider_timeout_seconds)
    if provider_name == "icrawler_bing":
        return ICrawlerProvider(
            Path(settings.icrawler_data_dir), settings.icrawler_result_count
        )
    return MockImageProvider()


def create_app(
    settings: Settings | None = None,
    redis_client=None,
    provider=None,
) -> FastAPI:
    settings = settings or get_settings()
    comparison_root = Path(settings.icrawler_data_dir).resolve()
    comparison_root.mkdir(parents=True, exist_ok=True)
    board_path = (Path(__file__).resolve().parents[2] / settings.board_file).resolve()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        client = redis_client or redis.from_url(settings.redis_url, decode_responses=True)
        app.state.redis = client
        app.state.cache = ImageCache(
            client,
            settings.cache_ttl_seconds,
            namespace=f"image:v2:{settings.image_provider.casefold()}",
        )
        app.state.provider = provider or make_provider(settings)
        yield
        if redis_client is None:
            await client.aclose()

    application = FastAPI(title="KeyPix API", version="1.0.0", lifespan=lifespan)
    application.mount(
        "/comparison-files",
        StaticFiles(directory=str(comparison_root)),
        name="comparison-files",
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=[origin.strip() for origin in settings.cors_origins.split(",") if origin.strip()],
        allow_methods=["GET", "POST"],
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
            logger.info("image_lookup cache_hit provider=%s", settings.image_provider.casefold())
            return ImageResponse(
                query=normalized,
                cached=True,
                **cached.model_dump(exclude={"normalized_query", "cached_at"}),
            )
        logger.info("image_lookup cache_miss provider=%s", settings.image_provider.casefold())
        started = perf_counter()
        try:
            result = await request.app.state.provider.search_images(normalized)
        except ProviderError:
            logger.warning(
                "image_lookup provider_failed provider=%s duration_ms=%.1f",
                settings.image_provider.casefold(),
                (perf_counter() - started) * 1000,
            )
            raise HTTPException(status_code=502, detail="Image provider is unavailable")
        logger.info(
            "image_lookup provider_result provider=%s found=%s duration_ms=%.1f",
            settings.image_provider.casefold(),
            result is not None,
            (perf_counter() - started) * 1000,
        )
        if result is None:
            raise HTTPException(status_code=404, detail="No image found for this query")
        try:
            await cache.put(normalized, result)
        except Exception:
            logger.exception("Could not cache successful image result")
        return ImageResponse(query=normalized, cached=False, **result.model_dump())

    @application.post("/api/v1/images", response_model=ImageBatchResponse)
    async def image_batch(request: ImageBatchRequest, app_request: Request):
        provider = app_request.app.state.provider
        semaphore = asyncio.Semaphore(8)
        cache_hits = 0
        cache_misses = 0
        provider_failures = 0
        provider_duration_ms = 0.0
        query_map = {
            query: image_query(query)
            for query in request.queries
            if query.strip() and image_query(query)
        }
        unique_queries = list(dict.fromkeys(query_map.values()))

        async def lookup(query: str):
            async with semaphore:
                nonlocal cache_hits, cache_misses, provider_failures, provider_duration_ms
                cached = await app_request.app.state.cache.get(query)
                if cached:
                    cache_hits += 1
                    response = ImageResponse(
                        query=query,
                        cached=True,
                        **cached.model_dump(exclude={"normalized_query", "cached_at"}),
                    )
                    return query, response
                cache_misses += 1
                started = perf_counter()
                try:
                    result = await provider.search_images(query)
                except ProviderError:
                    provider_failures += 1
                    provider_duration_ms += (perf_counter() - started) * 1000
                    return query, None
                provider_duration_ms += (perf_counter() - started) * 1000
                if result is None:
                    return query, None
                try:
                    await app_request.app.state.cache.put(query, result)
                except Exception:
                    logger.exception("Could not cache batch image result")
                return query, ImageResponse(query=query, cached=False, **result.model_dump())

        results = await asyncio.gather(*(lookup(query) for query in unique_queries))
        result_map = dict(results)
        logger.info(
            "batch_image_lookup complete provider=%s queries=%d cache_hits=%d "
            "cache_misses=%d provider_failures=%d provider_duration_ms=%.1f",
            settings.image_provider.casefold(),
            len(unique_queries),
            cache_hits,
            cache_misses,
            provider_failures,
            provider_duration_ms,
        )
        return ImageBatchResponse(
            provider=settings.image_provider.casefold(),
            results={
                original: result_map.get(search_query)
                for original, search_query in query_map.items()
            },
        )

    @application.get("/api/v1/board", response_model=BoardResponse)
    async def board():
        try:
            grid, todos = load_board(board_path)
        except (OSError, KeyError, ValueError, ET.ParseError) as exc:
            logger.exception("Could not load board workbook: %s", exc)
            raise HTTPException(status_code=500, detail="Board data is unavailable")
        return BoardResponse(grid=grid, todos=todos)

    @application.get("/api/v1/compare", response_model=list[ProviderComparison])
    async def compare_images(
        request: Request,
        q: str = Query(..., min_length=1, max_length=MAX_QUERY_LENGTH),
        limit: int = Query(10, ge=1, le=50),
    ):
        query = q.strip()
        if not query:
            raise HTTPException(status_code=422, detail="Query must not be blank")
        ddgs = DDGSProvider(
            settings.ddgs_result_count, settings.provider_timeout_seconds
        )
        crawler = ICrawlerProvider(
            comparison_root, settings.icrawler_result_count, settings.icrawler_timeout_seconds
        )

        def static_path(result):
            if result.local_path:
                result.local_path = "/comparison-files/" + result.local_path.replace(
                    "\\", "/"
                )
            return result

        async def run(provider: str, operation: Any):
            try:
                results = await operation()
                results = [static_path(result) for result in results]
                return ProviderComparison(provider=provider, results=results)
            except (ProviderError, ValueError, TimeoutError) as exc:
                logger.warning("Comparison provider failed: %s", provider)
                return ProviderComparison(
                    provider=provider,
                    error=str(exc)
                    or "Provider failed or was blocked by the upstream search service",
                )

        comparisons = await asyncio.gather(
            run("ddgs", lambda: ddgs.search_comparison(query, limit)),
            run("icrawler_bing", lambda: crawler.search_comparison("bing", query, limit)),
        )
        return comparisons

    return application


app = create_app()

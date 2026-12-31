import logging
import asyncio
import base64
import binascii
import hashlib
from urllib.parse import urlsplit
import io
import json
import re
import urllib.parse
import uuid
from time import perf_counter
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

import redis.asyncio as redis
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import httpx
from PIL import Image, ImageOps

from .cache import ImageCache
from .config import Settings, get_settings
from .board import load_board
from .board_store import BoardStateCorrupt, BoardStore
from .fate_store import FateLimitReached, FateStorageUnavailable, FateStore, clean_input
from .models import (
    BoardContextRenameRequest,
    BoardRenameRequest,
    BoardResponse,
    BoardLayoutRequest,
    BoardTodoRequest,
    ComparisonResult,
    FateGame,
    FateGameInput,
    CropRect,
    ImageBatchRequest,
    ImageBatchResponse,
    ImageResponse,
    ImageResult,
    CropRequest,
    SaveImageRequest,
    ImageOptionsResponse,
    ManualImageRequest,
    UploadImageRequest,
    ImageSelectionRequest,
)
from .query import normalize_query
from .providers import MockImageProvider, ProviderError
from .providers.ddgs_provider import DDGSProvider
from .providers.icrawler_provider import ICrawlerProvider
from .query import image_query, search_term

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
logger = logging.getLogger(__name__)
MAX_QUERY_LENGTH = 500
MAX_THUMB_SOURCE_BYTES = 12 * 1024 * 1024
THUMB_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
    "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
}


async def download_image(client: httpx.AsyncClient, url: str) -> bytes:
    """Fetch an image for thumbnailing.

    Some hosts refuse a request without a Referer (hotlink protection), so a refusal is retried once as if coming from
    the image's own site. A huge file (typically an animated GIF) is not rejected: only its start is kept, which holds the
    first frame, and that is all the thumbnail needs."""
    parts = urlsplit(url)
    attempts: list[dict[str, str]] = [{}, {"Referer": f"{parts.scheme}://{parts.netloc}/"}]
    for index, extra in enumerate(attempts):
        async with client.stream("GET", url, headers=extra) as upstream:
            if upstream.status_code in (401, 403, 429) and index + 1 < len(attempts):
                continue
            upstream.raise_for_status()
            received = bytearray()
            async for chunk in upstream.aiter_bytes():
                received.extend(chunk)
                if len(received) > MAX_THUMB_SOURCE_BYTES:
                    break
            return bytes(received)
    raise ValueError("image could not be downloaded")


def make_thumbnail(data: bytes, size: int, centering: tuple[float, float] = (0.5, 0.5)) -> bytes:
    """Square cover-crop JPEG of `size` pixels, used by the big card grids.

    `centering` is the same idea as CSS object-position: where in the picture the square is cut from. Animated images
    become a still of their first frame."""
    with Image.open(io.BytesIO(data)) as opened:
        image = ImageOps.exif_transpose(opened)
        if image.mode in ("RGBA", "LA", "PA") or (image.mode == "P" and "transparency" in image.info):
            # Transparent pixels would turn black in a JPEG and give fuzzy dark edges; put the picture on the card colour instead.
            image = image.convert("RGBA")
            background = Image.new("RGBA", image.size, (32, 35, 31, 255))
            image = Image.alpha_composite(background, image)
        image = image.convert("RGB")
    image = ImageOps.fit(image, (size, size), method=Image.Resampling.LANCZOS, centering=centering)
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=82, optimize=True)
    return buffer.getvalue()


MAX_ANIMATED_FRAMES = 90


def build_thumbnail(data: bytes, size: int, centering: tuple[float, float] = (0.5, 0.5), animated: bool = False) -> tuple[bytes, str]:
    """Small square copy of a card image and its media type.

    Still pictures without transparency become a JPEG. Pictures with transparency become a WebP that keeps it (a JPEG would
    turn it black and fuzzy). With `animated`, GIFs and animated WebPs stay animated as a small WebP (at most 90 frames, with
    the frame times kept), so a board can show them moving without decoding the full-size frames over and over."""
    if animated:
        try:
            with Image.open(io.BytesIO(data)) as opened:
                if getattr(opened, "is_animated", False):
                    count = opened.n_frames
                    stride = max(1, -(-count // MAX_ANIMATED_FRAMES))
                    frames: list[Image.Image] = []
                    durations: list[int] = []
                    for index in range(0, count, stride):
                        opened.seek(index)
                        frame = ImageOps.fit(opened.convert("RGBA"), (size, size), method=Image.Resampling.BILINEAR, centering=centering)
                        frames.append(frame)
                        durations.append(max(20, int(opened.info.get("duration", 100)) * stride))
                    if len(frames) > 1:
                        buffer = io.BytesIO()
                        frames[0].save(buffer, format="WEBP", save_all=True, append_images=frames[1:], duration=durations, loop=0, quality=70, method=3)
                        return buffer.getvalue(), "image/webp"
        except (OSError, ValueError, EOFError):
            pass  # a cut-off or odd animation: fall back to a still of the first frame below
    with Image.open(io.BytesIO(data)) as opened:
        image = ImageOps.exif_transpose(opened)
        transparent = image.mode in ("RGBA", "LA", "PA") or (image.mode == "P" and "transparency" in image.info)
        image = image.convert("RGBA" if transparent else "RGB")
    image = ImageOps.fit(image, (size, size), method=Image.Resampling.LANCZOS, centering=centering)
    buffer = io.BytesIO()
    if transparent:
        image.save(buffer, format="WEBP", quality=85, method=4)
        return buffer.getvalue(), "image/webp"
    image.save(buffer, format="JPEG", quality=82, optimize=True)
    return buffer.getvalue(), "image/jpeg"


def square_crop_box(crop: CropRect, width: int, height: int) -> tuple[int, int, int]:
    """Return (left, top, side) in source pixels for a normalised crop, kept inside the image."""
    side = round(min(crop.width * width, crop.height * height))
    side = max(1, min(side, width, height))
    left = min(max(round(crop.x * width), 0), width - side)
    top = min(max(round(crop.y * height), 0), height - side)
    return left, top, side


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
    uploads_root = (Path(__file__).resolve().parents[2] / settings.uploads_dir).resolve()
    uploads_root.mkdir(parents=True, exist_ok=True)
    thumbs_root = uploads_root / "thumbs"
    thumbs_root.mkdir(parents=True, exist_ok=True)
    thumb_slots = asyncio.Semaphore(8)
    manual_images_path = (
        Path(__file__).resolve().parents[2] / settings.manual_images_file
    ).resolve()
    manual_images_path.parent.mkdir(parents=True, exist_ok=True)
    board_path = (Path(__file__).resolve().parents[2] / settings.board_file).resolve()
    board_state_path = (
        Path(__file__).resolve().parents[2] / settings.board_state_file
    ).resolve()
    board_store = BoardStore(
        board_state_path,
        lambda: load_board(board_path),
    )

    def term(query: str) -> str:
        return search_term(query, settings.image_search_include_context, settings.image_search_mode)

    def manual_key(query: str) -> str:
        return normalize_query(query)

    def read_manual_images() -> dict[str, dict[str, Any]]:
        if not manual_images_path.exists():
            return {}
        try:
            data = json.loads(manual_images_path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, json.JSONDecodeError):
            logger.exception("Could not read manual image mappings")
            return {}

    def write_manual_images(values: dict[str, dict[str, Any]]) -> None:
        manual_images_path.write_text(
            json.dumps(values, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def get_manual_entry(query: str) -> dict[str, Any] | None:
        values = read_manual_images()
        entry = values.get(manual_key(query))
        if entry is None:
            legacy_key = normalize_query(image_query(query) or query)
            entry = values.get(legacy_key)
        if not isinstance(entry, dict):
            return None
        value = entry.get("value")
        if isinstance(value, str) and value.startswith("/uploads/"):
            uploaded_path = (uploads_root / Path(value).name).resolve()
            if uploaded_path.parent != uploads_root or not uploaded_path.is_file():
                return None
        return entry

    def crop_from_entry(entry: dict[str, Any] | None) -> dict[str, float] | None:
        if not entry or not isinstance(entry.get("crop"), dict):
            return None
        crop = entry["crop"]
        required = ("x", "y", "width", "height")
        if not all(isinstance(crop.get(name), (int, float)) for name in required):
            return None
        return {name: float(crop[name]) for name in required}

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        client = redis_client or redis.from_url(settings.redis_url, decode_responses=True)
        app.state.redis = client
        app.state.cache = ImageCache(
            client,
            settings.cache_ttl_seconds,
            namespace=f"image:v5:{settings.image_provider.casefold()}",
        )
        await app.state.cache.purge_provider_entries()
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
    application.mount(
        "/uploads",
        StaticFiles(directory=str(uploads_root)),
        name="uploads",
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=[origin.strip() for origin in settings.cors_origins.split(",") if origin.strip()],
        allow_methods=["GET", "POST", "PUT", "DELETE"],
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
        manual_entry = get_manual_entry(normalized)
        normalized_search = term(normalized)
        if settings.use_manual_images and manual_entry and manual_entry.get("value"):
            return ImageResponse(
                query=normalized,
                cached=False,
                image_url=str(manual_entry["value"]),
                thumbnail_url=str(manual_entry["value"]),
                manual=True,
                crop=crop_from_entry(manual_entry),
            )
        cached = await cache.get(normalized_search)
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
            result = await request.app.state.provider.search_images(normalized_search)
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
            await cache.put(normalized_search, result)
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
            query: query
            for query in request.queries
            if query.strip()
        }
        unique_queries = list(dict.fromkeys(query_map.values()))

        async def lookup(query: str):
            async with semaphore:
                nonlocal cache_hits, cache_misses, provider_failures, provider_duration_ms
                search_query = term(query)
                manual_entry = get_manual_entry(query)
                if settings.use_manual_images and manual_entry and manual_entry.get("value"):
                    response = ImageResponse(
                        query=query,
                        cached=False,
                        image_url=str(manual_entry["value"]),
                        thumbnail_url=str(manual_entry["value"]),
                        title=query,
                        manual=True,
                        crop=crop_from_entry(manual_entry),
                    )
                    return query, response
                cached = await app_request.app.state.cache.get(search_query)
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
                    result = await provider.search_images(search_query)
                except ProviderError:
                    provider_failures += 1
                    provider_duration_ms += (perf_counter() - started) * 1000
                    return query, None
                provider_duration_ms += (perf_counter() - started) * 1000
                if result is None:
                    return query, None
                try:
                    await app_request.app.state.cache.put(search_query, result)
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

    @application.get("/api/v1/images/thumb")
    async def image_thumb(
        url: str = Query(..., min_length=1, max_length=2048),
        size: int = Query(200, ge=32, le=512),
        fx: float = Query(0.5, ge=0, le=1),
        fy: float = Query(0.5, ge=0, le=1),
        anim: bool = Query(False),
    ):
        """Small cached copy of a remote card image.

        The Redis cache only remembers which image URL a card uses, so a big grid made the browser download
        hundreds of full-size images from other websites on every visit. This keeps a resized copy on disk
        (keyed by URL and size) and serves it with a long-lived Cache-Control header.
        """
        local_file: Path | None = None
        version = ""
        if url.startswith("/uploads/"):
            # Uploaded cards are full-size files on this server: shrink them from disk instead of downloading them again.
            local_file = (uploads_root / Path(url).name).resolve()
            if local_file.parent != uploads_root or not local_file.is_file():
                raise HTTPException(status_code=404, detail="Image not found")
            stat = local_file.stat()
            version = f"|{stat.st_mtime_ns}|{stat.st_size}"  # a re-cropped upload keeps its name but must get a new thumbnail
        elif not url.startswith(("http://", "https://")):
            raise HTTPException(status_code=422, detail="Image URL is not allowed")
        # "t2" keeps older cached copies (always JPEG stills) from being served for the new formats
        digest = hashlib.sha256(f"t2|{size}|{fx:.3f}|{fy:.3f}|{int(anim)}|{url}{version}".encode()).hexdigest()[:40]
        types = {".jpg": "image/jpeg", ".webp": "image/webp"}

        def cached_copy() -> Path | None:
            return next((candidate for extension in types if (candidate := thumbs_root / f"{digest}{extension}").exists()), None)

        def store(data: bytes, media_type: str) -> Path:
            target = thumbs_root / f"{digest}{'.webp' if media_type == 'image/webp' else '.jpg'}"
            temporary = target.with_suffix(".tmp")
            temporary.write_bytes(data)
            temporary.replace(target)
            return target

        path = cached_copy()
        if path is None and local_file is not None:
            try:
                data, media_type = await asyncio.to_thread(lambda: build_thumbnail(local_file.read_bytes(), size, (fx, fy), anim))
            except (ValueError, OSError, Image.DecompressionBombError):
                logger.warning("thumb_failed file=%s", local_file.name)
                raise HTTPException(status_code=502, detail="Could not create a thumbnail")
            path = store(data, media_type)
        if path is None:
            async with thumb_slots:
                path = cached_copy()
                if path is None:
                    try:
                        async with httpx.AsyncClient(follow_redirects=True, timeout=30, headers=THUMB_HEADERS) as client:
                            source = await download_image(client, url)
                        if not source:
                            raise ValueError("empty image")
                        data, media_type = await asyncio.to_thread(build_thumbnail, source, size, (fx, fy), anim)
                    except (httpx.HTTPError, ValueError, OSError, Image.DecompressionBombError) as error:
                        logger.warning("thumb_failed url=%s reason=%s: %s", url[:120], type(error).__name__, str(error)[:120])
                        raise HTTPException(status_code=502, detail="Could not create a thumbnail")
                    path = store(data, media_type)
        return FileResponse(path, media_type=types[path.suffix], headers={"Cache-Control": "public, max-age=31536000, immutable"})

    @application.get("/api/v1/images/options", response_model=ImageOptionsResponse)
    async def image_options(request: Request, q: str = Query(..., min_length=1, max_length=MAX_QUERY_LENGTH), limit: int = Query(20, ge=1, le=100)):
        query = q.strip()
        if not query:
            raise HTTPException(status_code=422, detail="Query must not be blank")

        manual_entry = get_manual_entry(query)
        search = term(query)
        active = None
        if settings.use_manual_images and manual_entry and manual_entry.get("value"):
            value = str(manual_entry["value"])
            active = ImageResponse(
                query=query,
                cached=False,
                image_url=value,
                thumbnail_url=value,
                manual=True,
                crop=crop_from_entry(manual_entry),
            )
        else:
            cached = await request.app.state.cache.get(search)
            if cached:
                active = ImageResponse(
                    query=query,
                    cached=True,
                    **cached.model_dump(exclude={"normalized_query", "cached_at"}),
                )
            if not active:
                try:
                    live = await request.app.state.provider.search_images(search)
                    if live:
                        active = ImageResponse(query=query, cached=False, **live.model_dump())
                        try:
                            # Remember it, so the card and this window keep showing the same image.
                            await request.app.state.cache.put(search, live)
                        except Exception:
                            logger.exception("Could not cache image options result")
                except (ProviderError, ValueError, TimeoutError):
                    active = None

        results: list[ComparisonResult] = []
        try:
            search_provider = DDGSProvider(
                settings.ddgs_result_count,
                settings.provider_timeout_seconds,
            )
            found = await search_provider.search_comparison(search, limit)
            results = found
        except (ProviderError, ValueError, TimeoutError):
            logger.warning("Could not load image options for query=%s", query)

        if manual_entry and manual_entry.get("value"):
            value = str(manual_entry["value"])
            if not any(result.image_url == value for result in results):
                results.insert(
                    0,
                    ComparisonResult(
                        provider="manual",
                        title="Manual image",
                        image_url=value,
                        thumbnail_url=value,
                    ),
                )
        if active and not any(
            result.image_url == active.image_url
            or result.thumbnail_url == active.image_url
            for result in results
        ):
            results.insert(
                0,
                ComparisonResult(
                    provider="active",
                    title=active.title or "Active image",
                    image_url=active.image_url,
                    thumbnail_url=active.thumbnail_url,
                ),
            )
        return ImageOptionsResponse(query=query, active=active, results=results)

    @application.post("/api/v1/images/select")
    async def select_image(payload: ImageSelectionRequest, request: Request):
        query = payload.query.strip()
        if not query or not payload.image_url:
            raise HTTPException(status_code=422, detail="Query and image URL are required")
        image_url = payload.image_url
        if not (
            image_url.startswith("http://")
            or image_url.startswith("https://")
            or image_url.startswith("/uploads/")
        ):
            raise HTTPException(status_code=422, detail="Image URL is not allowed")
        result = ImageResult(
            image_url=image_url,
            thumbnail_url=payload.thumbnail_url or image_url,
            title=payload.title,
        )
        entry = get_manual_entry(query)
        crop = crop_from_entry(entry)
        if entry and entry.get("value"):
            # A manual image takes priority everywhere, so choosing another image must replace it,
            # otherwise the choice would only show in the image options window.
            values = read_manual_images()
            key = manual_key(query) if manual_key(query) in values else normalize_query(image_query(query) or query)
            stored = values.get(key, entry)
            if str(stored.get("value")) != image_url:
                stored.pop("crop", None)
                crop = None
            stored["value"] = image_url
            values[key] = stored
            write_manual_images(values)
        if crop:
            result.crop = crop
        await request.app.state.cache.put(term(query), result)
        return {"status": "selected", "query": query, "image_url": image_url}

    @application.post("/api/v1/images/manual")
    async def set_manual_image(payload: ManualImageRequest, request: Request):
        if not settings.use_manual_images:
            raise HTTPException(status_code=409, detail="Manual images are disabled")
        query = payload.query.strip()
        if not query:
            raise HTTPException(status_code=422, detail="Query must not be blank")
        image_url = payload.image_url.strip()
        if not (
            image_url.startswith("http://")
            or image_url.startswith("https://")
            or image_url.startswith("/uploads/")
        ):
            raise HTTPException(status_code=422, detail="Image URL is not allowed")
        values = read_manual_images()
        entry = values.get(manual_key(query), {})
        entry.update({"value": image_url, "manual": True})
        values[manual_key(query)] = entry
        write_manual_images(values)
        await request.app.state.cache.put(
            term(query),
            ImageResult(
                image_url=image_url,
                thumbnail_url=image_url,
                manual=True,
                crop=crop_from_entry(entry),
            ),
        )
        return {"status": "saved", "query": query, "image_url": image_url}

    @application.post("/api/v1/images/upload")
    async def upload_manual_image(payload: UploadImageRequest, request: Request):
        if not settings.use_manual_images:
            raise HTTPException(status_code=409, detail="Manual images are disabled")
        query = payload.query.strip()
        if not query:
            raise HTTPException(status_code=422, detail="Query must not be blank")
        safe_name = re.sub(r"[^A-Za-z0-9_.-]+", "_", payload.filename).strip("._")
        extension = Path(safe_name).suffix.casefold()
        if extension not in {".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif"}:
            raise HTTPException(status_code=422, detail="Unsupported image type")
        try:
            content = base64.b64decode(payload.content_base64, validate=True)
        except (ValueError, binascii.Error):
            raise HTTPException(status_code=422, detail="Invalid base64 image")
        if len(content) > 10 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Image exceeds 10 MB")

        slug = re.sub(r"[^A-Za-z0-9_-]+", "_", image_query(query)).strip("_").lower()[:60]
        if not slug:
            slug = "image"
        filename = f"{slug}_{uuid.uuid4().hex[:12]}{extension}"
        while (uploads_root / filename).exists():
            filename = f"{slug}_{uuid.uuid4().hex[:12]}{extension}"
        (uploads_root / filename).write_bytes(content)
        image_url = f"/uploads/{urllib.parse.quote(filename)}"

        values = read_manual_images()
        entry = values.get(manual_key(query), {})
        entry.update({"value": image_url, "manual": True})
        values[manual_key(query)] = entry
        write_manual_images(values)
        await request.app.state.cache.put(
            term(query),
            ImageResult(
                image_url=image_url,
                thumbnail_url=image_url,
                manual=True,
                crop=crop_from_entry(entry),
            ),
        )
        return {"status": "uploaded", "query": query, "image_url": image_url}

    @application.post("/api/v1/images/crop")
    async def crop_image(payload: CropRequest, request: Request):
        query = payload.query.strip()
        if not query:
            raise HTTPException(status_code=422, detail="Query must not be blank")
        crop = payload.crop
        if set(crop) != {"x", "y", "width", "height"}:
            raise HTTPException(status_code=422, detail="Invalid crop coordinates")
        normalized_crop = {
            name: min(1.0, max(0.0, float(value)))
            for name, value in crop.items()
        }
        size = min(normalized_crop["width"], normalized_crop["height"])
        normalized_crop["width"] = size
        normalized_crop["height"] = size
        normalized_crop["x"] = min(normalized_crop["x"], 1.0 - size)
        normalized_crop["y"] = min(normalized_crop["y"], 1.0 - size)
        if (
            normalized_crop["width"] <= 0
            or normalized_crop["height"] <= 0
            or normalized_crop["x"] + normalized_crop["width"] > 1.01
            or normalized_crop["y"] + normalized_crop["height"] > 1.01
        ):
            raise HTTPException(status_code=422, detail="Invalid crop bounds")

        values = read_manual_images()
        entry = values.get(manual_key(query), {})
        entry["crop"] = normalized_crop
        if payload.image_url:
            entry.setdefault("value", payload.image_url)
        values[manual_key(query)] = entry
        write_manual_images(values)

        cached = await request.app.state.cache.get(term(query))
        if cached:
            await request.app.state.cache.put(
                term(query),
                ImageResult(**{**cached.model_dump(exclude={"normalized_query", "cached_at"}), "crop": normalized_crop}),
            )
        return {"status": "saved", "query": query, "crop": normalized_crop}

    @application.post("/api/v1/images/save")
    async def save_image(payload: SaveImageRequest, request: Request):
        query = payload.query.strip()
        if not query or not payload.image_url:
            raise HTTPException(status_code=422, detail="Query and image URL are required")

        image_url = payload.image_url
        saved_url = image_url
        saved_crop = None

        if payload.crop_enabled:
            source_bytes = None
            if image_url.startswith("/uploads/"):
                source_path = (uploads_root / Path(image_url).name).resolve()
                if source_path.parent != uploads_root or not source_path.is_file():
                    raise HTTPException(status_code=404, detail="Uploaded image was not found")
                source_bytes = source_path.read_bytes()
            elif image_url.startswith("/comparison-files/"):
                relative = image_url[len("/comparison-files/"):].replace("/", "\\")
                source_path = (comparison_root / relative).resolve()
                if comparison_root not in source_path.parents or not source_path.is_file():
                    raise HTTPException(status_code=404, detail="Local image was not found")
                source_bytes = source_path.read_bytes()
            elif image_url.startswith("http://") or image_url.startswith("https://"):
                candidates = [image_url]
                if payload.fallback_url and payload.fallback_url not in candidates:
                    candidates.append(payload.fallback_url)
                failed_statuses = []
                async with httpx.AsyncClient(
                    follow_redirects=True,
                    timeout=20,
                    headers={
                        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
                        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
                        "Accept-Language": "en-US,en;q=0.9",
                    },
                ) as client:
                    for candidate in candidates:
                        if not candidate.startswith(("http://", "https://")):
                            continue
                        try:
                            upstream = await client.get(candidate)
                            upstream.raise_for_status()
                            if not upstream.content:
                                continue
                            source_bytes = upstream.content
                            break
                        except httpx.HTTPError as exc:
                            failed_statuses.append(
                                f"{candidate[:120]} ({getattr(exc.response, 'status_code', type(exc).__name__)})"
                                if getattr(exc, "response", None)
                                else f"{candidate[:120]} ({type(exc).__name__})"
                            )
                            logger.warning("crop_download_failed url=%s error=%s", candidate[:120], type(exc).__name__)
                if source_bytes is None:
                    raise HTTPException(
                        status_code=502,
                        detail="Could not download image for cropping: "
                        + ("; ".join(failed_statuses) if failed_statuses else "all image sources failed"),
                    )
            else:
                raise HTTPException(status_code=422, detail="Image URL is not allowed")

            try:
                with Image.open(io.BytesIO(source_bytes)) as opened:
                    image = ImageOps.exif_transpose(opened).convert("RGB")
            except (OSError, ValueError):
                raise HTTPException(status_code=422, detail="Image format could not be read")

            if payload.crop is not None:
                left, top, source_size = square_crop_box(payload.crop, image.width, image.height)
            else:  # legacy centre/zoom request
                center_x = min(1.0, max(0.0, float(payload.center_x)))
                center_y = min(1.0, max(0.0, float(payload.center_y)))
                zoom = min(3.0, max(0.25, float(payload.zoom)))
                source_size = int(min(image.width, image.height) * min(1.0, 0.6 / zoom))
                source_size = min(source_size, image.width, image.height)
                left = int(center_x * image.width - source_size / 2)
                top = int(center_y * image.height - source_size / 2)
                left = min(max(left, 0), max(0, image.width - source_size))
                top = min(max(top, 0), max(0, image.height - source_size))

            cropped = image.crop((left, top, left + source_size, top + source_size))
            slug = re.sub(r"[^A-Za-z0-9_-]+", "_", image_query(query)).strip("_").lower()[:60] or "image"
            used = [
                int(match.group(1)) for path in uploads_root.iterdir()
                if (match := re.fullmatch(rf"{re.escape(slug)}_crop_(\d+)", path.stem))
            ]
            filename = f"{slug}_crop_{max(used, default=0) + 1:02d}.jpg"
            cropped.save(uploads_root / filename, format="JPEG", quality=92)
            saved_url = f"/uploads/{urllib.parse.quote(filename)}"
            saved_crop = None

        values = read_manual_images()
        entry = values.get(manual_key(query), {})
        entry.update({"value": saved_url, "manual": True})
        if saved_crop:
            entry["crop"] = saved_crop
        else:
            entry.pop("crop", None)
        values[manual_key(query)] = entry
        write_manual_images(values)

        await request.app.state.cache.put(
            term(query),
            ImageResult(
                image_url=saved_url,
                thumbnail_url=saved_url,
                manual=True,
                crop=saved_crop,
            ),
        )
        return {"status": "saved", "query": query, "image_url": saved_url, "crop": saved_crop}

    @application.get("/api/v1/board", response_model=BoardResponse)
    async def board():
        try:
            state = await board_store.read()
        except BoardStateCorrupt as exc:
            logger.exception("Could not read board state")
            raise HTTPException(status_code=500, detail=str(exc))
        except (OSError, KeyError, ValueError, ET.ParseError) as exc:
            logger.exception("Could not seed board workbook: %s", exc)
            raise HTTPException(status_code=500, detail="Board data is unavailable")
        return BoardResponse(
            grid=state["grid"],
            todos=state["todos"],
            revision=state["revision"],
        )

    @application.put("/api/v1/board/layout", response_model=BoardResponse)
    async def update_board_layout(payload: BoardLayoutRequest):
        try:
            state, reason, current = await board_store.mutate_layout(
                payload.grid,
                payload.todos,
                payload.base_revision,
            )
        except BoardStateCorrupt as exc:
            raise HTTPException(status_code=500, detail=str(exc))
        if reason == "stale":
            raise HTTPException(
                status_code=409,
                detail={"message": "Board layout changed elsewhere", "board": current},
            )
        if reason == "shape":
            raise HTTPException(status_code=422, detail="Grid must be an N x N square")
        if reason == "cards":
            raise HTTPException(
                status_code=422,
                detail="Layout must preserve the exact set and count of cards",
            )
        return BoardResponse(grid=state["grid"], todos=state["todos"], revision=state["revision"])

    @application.post("/api/v1/board/todos", response_model=BoardResponse)
    async def add_board_todo(payload: BoardTodoRequest):
        try:
            state, reason, current = await board_store.add_todo(payload.name)
        except BoardStateCorrupt as exc:
            raise HTTPException(status_code=500, detail=str(exc))
        if reason == "blank":
            raise HTTPException(status_code=422, detail="TODO name cannot be blank")
        if reason == "duplicate":
            raise HTTPException(status_code=409, detail="A card with that name already exists")
        return BoardResponse(grid=state["grid"], todos=state["todos"], revision=state["revision"])

    async def carry_image_over(name: str, new_name: str) -> None:
        """A renamed card keeps the image it had, unless the new name already has one of its own."""
        if new_name == name:
            return
        values = read_manual_images()
        old_entry = get_manual_entry(name)
        if old_entry and old_entry.get("value") and manual_key(new_name) not in values:
            values[manual_key(new_name)] = dict(old_entry)
            write_manual_images(values)
        elif not old_entry:
            cached_old = await application.state.cache.get(term(name))
            if cached_old and not await application.state.cache.get(term(new_name)):
                await application.state.cache.put(
                    term(new_name),
                    ImageResult(**cached_old.model_dump(exclude={"normalized_query", "cached_at"})),
                )

    @application.post("/api/v1/board/rename", response_model=BoardResponse)
    async def rename_board_card(payload: BoardRenameRequest):
        """Rename a card (name and/or context) for every page, keeping its place and its image."""
        try:
            state, reason, _ = await board_store.rename_card(payload.name, payload.new_name)
        except BoardStateCorrupt as exc:
            raise HTTPException(status_code=500, detail=str(exc))
        if reason == "blank":
            raise HTTPException(status_code=422, detail="Card name cannot be blank")
        if reason == "unknown":
            raise HTTPException(status_code=404, detail="Card not found")
        if reason == "duplicate":
            raise HTTPException(status_code=409, detail="A card with that name already exists")
        await carry_image_over(payload.name, " ".join(payload.new_name.split()))
        return BoardResponse(grid=state["grid"], todos=state["todos"], revision=state["revision"])

    @application.put("/api/v1/board/contexts/rename", response_model=BoardResponse)
    async def rename_board_context(payload: BoardContextRenameRequest):
        """Bulk rename: every card whose context is `old_context` gets `new_context`. All or nothing."""
        try:
            state, reason, detail = await board_store.rename_context(payload.old_context, payload.new_context)
        except BoardStateCorrupt as exc:
            raise HTTPException(status_code=500, detail=str(exc))
        if reason == "blank":
            raise HTTPException(status_code=422, detail="Context name cannot be blank")
        if reason == "brackets":
            raise HTTPException(status_code=422, detail="Context name cannot contain brackets")
        if reason == "unknown":
            raise HTTPException(status_code=404, detail="No cards have that context")
        if reason == "duplicate":
            raise HTTPException(status_code=409, detail=f"Cards with these names already exist: {', '.join(detail[:5])}")
        for old_name, new_name in detail:
            await carry_image_over(old_name, new_name)
        return BoardResponse(grid=state["grid"], todos=state["todos"], revision=state["revision"])

    @application.delete("/api/v1/board/todos", response_model=BoardResponse)
    async def delete_board_todo(name: str = Query(...)):
        try:
            state, reason, current = await board_store.delete_todo(name)
        except BoardStateCorrupt as exc:
            raise HTTPException(status_code=500, detail=str(exc))
        if reason == "board":
            raise HTTPException(status_code=409, detail="Move this card to TODO before deleting")
        if reason == "unknown":
            raise HTTPException(status_code=404, detail="TODO card not found")
        return BoardResponse(grid=state["grid"], todos=state["todos"], revision=state["revision"])


    # --- "Choose your fate": user-created party-game questions, stored in Redis only -------------------------------
    def fate_store() -> FateStore:
        return FateStore(application.state.redis)

    def fate_unavailable() -> HTTPException:
        return HTTPException(status_code=503, detail="Game storage (Redis) is unavailable")

    def validated(payload: FateGameInput) -> FateGameInput:
        try:
            return clean_input(payload)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))

    @application.get("/api/v1/fate/games", response_model=list[FateGame])
    async def list_fate_games():
        try:
            return await fate_store().list_games()
        except FateStorageUnavailable:
            raise fate_unavailable()

    @application.get("/api/v1/fate/games/{game_id}", response_model=FateGame)
    async def get_fate_game(game_id: str):
        try:
            game = await fate_store().get(game_id)
        except FateStorageUnavailable:
            raise fate_unavailable()
        if game is None:
            raise HTTPException(status_code=404, detail="Game not found")
        return game

    @application.post("/api/v1/fate/games", response_model=FateGame, status_code=201)
    async def create_fate_game(payload: FateGameInput):
        validated(payload)
        try:
            return await fate_store().create(payload)
        except FateLimitReached:
            raise HTTPException(status_code=409, detail="Too many saved games; delete one first")
        except FateStorageUnavailable:
            raise fate_unavailable()

    @application.put("/api/v1/fate/games/{game_id}", response_model=FateGame)
    async def update_fate_game(game_id: str, payload: FateGameInput):
        validated(payload)
        try:
            game = await fate_store().update(game_id, payload)
        except FateStorageUnavailable:
            raise fate_unavailable()
        if game is None:
            raise HTTPException(status_code=404, detail="Game not found")
        return game

    @application.delete("/api/v1/fate/games/{game_id}", status_code=204)
    async def delete_fate_game(game_id: str):
        try:
            removed = await fate_store().delete(game_id)
        except FateStorageUnavailable:
            raise fate_unavailable()
        if not removed:
            raise HTTPException(status_code=404, detail="Game not found")

    return application


app = create_app()

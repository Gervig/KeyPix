import asyncio
import logging
import re
from collections.abc import Mapping
from typing import Any

from ddgs import DDGS

from ..models import ComparisonResult, ImageResult
from ..providers import ProviderError

logger = logging.getLogger(__name__)


def normalize_ddgs_result(item: Mapping[str, Any]) -> ComparisonResult | None:
    image_url = item.get("image") or item.get("original")
    if not isinstance(image_url, str) or not image_url:
        return None
    return ComparisonResult(
        provider="ddgs",
        title=item.get("title") if isinstance(item.get("title"), str) else None,
        image_url=image_url,
        thumbnail_url=item.get("thumbnail")
        if isinstance(item.get("thumbnail"), str)
        else None,
        source_url=item.get("url") if isinstance(item.get("url"), str) else None,
        width=item.get("width") if isinstance(item.get("width"), int) else None,
        height=item.get("height") if isinstance(item.get("height"), int) else None,
    )


class DDGSProvider:
    """Remote image references from the public ddgs package."""

    def __init__(self, result_count: int = 20, timeout_seconds: float = 15):
        self.result_count = result_count
        self.timeout_seconds = timeout_seconds

    def _search(self, query: str, result_count: int) -> list[ComparisonResult]:
        try:
            rows = DDGS(timeout=self.timeout_seconds).images(
                query, max_results=result_count
            )
            return [
                result
                for row in rows
                if (result := normalize_ddgs_result(row)) is not None
            ]
        except Exception as exc:
            logger.warning("DDGS image search failed: %s", type(exc).__name__)
            raise ProviderError from exc

    def _best_match(
        self, query: str, results: list[ComparisonResult]
    ) -> ComparisonResult:
        collapsed = re.sub(r"\s+", " ", query).strip()
        contexts = re.findall(r"\(([^()]*)\)", collapsed)
        context = " ".join(contexts).strip()
        name = re.sub(r"\s*\([^()]*\)", "", collapsed)
        name = re.sub(r"\s+", " ", name).strip() or collapsed

        name_words = {
            word.casefold()
            for word in re.findall(r"[^\W\d_]+", name, flags=re.UNICODE)
            if len(word) >= 3
        }
        context_words = {
            word.casefold()
            for word in re.findall(r"[^\W\d_]+", context, flags=re.UNICODE)
            if len(word) >= 3
        }

        def score(result: ComparisonResult) -> tuple[int, int, int]:
            text = " ".join(
                str(value)
                for value in (
                    result.title,
                    result.source_url,
                    result.image_url,
                    result.thumbnail_url,
                )
                if value
            ).casefold()
            words = set(re.findall(r"[^\W\d_]+", text, flags=re.UNICODE))

            name_hits = sum(word in text for word in name_words)
            context_hits = sum(word in text for word in context_words)
            exact_name = int(name.casefold() in text)
            exact_context = int(bool(context) and context.casefold() in text)

            score_value = exact_name * 100 + name_hits * 12
            if context:
                score_value += exact_context * 100 + context_hits * 15
            elif name_words:
                score_value += 20
            return score_value, exact_name, context_hits

        ranked = sorted(
            ((score(result), index, result) for index, result in enumerate(results)),
            key=lambda item: (item[0], -item[1]),
            reverse=True,
        )
        return ranked[0][2]

    async def search_comparison(
        self, query: str, result_count: int | None = None
    ) -> list[ComparisonResult]:
        if result_count is not None:
            return await asyncio.to_thread(self._search, query, result_count)
        return await asyncio.to_thread(self._search, query, self.result_count)

    async def search_images(self, query: str) -> ImageResult | None:
        results = await self.search_comparison(query, self.result_count)
        if not results:
            return None
        result = self._best_match(query, results)
        if result.image_url is None:
            return None
        return ImageResult(
            image_url=result.image_url,
            thumbnail_url=result.thumbnail_url,
            source_url=result.source_url,
            title=result.title,
            width=result.width,
            height=result.height,
        )

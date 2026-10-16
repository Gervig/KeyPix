import asyncio
import logging
import re
from pathlib import Path

from icrawler.builtin import BingImageCrawler

from ..models import ComparisonResult, ImageResult
from ..providers import ProviderError

logger = logging.getLogger(__name__)


class ICrawlerProvider:
    """Downloads crawler output into provider-specific, local-only directories."""

    def __init__(
        self, root_dir: Path, result_count: int = 10, timeout_seconds: float = 60
    ):
        self.root_dir = root_dir
        self.result_count = result_count
        self.timeout_seconds = timeout_seconds

    def _crawl(self, engine: str, query: str, result_count: int) -> list[ComparisonResult]:
        provider_dir = self.root_dir / engine
        provider_dir.mkdir(parents=True, exist_ok=True)
        query_dir = provider_dir / re.sub(r"[^a-zA-Z0-9_-]+", "_", query.strip())[:80]
        query_dir.mkdir(parents=True, exist_ok=True)
        if engine != "bing":
            raise ValueError("only the Bing icrawler is supported")
        crawler_type = BingImageCrawler
        try:
            crawler = crawler_type(storage={"root_dir": str(query_dir)})
            crawler.session.headers.update(
                {
                    "User-Agent": (
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                        "AppleWebKit/537.36 (KHTML, like Gecko) "
                        "Chrome/131.0 Safari/537.36"
                    ),
                    "Accept-Language": "en-US,en;q=0.9",
                }
            )
            crawler.crawl(keyword=query, max_num=result_count)
        except Exception as exc:
            logger.warning("icrawler %s search failed: %s", engine, type(exc).__name__)
            raise ProviderError from exc
        files = sorted(path for path in query_dir.iterdir() if path.is_file())
        if not files:
            logger.warning(
                "icrawler %s returned no downloaded files; the upstream service may "
                "have blocked or changed its response",
                engine,
            )
            raise ProviderError(
                f"icrawler {engine} returned no files; the upstream service returned "
                "no parseable image results"
            )
        return [
            ComparisonResult(
                provider=f"icrawler_{engine}",
                local_path=str(path.relative_to(self.root_dir)),
                title=path.stem,
            )
            for path in files[:result_count]
        ]

    async def search_images(self, query: str) -> ImageResult | None:
        raise ProviderError(
            "icrawler returns local files; use the comparison endpoint instead"
        )

    async def search_comparison(
        self, engine: str, query: str, result_count: int | None = None
    ) -> list[ComparisonResult]:
        if engine != "bing":
            raise ValueError("only the bing engine is supported")
        return await asyncio.wait_for(
            asyncio.to_thread(
                self._crawl, engine, query, result_count or self.result_count
            ),
            timeout=self.timeout_seconds,
        )

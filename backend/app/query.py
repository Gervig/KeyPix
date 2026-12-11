import hashlib
import re


def image_query(query: str) -> str:
    """Remove workbook disambiguators before searching for a board image."""
    previous = ""
    normalized = query
    while normalized != previous:
        previous = normalized
        normalized = re.sub(r"\s*\([^()]*\)", "", normalized)
    return re.sub(r"\s+", " ", normalized).strip()


def normalize_query(query: str) -> str:
    return re.sub(r"\s+", " ", query.strip()).casefold()


def cache_key(query: str, namespace: str = "image:v1") -> str:
    normalized = normalize_query(query)
    digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
    return f"{namespace}:query:{digest}"

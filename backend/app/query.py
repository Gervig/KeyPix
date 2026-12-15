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


def search_term(query: str, include_context: bool = True, mode: str = "words") -> str:
    """The one string used to search for, cache and show the image of a card.

    Every code path (board batch, single lookup, image options) must go through this, so a card and
    its image-options window always search for, and cache under, the same thing.

    mode "words": "Malenia (Elden Ring)" -> "Malenia Elden Ring" (name and context, no brackets)
    mode "full":  the label exactly as written
    mode "name":  the label without its bracketed context
    include_context=False is the legacy switch for mode "name".
    """
    collapsed = re.sub(r"\s+", " ", query).strip()
    if not include_context or mode == "name":
        return image_query(query) or collapsed
    if mode == "full":
        return collapsed
    words = re.sub(r"\s+", " ", re.sub(r"[()\[\]]", " ", query)).strip()
    return words or collapsed


def normalize_query(query: str) -> str:
    return re.sub(r"\s+", " ", query.strip()).casefold()


def cache_key(query: str, namespace: str = "image:v1") -> str:
    normalized = normalize_query(query)
    digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
    return f"{namespace}:query:{digest}"

from app.query import cache_key, normalize_query


def test_normalize_query():
    assert normalize_query("  Orange   CAT\t") == "orange cat"


def test_cache_key_is_deterministic_and_normalized():
    assert cache_key(" Orange cat ") == cache_key("orange  CAT")
    assert cache_key("orange cat") != cache_key("blue cat")

# Redis caching for faster image rendering

KeyPix uses Redis as a short-lived lookup cache for normal image searches. The
cache is designed to make repeated board loads faster by avoiding repeated
calls to the external image provider. It does not store image files.

## What is cached

The cached value is a JSON representation of the successful
[`ImageResult`](../backend/app/models.py), together with:

- `normalized_query`
- `cached_at`
- `image_url`
- optional `thumbnail_url`, `source_url`, `title`, `width`, and `height`

The browser receives these URLs and loads the actual image directly. Redis
therefore removes provider search latency and provider rate-limit pressure,
but it does not act as an image CDN and does not eliminate the browser's
request to the remote image host.

## Cache key construction

[`backend/app/query.py`](../backend/app/query.py) normalizes a query by:

1. Trimming leading and trailing whitespace.
2. Collapsing runs of whitespace to one space.
3. Applying case folding.

The normalized query is hashed with SHA-256. The key format is:

```text
<namespace>:query:<sha256(normalized-query)>
```

The application creates the cache with a provider-specific namespace:

```text
image:v2:<configured-provider>
```

For example, a DDGS lookup has a key shaped like:

```text
image:v2:ddgs:query:<sha256-of-normalized-query>
```

The provider namespace is important when switching providers. A result created
by the mock provider or DDGS cannot accidentally be returned as if it came from
another provider.

## Lookup and write-through behavior

### Single image endpoint

`GET /api/v1/image?q=...` follows this sequence:

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as FastAPI
    participant R as Redis
    participant P as Image provider

    B->>A: GET /api/v1/image?q=...
    A->>R: GET cache key
    alt Cache hit
        R-->>A: Cached JSON
        A-->>B: ImageResponse(cached=true)
    else Cache miss
        R-->>A: nil
        A->>P: search_images(query)
        P-->>A: ImageResult
        A->>R: SET JSON EX CACHE_TTL_SECONDS
        A-->>B: ImageResponse(cached=false)
    end
```

Successful results are written with Redis `SET ... EX`, using
`CACHE_TTL_SECONDS` (seven days by default). Cache entries are temporary and
expire automatically; Redis is not the system of record.

If the provider returns no result, the endpoint returns `404` and does not
write a negative cache entry. If the provider fails, the endpoint returns
`502`. If the cache write fails after a successful provider call, the failure
is logged and the uncached provider result is still returned.

### Board batch endpoint

The board uses `POST /api/v1/images` with up to 1,000 query strings. The
endpoint:

1. Drops blank queries.
2. Applies `search_term`, which collapses whitespace and keeps the parenthetical
   workbook context such as `(Dress-up Darling)`. With
   `IMAGE_SEARCH_INCLUDE_CONTEXT=false` it removes that context instead. The
   image picker (`/api/v1/images/options`) uses the same term and writes what it
   finds to the same cache entry.
3. Deduplicates normalized search queries while retaining a map back to each
   original label.
4. Performs cache lookup and provider work with a semaphore capped at eight
   concurrent lookups.
5. Writes successful misses to the same versioned Redis namespace.
6. Returns `null` for an individual failed or empty lookup so the rest of the
   board can still render.

This batching and bounded concurrency are important for initial board load:
the frontend can request the full board and TODO list in one HTTP request,
while the backend avoids making hundreds of sequential provider calls.

## What is not cached

The following paths intentionally bypass this cache:

- `GET /api/v1/compare`
- DDGS comparison results
- icrawler comparison files
- workbook data
- browser-local TODO data
- the remote image bytes loaded by the browser

The comparison route is intended to provide live provider samples, so caching
would hide changes in provider behavior and image quality.

## TTL and invalidation

There is no explicit invalidation endpoint. Entries are invalidated by:

- natural expiry after `CACHE_TTL_SECONDS`;
- changing the provider namespace, such as switching from `ddgs` to `mock`;
- clearing the Redis database or deleting individual Redis keys operationally.

`NEGATIVE_CACHE_TTL_SECONDS` exists in configuration and is passed into
`ImageCache`, but the current `ImageCache` implementation does not store
negative results. A missing result is therefore retried on the next request.

## Failure and readiness behavior

- `/ready` calls Redis `PING` and returns HTTP `503` when Redis is unavailable.
- A corrupt JSON cache value is treated as a cache miss and logged as a
  warning.
- Cache reads fail open: a Redis read error is logged and treated as a miss, so
  the provider can still return a result.
- Cache writes are best-effort after a provider success. The image can still
  render during a Redis write problem, but subsequent requests will likely
  call the provider again.

These choices keep successful provider responses available when only the
write-back operation fails while still exposing infrastructure problems through
readiness and normal request errors.

## Local development

Start Redis with:

```powershell
docker compose up -d redis
```

Then configure the backend using `.env` or the values in
[`.env.example`](../.env.example). A normal image lookup can be used to
exercise the cache:

```powershell
curl "http://localhost:8000/api/v1/image?q=orange%20cat"
```

The first successful response has `"cached": false`; a subsequent equivalent
query, such as `ORANGE  CAT`, should return `"cached": true` while the entry is
still present and valid in Redis.

# KeyPix

KeyPix maps a text query to an image URL. It uses FastAPI and Redis on the
backend and a small React/Vite interface in the frontend. The default mock
provider makes the project usable without an API key.

## Architecture

```mermaid
sequenceDiagram
    participant Browser
    participant API as FastAPI
    participant Redis
    participant Provider as Image provider
    Browser->>API: GET /api/v1/image?q=...
    API->>API: normalize query and hash cache key
    API->>Redis: GET image:v1:query:<sha256>
    alt cache hit
        Redis-->>API: cached JSON
    else cache miss
        API->>Provider: search images
        Provider-->>API: image metadata
        API->>Redis: SET JSON with TTL
    end
    API-->>Browser: image URL and cached flag
```

## Prerequisites

- Python 3.12 or newer
- Node.js 18 or newer and npm
- Docker Desktop (for Redis), or a compatible local Redis server

## Run locally

1. Copy `.env.example` to `.env`. The defaults use the deterministic mock
   provider and a Redis instance on `localhost:6379`.
2. Start Redis:

   ```shell
   docker compose up -d redis
   ```

3. Start the backend in a virtual environment:

   ```shell
   cd backend
   python -m venv .venv
   .venv\Scripts\activate       # Windows
   pip install -e ".[test]"
   uvicorn app.main:app --reload
   ```

4. In another terminal, start the frontend:

   ```shell
   cd frontend
   npm install
   npm run dev
   ```

   Open the URL printed by Vite (usually http://localhost:5173).

Run backend tests with `cd backend && pytest`. Build the frontend with
`cd frontend && npm run build`.

## Configuration

All settings are environment variables; `.env` is intentionally ignored by
Git. Important options are:

| Variable | Default | Purpose |
| --- | --- | --- |
| `REDIS_URL` | `redis://localhost:6379/0` | Redis connection |
| `CACHE_TTL_SECONDS` | `604800` | Seven-day successful-result TTL |
| `NEGATIVE_CACHE_TTL_SECONDS` | `0` | Reserved for conservative negative caching |
| `IMAGE_PROVIDER` | `mock` | `mock` or `serpapi` |
| `SERPAPI_API_KEY` | empty | Secret used only by the backend |
| `VITE_API_BASE_URL` | `http://localhost:8000` | Frontend API origin |

The mock provider returns deterministic metadata and never claims to have
performed a real search. To use the documented SerpApi Google Images API,
set `IMAGE_PROVIDER=serpapi` and provide `SERPAPI_API_KEY`. Provider failures,
timeouts, malformed responses, and empty results are converted to safe API
responses; credentials are never sent to the browser.

## API examples

```shell
curl "http://localhost:8000/api/v1/image?q=orange%20cat"
curl "http://localhost:8000/health"
curl "http://localhost:8000/ready"
```

Example response:

```json
{
  "query": "orange cat",
  "image_url": "https://images.unsplash.com/...",
  "source_url": "https://unsplash.com/",
  "title": "Mock image for orange cat",
  "width": 1200,
  "height": 800,
  "cached": false
}
```

## Caching concepts

Queries are trimmed, whitespace is collapsed, and case is normalized before
being hashed with SHA-256. Thus equivalent queries share a key:
`image:v1:query:<sha256-of-normalized-query>`. Redis stores the JSON result and
expires it after the configured TTL. The first request is a **cache miss**;
the next equivalent request is a **cache hit** and does not call the provider.
The `cached` response field describes that request, not the stored JSON.

This first version intentionally uses a simple get/search/set flow. Concurrent
misses can therefore cause a cache stampede (duplicate provider searches).
A future iteration can add a short-lived, token-owned Redis lock with bounded
waiting. A cache is also not a permanent database: entries expire, Redis data
can be lost, and a real deployment needs persistence, rate limiting, metrics,
and an explicit availability policy.

## Known limitations

KeyPix returns third-party URLs and does not download or proxy image files.
Some sources disallow hotlinking, so the UI reports image load failures.
SerpApi usage is subject to its own pricing, terms, quotas, and rate limits.
Public deployment should add authentication/rate limiting, HTTPS, monitoring,
and a stricter configured CORS allowlist.

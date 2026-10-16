# KeyPix

KeyPix is a small FastAPI, Redis, and React application for comparing image
search approaches. It currently includes:

- **DDGS**: returns remote image and thumbnail URLs plus search metadata.
- **icrawler + Google Images**: downloads image files locally.
- **icrawler + Bing Images**: downloads image files locally.

The comparison workflow intentionally does not use Redis. It is a local
development tool for judging relevance and image quality. The normal
`/api/v1/image` endpoint still uses the Redis-backed provider architecture.

## Setup

Prerequisites:

- Python 3.12+
- Node.js 18+ and npm
- Docker Desktop, or a local Redis server

The repository already uses `backend\.venv`. From the repository root:

```powershell
cd backend
.venv\Scripts\python.exe -m pip install -e ".[test]"
```

Start Redis:

```powershell
docker compose up -d redis
```

Copy `.env.example` to `.env` and adjust values if needed.

## Start KeyPix

Start the backend:

```powershell
cd backend
.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

Start the comparison frontend in another terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open the Vite URL, normally `http://localhost:5173`. Enter a query such as:

```text
Elden Ring Malenia concept art
```

The interface sends one request to `/api/v1/compare`. The backend starts DDGS,
Google icrawler, and Bing icrawler concurrently. A failure or upstream block
in one provider is reported in that provider's column without hiding the
other columns.

## Comparison API

```powershell
curl "http://localhost:8000/api/v1/compare?q=Elden%20Ring%20Malenia%20concept%20art&limit=10"
```

Each response item identifies its provider and uses fields only when that
provider supplies them:

```json
[
  {
    "provider": "ddgs",
    "results": [
      {
        "provider": "ddgs",
        "title": "Example",
        "image_url": "https://...",
        "thumbnail_url": "https://...",
        "source_url": "https://...",
        "local_path": null
      }
    ],
    "error": null
  },
  {
    "provider": "icrawler_google",
    "results": [
      {
        "provider": "icrawler_google",
        "title": "image",
        "image_url": null,
        "local_path": "/comparison-files/google/Elden_Ring_Malenia_concept_art/image.jpg"
      }
    ],
    "error": null
  }
]
```

DDGS results remain remote references: KeyPix never downloads them
automatically. icrawler files are written under `backend/data/comparison` by
default, with separate `google` and `bing` directories. They are displayed
through the restricted `/comparison-files/...` static route; arbitrary
filesystem paths are never accepted from the browser. Repeating a query uses
the same query directory, so existing files are naturally reused or
overwritten by icrawler rather than copied into an unbounded new directory.

## Normal image endpoint and Redis

The existing endpoint remains:

```powershell
curl "http://localhost:8000/api/v1/image?q=orange%20cat"
curl "http://localhost:8000/health"
curl "http://localhost:8000/ready"
```

Set `IMAGE_PROVIDER=ddgs` to use DDGS as the normal URL-returning provider.
`IMAGE_PROVIDER=mock` is the deterministic offline default. icrawler is
primarily a comparison provider because it produces local files rather than a
remote `image_url`; use the comparison endpoint for
`icrawler_google` and `icrawler_bing`.

Successful normal results are stored under the versioned Redis key
`image:v1:query:<sha256-of-normalized-query>` for seven days by default.
Comparison results are not cached: they are explicitly live samples for
provider evaluation. Cache hits avoid a provider call; TTL means the value
expires and is not a permanent database.

## Configuration

The main settings are:

| Variable | Default | Description |
| --- | --- | --- |
| `REDIS_URL` | `redis://localhost:6379/0` | Redis connection |
| `CACHE_TTL_SECONDS` | `604800` | Successful normal-result TTL |
| `IMAGE_PROVIDER` | `mock` | `mock` or `ddgs` for normal API requests |
| `DDGS_RESULT_COUNT` | `20` | Default DDGS comparison/provider limit |
| `ICRAWLER_RESULT_COUNT` | `10` | Default crawler limit |
| `ICRAWLER_DATA_DIR` | `data/comparison` | Local crawler output directory |
| `PROVIDER_TIMEOUT_SECONDS` | `15` | DDGS timeout setting |
| `ICRAWLER_TIMEOUT_SECONDS` | `60` | Maximum time per crawler |
| `VITE_API_BASE_URL` | `http://localhost:8000` | Frontend API origin |

## Tests and builds

Automated tests mock DDGS and icrawler, so they do not need the internet,
credentials, Redis, or live search engines:

```powershell
cd backend
.venv\Scripts\python.exe -m pytest
cd ..\frontend
npm run build
```

## Limitations

DDGS depends on upstream search-engine availability and may return empty,
malformed, or restricted results. icrawler uses public Google/Bing crawling
interfaces that can change or be blocked by anti-bot protections. KeyPix does
not bypass access controls. Live smoke tests can therefore fail for reasons
outside the application; those failures are different from automated unit
test failures.

This comparison interface is intended for local development, not public
deployment. A public service would need authentication, rate limiting,
monitoring, stricter CORS, storage controls, and a review of each provider's
terms. The application returns links or locally downloaded test files; it
does not make a permanent copy of remote images for production storage.

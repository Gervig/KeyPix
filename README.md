# KeyPix

KeyPix is a small FastAPI, Redis, and React application for comparing image
search approaches. It currently includes:

- **DDGS**: returns remote image and thumbnail URLs plus search metadata.
- **icrawler + Bing Images**: downloads image files locally.

The comparison workflow intentionally does not use Redis. It is a local
development tool for judging relevance and image quality. The normal
`/api/v1/image` endpoint still uses the Redis-backed provider architecture.

## Diamond board

The **Grid board** page loads the persisted 20 × 20-or-larger matrix from
`backend/data/board_state.json`. On the first read, the workbook
`docs/diamond_tier_list.xlsx` seeds this file. Later reads and layouts use
the state file only. The source workbook's bottom-right cell, `T20`, is placed
at the top corner of the rotated square. Use **Edit board** to draft moves,
swap or place cards, and save them back atomically to the server.

Use **Random cells** and **Roll selection** to choose a unique set of cells
without replacement. The TODO section starts with the workbook's entries from
row 30 and grows as you add items. TODOs are persisted by the backend and
appear in both the board page and edit page. Moving a card to TODO does not
delete it; deletion is available only through the TODO card's image options.
TODO random selection is independent from the main board.

Board images are searched for with the full label, including the parenthetical
context (for example `Malenia (Elden Ring)`). The board, the single lookup and
the image picker all use the same search term, so a card and its picker always
show the same image. Set `IMAGE_SEARCH_INCLUDE_CONTEXT=false` to search for the
bare name instead.

Click a board image to open the image picker. It lists the available search
results and lets you move through them, set the active result, enter a manual
URL, upload a local image, or crop and zoom the board display. Manual mappings
are stored in `backend/data/manual_images.json` with the normalized search key
and selected URL or upload filename. Uploaded files are served from
`backend/data/uploads`. Set `USE_MANUAL_IMAGES=false` to disable manual
overrides while retaining the stored mappings.

The backend batch endpoint is:

```powershell
curl -X POST http://localhost:8000/api/v1/images `
  -H "Content-Type: application/json" `
  -d '{"queries":["orange cat","Malenia"]}'
```

It deduplicates queries, checks Redis first, and performs uncached provider
lookups concurrently with a bounded eight-request semaphore. This prevents
the board from making hundreds of sequential requests while still storing
successful results under the normal versioned cache keys. With
`IMAGE_PROVIDER=mock`, it is fast and offline-friendly. With `IMAGE_PROVIDER=ddgs`,
loading a full board can be slow or limited by upstream search restrictions;
the UI still renders cells when individual image lookups fail. The mock
provider intentionally returns a labeled placeholder image. Set
`IMAGE_PROVIDER=ddgs` in `.env` and restart the backend to request real remote
image results.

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

The interface sends one request to `/api/v1/compare`. The backend starts DDGS
and Bing icrawler concurrently. A failure or upstream block in one provider is
reported in that provider's column without hiding the other column.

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
  }
]
```

DDGS results remain remote references: KeyPix never downloads them
automatically. icrawler files are written under `backend/data/comparison` by
default, in a `bing` directory. They are displayed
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
DDGS is the default normal provider. Set `IMAGE_PROVIDER=mock` only when you
want deterministic placeholders for offline development. icrawler is
primarily a comparison provider because it produces local files rather than a
remote `image_url`; use the comparison endpoint for
`icrawler_bing`.

Successful normal results are stored under a provider-specific, versioned Redis
key such as `image:v4:ddgs:query:<sha256-of-normalized-query>` for seven days
by default. Provider-specific namespaces prevent old mock results from being
returned after switching to DDGS.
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
| `IMAGE_SEARCH_INCLUDE_CONTEXT` | `true` | Search with full labels including parenthetical context |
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
malformed, or restricted results. icrawler's Bing interface can change or be
blocked by anti-bot protections. KeyPix does not bypass access controls.
Live smoke tests can therefore fail for reasons outside the application; those
failures are different from automated unit test failures.

This comparison interface is intended for local development, not public
deployment. A public service would need authentication, rate limiting,
monitoring, stricter CORS, storage controls, and a review of each provider's
terms. The application returns links or locally downloaded test files; it
does not make a permanent copy of remote images for production storage.

# KeyPix architecture

This document describes the application as it is currently implemented. KeyPix
is a small two-part application:

- A React/Vite frontend that renders the diamond board and provider comparison
  views.
- A FastAPI backend that loads board data, resolves image searches, and
  coordinates Redis caching and external image providers.

Redis is an infrastructure dependency of the normal image lookup path. It is
not used by the provider comparison path.

## System overview

```mermaid
flowchart LR
    Browser["React/Vite frontend"]
    API["FastAPI backend"]
    Redis[("Redis 7")]
    Workbook["docs/diamond_tier_list.xlsx"]
    DDGS["DDGS image provider"]
    Crawler["icrawler + Bing"]
    Files["backend/data/comparison"]
    Remote["Remote image URLs"]

    Browser -->|"GET /api/v1/board"| API
    API -->|"seed if missing"| Workbook
    API <-->|"read/write JSON state"| BoardState["backend/data/board_state.json"]
    Browser -->|"POST /api/v1/images"| API
    API <-->|"cache get/set"| Redis
    API -->|"cache miss"| DDGS
    DDGS --> Remote
    API -->|"GET /api/v1/compare"| DDGS
    API -->|"GET /api/v1/compare"| Crawler
    Crawler --> Files
    Browser -->|"load image URL"| Remote
    Browser -->|"load comparison file"| API
```

The default development setup exposes Redis only on loopback through
`compose.yaml`. Redis data is stored in the `redis_data` Docker volume and
Redis is started with append-only persistence enabled.

## Runtime components

### Frontend

The frontend entry point is
[`frontend/src/main.tsx`](../frontend/src/main.tsx). It contains the current
application views:

- **Grid board** calls `GET /api/v1/board`, then sends board and server TODO
  labels to `POST /api/v1/images`.
- **Edit board** maintains a local draft, supports undo/redo and drag/click
  moves, and saves layouts through `PUT /api/v1/board/layout`.
- **Search lab** calls `GET /api/v1/compare` and displays DDGS and
  `icrawler_bing` results side by side.
- The API origin is configured with `VITE_API_BASE_URL`, falling back to
  `http://localhost:8000`.
- The workbook seeds `backend/data/board_state.json` once. Afterwards board
  layout and TODO mutations are persisted there with revisions and atomic writes.
- Browser-local TODO keys are migrated to the server once, then removed.

The board requests one batch rather than making one browser request per cell.
The backend returns a map keyed by the original query so the UI can preserve
the original labels even when a parenthetical suffix is removed for searching.

### Backend

The application is created in
[`backend/app/main.py`](../backend/app/main.py). During the FastAPI lifespan it:

1. Creates or receives an async Redis client.
2. Creates an `ImageCache` with a provider-specific namespace.
3. Selects the configured normal image provider.
4. Closes an internally-created Redis client during shutdown.

The main API surfaces are:

| Endpoint | Purpose | Redis-backed |
| --- | --- | --- |
| `GET /health` | Process health check | No |
| `GET /ready` | Checks that Redis responds to `PING` | Indirectly |
| `GET /api/v1/board` | Reads or seeds persisted board state | No |
| `PUT /api/v1/board/layout` | Atomically saves a revised layout at a base revision | No |
| `POST /api/v1/board/todos` | Appends a server TODO and increments revision | No |
| `DELETE /api/v1/board/todos?name=...` | Deletes a TODO only; board cards require moving to TODO first | No |
| `GET /api/v1/image?q=...` | One normal image lookup | Yes |
| `POST /api/v1/images` | Batched normal lookups used by the board | Yes |
| `GET /api/v1/compare?q=...&limit=...` | Live DDGS/icrawler comparison | No |

### Data and providers

- [`backend/app/board.py`](../backend/app/board.py) reads the workbook.
- [`backend/app/query.py`](../backend/app/query.py) normalizes cache queries
  and builds the one search term (`search_term`) shared by the board, the
  single lookup and the image picker.
- [`backend/app/providers/ddgs_provider.py`](../backend/app/providers/ddgs_provider.py)
  returns remote image and thumbnail URLs.
- [`backend/app/providers/icrawler_provider.py`](../backend/app/providers/icrawler_provider.py)
  downloads comparison files below the configured comparison directory.
- The comparison endpoint exposes those downloaded files only through the
  restricted `/comparison-files/...` static route.

## Request flows

### Board load

1. The browser requests `/api/v1/board`.
2. The backend seeds `board_state.json` from the workbook only if that file is missing.
3. The browser receives the persisted grid, TODOs, and revision.
4. The browser posts the labels to `/api/v1/images`.
5. The backend removes empty queries, turns each label into its search term
   (`search_term`), deduplicates the terms, and looks up each unique term.
6. Each lookup checks Redis first. Only misses call the configured provider.
7. Successful provider results are written to Redis and returned to the browser.
8. The browser renders the thumbnail URL when available, otherwise the image
   URL. The browser still downloads the image from that remote URL; Redis
   avoids repeating the provider search, not the browser's image download.

### Provider comparison

The Search lab calls `/api/v1/compare`. The backend starts DDGS and icrawler
operations concurrently and returns one result group per provider. Failures
are isolated to the provider group. This route deliberately does not read or
write Redis because it is intended to show live samples while evaluating
providers.

## Configuration

Configuration is loaded from `.env` by
[`backend/app/config.py`](../backend/app/config.py). The most relevant
settings are:

| Setting | Default in code | Role |
| --- | --- | --- |
| `REDIS_URL` | `redis://localhost:6379/0` | Redis connection |
| `CACHE_TTL_SECONDS` | `604800` | Successful normal-result TTL |
| `IMAGE_PROVIDER` | `ddgs` | Normal provider selection |
| `IMAGE_SEARCH_INCLUDE_CONTEXT` | `true` | Search with full labels including parenthetical context |
| `VITE_API_BASE_URL` | `http://localhost:8000` | Frontend API origin |

The repository's `.env.example` is the recommended starting point for local
configuration.

## Operational boundaries

- Redis availability is required for readiness and for normal image endpoints.
- A Redis read failure is logged and treated as a cache miss, allowing the
  provider result to be returned when the provider is available.
- A failure while writing a successful result to Redis is logged, but the
  provider result is still returned to the caller.
- Provider failures on a normal lookup become `502`; an empty provider result
  becomes `404`.
- The comparison UI is for local development and provider evaluation, not a
  public image proxy or permanent image store.

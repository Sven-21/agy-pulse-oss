# AGY Pulse Architecture

AGY Pulse follows a **Single-Computation, Multi-Surface** design: all telemetry, cost estimation, quota thresholds, and burn-rate forecasts are computed once in the pure-Node backend and projected cleanly onto four read-only surfaces.

```mermaid
flowchart LR
  subgraph Sources["Local Read-Only Telemetry Sources"]
    LS["Antigravity Language Server\n(127.0.0.1 RPC)"]
    SQL["CLI / IDE SQLite DBs\n(Read-Only Protobuf Wire)"]
    TR["transcript.jsonl\n(Offline Fallback)"]
    CAT["Bundled pricing-catalog.json\n(Zero Outbound Network)"]
  end

  subgraph Core["Single-Computation Backend (sidecars/panel/backend/)"]
    TB["telemetry-builder.mjs\nusage-aggregator.mjs\nquota-reservation.mjs"]
    QF["quota-forecast.mjs\n(Burn Rate & 1-Line ETA)"]
    TH["shared/quota-thresholds.mjs\n(Unified Remaining-% Redlines)"]
    OV["local-overlay.mjs\n(Pure JSON: profile / feeds / providers)"]
  end

  subgraph Surfaces["Read-Only Surfaces"]
    SC["Antigravity Sidecar\n(AUX_PANE Webview)"]
    WEB["Standalone Web UI\n(127.0.0.1:8787 / ssh -L)"]
    API["Loopback HTTP API\n(/pulse/v1/* GET-only, 0 CORS)"]
    CLI["CLI StatusLine\n(cli-statusline.mjs --print)"]
  end

  LS --> TB
  SQL --> TB
  TR --> TB
  CAT --> TB
  TB --> QF
  TB --> TH
  QF --> SC
  QF --> WEB
  QF --> API
  TH --> CLI
  OV -. "Settings defaults & UI-only /api/local-feeds" .-> WEB
  OV -. "Settings defaults & UI-only /api/local-feeds" .-> SC
```

---

## Core Design Principles

### 1. Strict Read-Only Data Ingestion
- **Tier 1 (Live RPC)**: Discovers the local Antigravity Language Server on loopback (`ls-discovery.mjs`, `ls-rpc.mjs`) using read-only RPCs (`GetUserStatus`, `GetAllCascadeTrajectories`, `GetCascadeTrajectory`).
- **Tier 2 (SQLite Offline Fallback)**: Opens local Antigravity CLI/IDE SQLite files via Node.js built-in `node:sqlite` in read-only mode (`sqlite-client.mjs`, `cli-sqlite-reader.mjs`).
- **Tier 3 (Transcript Fallback)**: Falls back to local `transcript.jsonl` logs when neither RPC nor SQLite is available (`transcript-fallback.mjs`).
- **Zero Host Mutation**: AGY Pulse never opens CDP debug ports, never patches `app.asar`, never writes `~/.gemini/antigravity-cli/settings.json`, and never proxies CloudCode traffic.

### 2. Zero External Runtime Dependencies & Zero Outbound Network
- Runs directly on Node.js `>= 22.5` ESM using only built-in modules (`node:http`, `node:sqlite`, `node:zlib`, `node:crypto`, `node:fs`).
- Frontend assets (`sidecars/panel/app.js` and `sidecars/panel/styles.css`) are deterministically compiled by `scripts/build-bundle.mjs` from modular ES sources under `sidecars/panel/src/`.
- All model pricing data is pinned to the repository-bundled `pricing-catalog.json`. Gate 8 of `npm run audit:oss` proves zero non-loopback network traffic during clean test runs.

### 3. Open-Source Core vs External Declarative Local Overlay
- The repository ships 100% generic code with zero personal or machine-specific configuration.
- Optional user overrides live exclusively outside the repo in `~/.config/agy-pulse/local/` as pure JSON (`profile.json`, `feeds.json`, `providers.json`).
- **3-Layer Precedence**: Bundled Defaults (Layer 1) → `local/profile.json` (Layer 2) → User Settings UI edits in `data/settings.json` (Layer 3).
- **Strict API Boundary**: External feeds from `feeds.json` are served only to the panel UI via `/api/local-feeds` and are **never** exposed on `/pulse/v1/*`.

### 4. Read-Only Loopback API (`/pulse/v1/*`)
- Implemented in `sidecars/panel/backend/pulse-api.mjs` and mounted before general `/api/*` handlers in `standalone-server.mjs`.
- Accepts `GET` only (`POST`/`PUT`/`DELETE`/`PATCH` return `405 Method Not Allowed` with `Allow: GET`), rejects non-loopback requests with `403`, strips all `Access-Control-*` headers, and projects every payload through frozen field allowlists (never exposing user prompts, conversation content, credentials, or local filesystem paths).

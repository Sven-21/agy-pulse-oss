# AGY Pulse Local Read-Only HTTP API (`/pulse/v1/*`)

When running `standalone.mjs` (or the sidecar bridge daemon), AGY Pulse exposes a lightweight, strictly read-only loopback JSON API designed for local scripts, status bars, tmux widgets, and personal dashboards.

## Security Contract

- **Loopback-only**: Only requests originating from `127.0.0.1` / `::1` with a loopback `Host` header are accepted (non-loopback requests return `403 Forbidden`).
- **Strictly `GET`-only**: Any `POST`, `PUT`, `PATCH`, or `DELETE` request returns `405 Method Not Allowed` with header `Allow: GET`.
- **Zero CORS headers**: No `Access-Control-*` headers are ever emitted, preventing arbitrary websites from probing your local telemetry.
- **Frozen field allowlists**: Every endpoint projects data through an explicit field allowlist. User prompts, chat messages, credentials, external local feeds, and local filesystem paths are **never** exposed.

---

## Endpoints

### 1. `GET /pulse/v1/health`

Returns service health, version, active data sources, and whether demo mode or a local overlay is active (without revealing any overlay paths or feed data).

```bash
curl -s http://127.0.0.1:8787/pulse/v1/health | jq .
```

Example response:

```json
{
  "schema": "agy-pulse.health.v1",
  "version": "0.2.0",
  "status": "ok",
  "uptimeSec": 12,
  "timestamp": "2026-11-24T14:30:00.000Z",
  "sources": {
    "lsConnected": false,
    "cliSqliteAvailable": false,
    "catalogVersion": "2026-11-20",
    "catalogUpdatedAt": "2026-11-20T00:00:00Z",
    "demoMode": true
  },
  "overlayActive": false
}
```

### 2. `GET /pulse/v1/quota`

Returns the tightest remaining quota window, single-computation burn-rate & bilingual forecast, and normalized per-pool remaining percentages & reset timestamps.

```bash
curl -s http://127.0.0.1:8787/pulse/v1/quota | jq .
```

Example response:

```json
{
  "schema": "agy-pulse.quota.v1",
  "timestamp": "2026-11-24T14:30:00.000Z",
  "stale": false,
  "redline": "warn",
  "thresholds": { "warnPct": 30, "dangerPct": 10 },
  "tightestPool": {
    "poolKey": "Claude",
    "poolLabel": "Claude",
    "window": "5h",
    "remainingPct": 18,
    "resetTime": "2026-11-24T16:30:00.000Z",
    "redline": "warn"
  },
  "burnRatePctPerHour": 11.25,
  "etaHours": 1.6,
  "forecast": {
    "status": "depletes_before_reset",
    "en": "Depletes in ~1.6h (24m before reset)",
    "zh": "约 1.6 小时后见底，比重置早 24 分钟"
  },
  "pools": [
    {
      "poolKey": "Claude",
      "poolLabel": "Claude",
      "remainingPct": 18,
      "usedPct": 82,
      "resetTime": "2026-11-24T16:30:00.000Z",
      "weeklyRemainingPct": 62,
      "weeklyUsedPct": 38,
      "weeklyResetTime": "2026-11-27T14:30:00.000Z",
      "redline": "warn",
      "isAvailable": true
    }
  ]
}
```

### 3. `GET /pulse/v1/sessions`

Returns sanitized session metrics (step counts, model ID, running state, token totals, estimated cost). Conversation titles, prompts, and workspace paths are excluded.

```bash
curl -s http://127.0.0.1:8787/pulse/v1/sessions | jq .
```

### 4. `GET /pulse/v1/workers` (alias: `GET /pulse/v1/swarm-watch`)

Returns active and recently observed subagent / Swarm worker telemetry, including inline anomaly flags (`step_spike` when `stepCount >= 25`, `stalled` when silent `>= 180s` while running) and estimated USD cost.

```bash
curl -s http://127.0.0.1:8787/pulse/v1/workers | jq .
```

---

## Optional Local Prefix Aliases (`apiAliases`)

If you have existing local scripts targeting a custom loopback path prefix, declare `apiAliases` in `~/.config/agy-pulse/local/profile.json`:

```json
{
  "apiAliases": ["/local-telemetry/v1"]
}
```

Requests to `/local-telemetry/v1/{health,quota,sessions,workers,swarm-watch}` are served with the exact same read-only loopback contract as `/pulse/v1/*`. See [`docs/local-overlay.md`](./local-overlay.md) for details.

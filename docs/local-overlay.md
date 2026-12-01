# Local Overlay Configuration (`~/.config/agy-pulse/local/`)

AGY Pulse ships with a clean, generic open-source core while allowing power users to customize defaults and attach read-only local status feeds on their own machine—**without forking the repository or executing custom JavaScript**.

## Security Model & Non-Negotiables

- **Declarative JSON only**: AGY Pulse reads at most three JSON files from `~/.config/agy-pulse/local/`:
  1. `profile.json` — default UI layout, zoom, density, thresholds, standalone port, and optional loopback API aliases.
  2. `feeds.json` — read-only local status strips rendered inside the panel UI (`LocalFeedWidget`).
  3. `providers.json` — declarative provider metadata flags (reserved for future multi-provider adapters).
- **Zero local JS execution**: `.js`/`.mjs` files in the overlay directory are ignored and never imported or evaluated.
- **Strict isolation from `/pulse/v1/*`**: External local feeds and local filesystem paths are served ONLY to the internal panel endpoint `/api/local-feeds` and are **never** exposed on `/pulse/v1/*`.
- **Disabled in clean/demo/test modes**: Setting `AGY_PULSE_DISABLE_LOCAL_OVERLAY=1` or running `--demo` / `?demo=1` completely bypasses `~/.config/agy-pulse/local/`.
- **Strict feed guardrails**:
  - Local file feeds must be regular files (no symlinks/FIFOs/devices) `<= 64 KiB` and valid JSON.
  - Local HTTP feeds must target `127.0.0.1` only (`GET` only, `<= 1000 ms` timeout, `<= 64 KiB`, `redirect: 'error'`, zero credentials in URL).
  - Optional clickable links (`linkUrl`) must use `http://` or `https://` without embedded credentials.

---

## 3-Layer Configuration Precedence

Settings resolve in strict priority order:

```text
Layer 1 (lowest):  Open-source defaults (bundled in AGY Pulse)
Layer 2 (middle):  ~/.config/agy-pulse/local/profile.json (allowlisted keys only)
Layer 3 (highest): User edits saved via the Settings UI (data/settings.json)
```

When you click **Reset All Defaults** in **Settings → Advanced**, AGY Pulse clears your manual overrides in Layer 3 and restores Layer 2 (`profile.json`, if present) on top of Layer 1 defaults.

---

## Quick Start

Copy the example templates from [`examples/local-overlay/`](../examples/local-overlay/):

```bash
mkdir -p ~/.config/agy-pulse/local
cp examples/local-overlay/profile.example.json ~/.config/agy-pulse/local/profile.json
cp examples/local-overlay/feeds.example.json ~/.config/agy-pulse/local/feeds.json
cp examples/local-overlay/sample-feed-data.json ~/.config/agy-pulse/local/sample-feed-data.json
```

Reload the panel or restart `standalone.mjs`. Check **Settings → Advanced → Local Overlay & CLI StatusLine** to inspect active feeds and any validation warnings.

---

## File Schemas

### 1. `profile.json`

Allowlisted keys (unknown keys are ignored with a diagnostic warning):

| Key | Type | Example | Notes |
| --- | --- | --- | --- |
| `overviewModules` | `string[]` | `["budget","context","metrics","live","local_feed"]` | Card order on the Live Overview tab |
| `overviewMetrics` | `string[]` | `["tps","ttft","cache_hit","session_cost"]` | 1–4 cells inside Live Metrics |
| `panelZoom` | `number` | `1.075` | Snapped to `[0.85, 0.925, 1, 1.075, 1.15, 1.225, 1.3]` |
| `density` | `string` | `"comfortable"` \| `"compact"` | Card spacing preset |
| `quotaThresholds` | `object` | `{ "warnPct": 30, "dangerPct": 10 }` | Unified remaining-% warning & critical redlines |
| `standalonePort` | `number` | `8787` | Default standalone HTTP port (`1024–65535`) |
| `apiAliases` | `string[]` | `["/local-telemetry/v1"]` | Optional loopback read-only prefix aliases for `/pulse/v1/*` |

### 2. `feeds.json`

Top-level JSON array (max 12 feeds). Each object supports:

```json
{
  "id": "daily-focus",
  "title": "Daily Focus",
  "sourceType": "file",
  "path": "~/.config/agy-pulse/local/sample-feed-data.json",
  "linkUrl": "https://example.org/workspace-board",
  "linkLabel": "Board",
  "timezone": "UTC",
  "map": {
    "itemsPath": "tasks",
    "titleKey": "title",
    "badgeCountPath": "openCount",
    "datePath": "updatedDate"
  }
}
```

For an HTTP feed from a loopback service, set `"sourceType": "http"` and `"url": "http://127.0.0.1:<port>/status.json"`.

### 3. `providers.json`

```json
{
  "providers": [
    {
      "id": "antigravity-local",
      "kind": "antigravity",
      "label": "Google Antigravity (Local)",
      "enabled": true
    }
  ]
}
```

---

## Testing Your Overlay

Run the built-in overlay contract suite against the bundled examples:

```bash
cd sidecars/panel
npm run test:overlay
```

To temporarily bypass your personal overlay without deleting it:

```bash
cd sidecars/panel
npm run dev:clean
```

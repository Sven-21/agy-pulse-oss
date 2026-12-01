<!-- section:hero -->
<p align="center">
  <img src="./assets/logo.svg" alt="AGY Pulse Logo" width="64" height="64" />
</p>

<h1 align="center">AGY Pulse</h1>

<p align="center">
  <strong>Unofficial, strictly read-only, local-only usage, speed, context &amp; quota monitor for Google Antigravity.</strong>
</p>

<p align="center">
  <a href="./README.zh-CN.md">简体中文</a> ·
  <a href="./ARCHITECTURE.md">Architecture</a> ·
  <a href="./SECURITY.md">Security</a> ·
  <a href="./docs/api.md">Local API</a> ·
  <a href="./docs/local-overlay.md">Local Overlay</a> ·
  <a href="./UPSTREAM_DIFF.md">Upstream Diff</a>
</p>

> **Disclaimer**: AGY Pulse is an independent open-source project licensed under **GPL-3.0**. It is not affiliated with or endorsed by Google LLC or Google Antigravity. Derived from [`yuhuan-dev/antigravity-usage-monitor`](https://github.com/yuhuan-dev/antigravity-usage-monitor) `v1.5.5` (`710b09275f26a0028addcdf9b04194035e01eea2`); see [`NOTICE`](./NOTICE).

---

<!-- section:highlights -->
## Why AGY Pulse?

AGY Pulse preserves **100% of upstream's deep read-only telemetry engine** (Language Server RPC, 3-tier offline SQLite/transcript fallback, 10-channel context analyzer, all 4 quota pools + Ultra `5x`/`20x` badges + lease reservations, LOESS trend regression, `>90d` heatmap, `.xlsx` export, zero external npm dependencies) while enforcing strict read-only and privacy boundaries:

- **Zero Traffic Interception**: No CloudCode proxy (`SetCloudCodeURL` permanently removed).
- **Zero Credential / OAuth Handling**: No OAuth login, credential vault, or account switching.
- **Zero Host Injection**: No `--remote-debugging-port`, no `app.asar` patching, no desktop shortcut mutation.
- **Zero Outbound Network**: No remote updater or remote price sync (pinned to bundled `pricing-catalog.json`, verified by `audit:oss` Gate 8).
- **Zero CLI Config Mutation**: Never edits `~/.gemini/antigravity-cli/settings.json`; exposes read-only `cli-statusline.mjs --print`.
- **Single-Computation Clarity**: Unified WCAG AA Light & Dark theme, 5-stop typography, 7-step `--ui-panel-zoom`, Comfortable/Compact density, 1-sentence burn-rate forecast, Swarm worker anomaly pills (`step_spike` / `stalled`), and read-only loopback `/pulse/v1/*`.

---

<!-- section:comparison -->
## Side-by-Side Comparison vs Upstream `v1.5.5`

AGY Pulse stands on the shoulders of [`yuhuan-dev/antigravity-usage-monitor`](https://github.com/yuhuan-dev/antigravity-usage-monitor). Both projects share the same core telemetry parser while optimizing for different trade-offs:

| Dimension | Upstream `v1.5.5` | AGY Pulse `v0.2.0` |
| --- | --- | --- |
| **Core Read-Only Telemetry** (LS RPC, SQLite/transcript 3-tier fallback, 10-channel context, 4 quota pools, reservation tracker, LOESS, `>90d` heatmap, `.xlsx`) | Included | **100% Preserved** |
| **Zero External npm Dependencies (Node >= 22.5 ESM)** | Included | **Preserved** |
| **Host Window Injection (CDP overlay, launcher patching, host-i18n)** | Included | **Removed** (official Sidecar `AUX_PANE` + Standalone Web only) |
| **CloudCode Proxy / Context Override / OAuth Account Switcher / Session Migrator** | Included | **Removed** (strictly read-only policy) |
| **Outbound Network (Auto-Updater & Cloud Pricing Sync)** | Included | **Removed** (zero outbound calls; bundled `pricing-catalog.json`) |
| **CLI StatusLine Integration** | Auto-writes CLI `settings.json` | **Read-only `--print` snippet generator** |
| **Budget Burn-Rate 1-Line Forecast & Unified Remaining-% Thresholds** | — | **Added** (`quota-forecast.mjs` + `quota-thresholds.mjs`) |
| **Read-Only Loopback API (`/pulse/v1/*`)** | Internal `/api/*` only | **Added** (`GET`-only, `405 Allow: GET`, 0 CORS, allowlisted fields) |
| **UI Contrast, 7-Step Zoom, Density & 2-Level 4-Tab Settings** | Dual Classic/Modern, 3-level Settings | **Unified WCAG AA theme, 7-step zoom, density toggle, 2-level Settings** |
| **Deterministic Demo Mode (`--demo` / `?demo=1`)** | — | **Added** (zero local data required) |
| **Declarative JSON Local Overlay (`~/.config/agy-pulse/local/`)** | — | **Added** (zero local JS execution) |
| **Automated 8-Gate OSS Security & GPL Audit (`npm run audit:oss`)** | — | **Added** |

---

<!-- section:quickstart -->
## Quick Start (3 Lines)

Requires **Node.js `>= 22.5`** (uses built-in `node:sqlite` and `node:test`, zero `npm install` needed):

```bash
git clone https://github.com/Sven-21/agy-pulse-oss.git
cd agy-pulse-oss
node sidecars/panel/standalone.mjs --demo --port 8787
```

Open `http://127.0.0.1:8787` in your browser to explore deterministic Demo Mode (all 4 pools, burn-rate forecast, 10-channel context, Swarm worker alerts, 9 anomaly types, and 120-day heatmap).

To monitor your live local Antigravity session, omit `--demo`:
- **Standalone Web**: `node sidecars/panel/standalone.mjs --port 8787` (or `ssh -L 8787:127.0.0.1:8787` for remote servers).
- **Antigravity Sidecar Plugin**: Install or symlink the repository root (or extracted `dist/agy-pulse.zip`) into your Antigravity plugins directory — symlink-safe entrypoints are supported out of the box.

---

<!-- section:surfaces -->
## Read-Only Surfaces

### 1. Local Read-Only HTTP API (`/pulse/v1/*`)

Query sanitized telemetry from loopback (`127.0.0.1` only, `GET`-only, zero CORS, zero prompt text):

```bash
curl -s http://127.0.0.1:8787/pulse/v1/health | jq .
curl -s http://127.0.0.1:8787/pulse/v1/quota | jq .
curl -s http://127.0.0.1:8787/pulse/v1/sessions | jq .
curl -s http://127.0.0.1:8787/pulse/v1/workers | jq .
```

See [`docs/api.md`](./docs/api.md) for full schemas and optional `apiAliases`.

### 2. Read-Only CLI StatusLine (`--print`)

Print a ready-to-paste `"statusLine"` block for `~/.gemini/antigravity-cli/settings.json` without letting AGY Pulse modify your config file:

```bash
node sidecars/panel/cli-statusline.mjs --print --preset balanced --style bar
```

---

<!-- section:overlay -->
## External Declarative Local Overlay

Customize default panel layouts, zoom, thresholds, loopback API aliases, or read-only local status feeds via pure JSON in `~/.config/agy-pulse/local/` — with zero local JS execution and complete isolation from `/pulse/v1/*`:

```bash
mkdir -p ~/.config/agy-pulse/local
cp examples/local-overlay/profile.example.json ~/.config/agy-pulse/local/profile.json
cp examples/local-overlay/feeds.example.json ~/.config/agy-pulse/local/feeds.json
cp examples/local-overlay/sample-feed-data.json ~/.config/agy-pulse/local/sample-feed-data.json
```

See [`docs/local-overlay.md`](./docs/local-overlay.md) for full schemas and security guardrails.

---

<!-- section:development -->
## Build, Test & 8-Gate OSS Audit

All commands run from `sidecars/panel` with zero external dependencies:

```bash
cd sidecars/panel
npm run build         # Rebuilds app.js & styles.css and checks VERSION sync
npm test              # Runs full node:test suite in isolated temp HOME (overlay disabled)
npm run test:overlay  # Runs local-overlay contract tests against examples/local-overlay/
npm run audit:oss     # Runs all 8 OSS leak, security, GPL-3.0, API & zero-outbound gates
npm run pack:release  # Builds runtime-only dist/agy-pulse.zip
```

> Note: Outdated upstream screenshots showing removed host-overlay/account-switcher features were removed in `v0.2.0`; fresh demo-mode screenshots can be captured locally via `npm run dev:demo`.

---

<!-- section:roadmap -->
## Roadmap (Planned, Not Yet Implemented)

- **v0.3.0**: Runaway Worker Detection v2 (relative p90 steps, `$/min` burn rate, repeated same-tool loop); opt-in read-only `hooks.json` threshold alert (`<=400ms` cache-only); opt-in lightweight `pulse_budget` MCP tool (~100 tokens) + MCP App inline card spike.
- **v0.4.0**: Pluggable read-only multi-provider quota adapters (Claude Code + Codex standard local paths, opt-in default OFF); `/pulse/v1/digest?week=` weekly report; pricing catalog provenance URLs.

---

<!-- section:license -->
## License & Credits

Licensed under the **GNU General Public License v3.0 ([`LICENSE`](./LICENSE))**.

- Original upstream project: [`yuhuan-dev/antigravity-usage-monitor`](https://github.com/yuhuan-dev/antigravity-usage-monitor) (`v1.5.5`, commit `710b09275f26a0028addcdf9b04194035e01eea2`).
- Attribution & modification notice: [`NOTICE`](./NOTICE) and [`UPSTREAM_DIFF.md`](./UPSTREAM_DIFF.md).

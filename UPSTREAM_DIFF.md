# Upstream Diff & Maintenance Guide

AGY Pulse is a GPL-3.0 derivative of [`yuhuan-dev/antigravity-usage-monitor`](https://github.com/yuhuan-dev/antigravity-usage-monitor) anchored at tag `upstream/v1.5.5` (`710b09275f26a0028addcdf9b04194035e01eea2`).

We have deep respect for the upstream engineering work—especially the Language Server RPC decoder, 3-tier offline SQLite/transcript fallback, 10-channel context analyzer, quota reservation model, LOESS trend regression, and zero-dependency pure Node.js ESM stack. AGY Pulse preserves 100% of that read-only telemetry core while removing every invasive, privileged, or outbound-network surface.

---

## 1. Adopted & Preserved Core (100% Intact)

- **3-Tier Offline Telemetry Pipeline**: Local Language Server RPC (`ls-rpc.mjs`, `ls-discovery.mjs`) → Local CLI/IDE SQLite wire-protobuf decoder (`cli-sqlite-reader.mjs`, `sqlite-client.mjs`) → `transcript.jsonl` fallback (`transcript-fallback.mjs`), plus multi-file atomic cache (`cache-store.mjs`).
- **Quota & Reservation Engine**: All 4 pools (`Gemini`, `Argon`, `Claude`, `GPT`), Google AI Ultra `5x`/`20x` badges, 3-tier empirical burn-rate & lease reservation tracker (`quota-reservation.mjs`) with `?` hover popover, and collinear-compressed quota history (`account-quota-history.mjs`).
- **10-Channel Context Window Inspector**: `assistant`, `toolResults`, `userInput`, `subagent`, `checkpoint`, `systemPrompt`, `systemTools`, `mcpTools`, `skills`, `userRules`, plus main/subagent/Swarm context switcher.
- **Steps Detail & Performance Analytics**: Harmonic TPS, TTFT stage breakdown, 9 anomaly categories, auto-compaction markers, LOESS + OLS trend fit (`SessionStepCharts.js`), virtualized 2–14 column table with custom token combo DSL (`stepColumnRegistry.js`).
- **Historical Usage & Export**: `>90d` GitHub-style calendar heatmap (`TrendAreaChart.js`), App/IDE/CLI client-source breakdown, monthly charts, pure-Node `.xlsx` / CSV / Markdown export, and portable JSON preferences backup/import.
- **Standalone Loopback Web Server**: `standalone.mjs` / `standalone-server.mjs` with `--token` auth for non-loopback binds and same-origin `POST` protection.
- **Zero External npm Dependencies**: Pure Node.js `>= 22.5` ESM (`node:sqlite`, `node:test`, `node:zlib`).

---

## 2. Permanently Removed (Security & Read-Only Redlines)

| Upstream Surface | Removed Files | Reason |
| --- | --- | --- |
| CloudCode proxy & context window override | `backend/cloudcode-proxy.mjs`, `backend/context-windows.mjs`, `test/context-windows.test.mjs` | Never intercept or modify CloudCode API traffic (`SetCloudCodeURL`). |
| OAuth / credential vault / account switching | `backend/account-{oauth,login,http,switch,vault-crypto}.mjs`, `src/views/settings/SettingsAccountTab.js`, `test/account-switch.test.mjs` | Never handle Google OAuth tokens, OS credential stores, or kill/restart host apps. |
| CDP host window injection & overlay | `backend/window-bridge.mjs`, `backend/desktop-launcher-config.mjs`, `src/components/overlay/{WindowOverlayShell,CapsuleBarWidget}.js`, `src/styles/overlay.css`, `test/window-bridge.test.mjs` | Never launch with `--remote-debugging-port`, inject DOM into host windows, or mutate shortcuts/`.desktop` launchers. |
| Host UI translation packs | `host-i18n/`, `backend/host-i18n.mjs`, `test/host-i18n.test.mjs` | Depends on CDP injection and remote GitHub downloads. |
| Remote self-updater & remote pricing sync | `backend/plugin-updater.mjs`, remote fetch paths in `backend/pricing-catalog.mjs`, `test/plugin-updater.test.mjs` | Zero outbound network calls; pin to bundled `pricing-catalog.json`. |
| Cross-client session migration | `backend/session-migrator.mjs`, `test/session-migrator.test.mjs` | Strict read-only policy against Antigravity SQLite databases. |
| Automatic CLI config mutation | Write paths in `backend/cli-statusline-config.mjs` | Never mutate `~/.gemini/antigravity-cli/settings.json`; replaced with read-only `cli-statusline.mjs --print`. |

---

## 3. Refactored

- **Entrypoints & Version SSOT**: Symlink-safe `isDirectExecution()` (`shared/entrypoint-utils.mjs`) across all entrypoints; root `VERSION` checked by `build-bundle.mjs` against `plugin.json` and `sidecars/panel/package.json`.
- **Unified Quota Thresholds**: `shared/quota-thresholds.mjs` computes Remaining-% redlines (`> warnPct` ok, `dangerPct..warnPct` warn, `<= dangerPct` danger) consistently across UI, API, and CLI.
- **Visual Clarity & Ergonomics**: Replaced dual Classic/Modern themes with one WCAG AA high-contrast Light & Dark theme, 5-stop typography (`11.5px / 12px / 13px / 18px / 26px`), 7-step `--ui-panel-zoom`, Comfortable/Compact density toggle, `@container` narrow-sidebar breakpoints, `svg.getScreenCTM().inverse()` chart pointer math, and flattened 2-level 4-tab Settings (`General` / `Layout` / `Data` / `Advanced`).
- **Streamlined Overview**: Hero `BudgetWidget` (26px remaining %, 1-sentence forecast, compact pool bars, expandable full `QuotaPoolsWidget` drawer), quiet-when-idle `LiveWorkersWidget` (with inline `step_spike` `>=25` and `stalled` `>=180s` badges), optional `LocalFeedWidget`, and a single collapsible Data Sources status strip (`As of HH:MM`).

---

## 4. Added in AGY Pulse v0.2.0

- `sidecars/panel/backend/quota-forecast.mjs` — single-computation burn-rate & bilingual 1-sentence forecast (`safe_until_reset`, `depletes_before_reset`, `insufficient_data`).
- `sidecars/panel/backend/pulse-api.mjs` — strict read-only loopback `/pulse/v1/{health,quota,sessions,workers}` API (`GET`-only, `405 Allow: GET`, 0 CORS, frozen field allowlist).
- `sidecars/panel/backend/local-overlay.mjs` — pure-JSON declarative overlay loader (`~/.config/agy-pulse/local/{profile,feeds,providers}.json`) with 3-layer config precedence and strict feed guardrails.
- `sidecars/panel/backend/demo-fixtures.mjs` — deterministic `--demo` / `?demo=1` fixtures covering 4 pools, forecast, 10 channels, Swarm alerts, 9 anomalies, and 120-day heatmap.
- `sidecars/panel/scripts/audit-oss.mjs`, `scripts/no-outbound-preload.mjs`, `scripts/run-tests.mjs` — 8-gate compliance/security/zero-outbound CI verification.
- `examples/local-overlay/`, `docs/api.md`, `docs/local-overlay.md`, `ARCHITECTURE.md`, `SECURITY.md`, `NOTICE`, `skills/agy-pulse/SKILL.md`.

---

## 5. Cherry-Pick Maintenance Workflow

When upstream publishes new read-only telemetry improvements (for example, new model IDs in `pricing-catalog.json` or protobuf decoder updates in `cli-sqlite-reader.mjs`):

```bash
git fetch upstream
git log --oneline upstream/v1.5.5..upstream/main -- \
  pricing-catalog.json \
  sidecars/panel/trajectory-metrics.mjs \
  sidecars/panel/backend/cli-sqlite-reader.mjs \
  sidecars/panel/backend/ls-rpc.mjs \
  sidecars/panel/backend/quota-reservation.mjs \
  sidecars/panel/backend/account-quota-history.mjs
```

Cherry-pick only read-only telemetry commits, preserve GPL-3.0 modification headers, then run:

```bash
cd sidecars/panel && npm run build && npm test && npm run audit:oss
```

---

## 6. Future Roadmap (Planned, Not Yet Implemented in v0.2.0)

- **v0.3.0**: Runaway Worker Detection v2 (relative p90 step spikes, `$/min` burn rate, repeated same-tool loop detection); opt-in read-only `hooks.json` threshold alert (`<=400ms` cache-only, dropping `lastUserInput`/`transcriptPath`); opt-in lightweight `pulse_budget` MCP tool (~100 tokens) + MCP App inline card spike.
- **v0.4.0**: Pluggable read-only multi-provider quota adapters (Claude Code + Codex standard local paths, opt-in default OFF); `/pulse/v1/digest?week=` weekly report; pricing catalog provenance URLs.

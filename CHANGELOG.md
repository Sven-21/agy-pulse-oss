# Changelog

All notable changes to **AGY Pulse** are documented in this file.

## [0.2.0] - 2026-12-01

Initial open-source release of **AGY Pulse**, derived from [`yuhuan-dev/antigravity-usage-monitor`](https://github.com/yuhuan-dev/antigravity-usage-monitor) `v1.5.5` (`710b09275f26a0028addcdf9b04194035e01eea2`) under **GPL-3.0**.

### Security & Read-Only Hardening
- Permanently removed CloudCode proxy (`cloudcode-proxy.mjs`, `SetCloudCodeURL`), OAuth/credential vault & account switcher, CDP host window injection (`window-bridge.mjs`, `desktop-launcher-config.mjs`, `overlay.css`), host UI translation packs (`host-i18n/`), remote self-updater (`plugin-updater.mjs`), remote price-catalog fetching, cross-client session migration, and automatic mutation of `~/.gemini/antigravity-cli/settings.json`.
- Enforced same-origin `POST` guard (`403`) on standalone `/api/*` endpoints and strictly isolated external local feeds from `/pulse/v1/*`.
- Added 8-gate automated compliance, leak, security redline, GPL-3.0 §5, and zero-outbound-network verification (`npm run audit:oss`).

### Added
- **Unified Quota Thresholds (`shared/quota-thresholds.mjs`)**: Single Remaining-% redline classification shared across UI, API, and CLI.
- **Budget Forecast One-Liner (`backend/quota-forecast.mjs`)**: Single-computation burn-rate & bilingual depletion ETA (`safe_until_reset`, `depletes_before_reset`, `insufficient_data`).
- **Read-Only Loopback API (`backend/pulse-api.mjs`)**: `GET`-only `/pulse/v1/{health,quota,sessions,workers}` with `405 Allow: GET`, zero CORS headers, frozen allowlists, and optional local `apiAliases`.
- **Declarative JSON Local Overlay (`backend/local-overlay.mjs`)**: Pure-JSON `~/.config/agy-pulse/local/{profile,feeds,providers}.json` with 3-layer config precedence, zero local JS execution, `examples/local-overlay/`, and `npm run test:overlay`.
- **Deterministic Demo Mode (`backend/demo-fixtures.mjs`)**: `standalone.mjs --demo --port 8787` and `?demo=1` with zero local data required.
- **Read-Only CLI Snippet Generator (`cli-statusline.mjs --print`)**: Prints copy-pasteable JSON for `~/.gemini/antigravity-cli/settings.json` without writing disk files.
- **Symlink-Safe Entrypoints & `VERSION` SSOT**: `shared/entrypoint-utils.mjs` (`realpathSync`) across all entrypoints; root `VERSION` validated during `npm run build`.

### UI / UX Improvements
- Overhauled Overview cards: Hero `BudgetWidget` (26px tabular mono remaining %, 1-sentence forecast, compact pool bars, expandable `QuotaPoolsWidget` drawer), quiet-when-idle `LiveWorkersWidget` (with `step_spike` `>=25` and `stalled` `>=180s` pills), optional `LocalFeedWidget`, and a single collapsible Data Sources status strip (`As of HH:MM`).
- Unified high-contrast WCAG AA Light & Dark theme, 5-stop typography scale (`11.5px / 12px / 13px / 18px / 26px`), 7-step `--ui-panel-zoom` (`− / 100% / +`), Comfortable/Compact density toggle, `@container` narrow-sidebar breakpoints, and `svg.getScreenCTM().inverse()` chart pointer math.
- Flattened 3-level nested Settings into 2-level 4 tabs (`General` / `Layout` / `Data` / `Advanced`) and trimmed `settings.*` i18n keys to `<200` with 100% EN/ZH parity.

### Preserved Upstream Telemetry (`v1.5.5`)
- 100% preserved Language Server RPC, SQLite wire-protobuf & transcript 3-tier offline fallback, 10-channel context analyzer + subagent switcher, all 4 quota pools + Ultra `5x`/`20x` badges + lease reservation estimator + `?` burn-rate popover, Steps Detail + LOESS + TTFT breakdown + 9 anomaly filters + token combo DSL, `>90d` heatmap, App/IDE/CLI breakdown, `.xlsx`/CSV/Markdown export, and zero external npm dependencies.

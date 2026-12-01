# AGY Pulse v0.2.0 — Cloud Execution Blueprint (`CLOUD_HANDOFF_PLAN.md`)

> **Baseline**: `tag: upstream/v1.5.5` (`yuhuan-dev/antigravity-usage-monitor` `v1.5.5` @ `710b09275f26a0028addcdf9b04194035e01eea2`, `GPL-3.0`)
> **Target Release**: `v0.2.0` (SemVer, single source of truth in root `VERSION`)
> **Target Identity**: `AGY Pulse — Unofficial, Read-Only Monitor for Google Antigravity`
> **Cloud Compatibility**: 0 npm dependencies (`Node >= 22.5` + Git). Build, unit/integration tests, `--demo` browser preview, release packaging, and OSS audit all run 100% standalone in cloud environments without Antigravity installed.

---

## Architecture Overview

AGY Pulse transforms `antigravity-usage-monitor v1.5.5` into a **clean, read-only, zero-injection, open-source core** with an optional **external declarative JSON personalization layer** outside the repository:

```text
Read-Only Local Sources (Zero Outbound Network)
  LS RPC / CLI SQLite / annotations.pbtxt / transcript.jsonl / account-quota-history
        │
        ▼
  telemetry-builder.mjs  <────  local-overlay.mjs (~/.config/agy-pulse/local/*.json, optional)
  (Single Source of Truth:       • profile.json   (personal defaults, zoom, thresholds, apiAliases)
   metrics, context, quotas,     • feeds.json     (local-only read-only feed strip; NEVER on /pulse/v1)
   burn-rate, ETA, forecast)     • providers.json (v0.4 schema placeholder)
        │
        ├──► Sidecar AUX_PANE & Standalone Web UI (4 crisp Overview cards + full Consumption/Steps/Settings)
        ├──► GET /pulse/v1/{health,quota,sessions,workers} (127.0.0.1 only, no CORS, strict allowlist)
        ├──► cli-statusline.mjs --print (read-only JSON snippet generator, never mutates settings.json)
        └──► --demo / ?demo=1 (deterministic fixtures for screenshots, CI visual checks & contributor DX)
```

---

## Core Design Principles (Locked Decisions)

1. **Preserve 100% of Upstream Read-Only Telemetry (Zero Core Omissions)**:
   - **MUST KEEP**:
     - All 9 selectable overview metrics & ordering;
     - 10-channel context window breakdown + subagent switcher;
     - All 4 quota pools (5h & weekly windows), Ultra `5x/20x` multiplier badges, quota reservation stripe, effective full-pool rate popover (`?`), custom weekly budget modes, and cached fallback when upstream RPC is offline;
     - `account-quota-history.mjs` (time-series data source for burn rate & depletion ETA — do NOT mistake for multi-account residue!);
     - `TOPBAR_SLOT_KEYS` and slot formatting/parsing logic (reused by `cli-statusline.mjs --print` — remove overlay UI only, keep the slot registry!);
     - Steps Detail view (step table + model summary + multi-model LOESS fit curves + TTFT phase breakdown + 9 anomaly filters + 2–14 configurable columns + custom token combo DSL);
     - Consumption view (all time windows, auto calendar heatmap for `>90d`, model/workspace/session rankings, App/IDE/CLI client breakdown, monthly stacked bars);
     - 3-tier offline data fallback (`LS RPC -> CLI SQLite + annotations.pbtxt -> transcript.jsonl`), side-question merging, SQLite trajectory ledger & rebuild, `ls-discovery.mjs`, `endpoint-registry.mjs`;
     - Native multi-sheet `.xlsx` & Markdown export, portable JSON settings backup/import, `standalone-server.mjs` loopback/non-loopback token auth, zero npm dependencies.
2. **Permanently Strip Unsafe / Intrusive Upstream Modules**:
   - Delete CloudCode reverse proxy: `sidecars/panel/backend/cloudcode-proxy.mjs` and all `SetCloudCodeURL` hooks;
   - Delete Windows credentials / OAuth / account switching: `account-credentials.ps1`, `account-oauth.mjs`, `account-login.mjs`, `account-http.mjs`, `account-switch.mjs`, `account-vault-crypto.mjs`, `windows-shortcut-provision.ps1`, `SettingsAccountTab.js`, `test/account-login.test.mjs`, `test/account-switch.test.mjs`;
   - Delete remote auto-updater & remote pricing sync: `plugin-updater.mjs`, remote fetch in `pricing-catalog.mjs`, `test/cloud-sync-and-update.test.mjs`;
   - Delete host UI injection localization & DB mutator: `host-i18n/`, `sidecars/panel/backend/host-i18n/`, `src/core/hostI18nClient.js`, `session-migrator.mjs`, `test/host-i18n.test.mjs`, `test/session-migration.test.mjs`;
   - Hard-disable writes to `~/.gemini/antigravity-cli/settings.json` (`cli-statusline-config.mjs` becomes a strict read-only status/no-op module);
   - Delete CDP host overlay injection (~6.2k lines): `sidecars/panel/backend/window-bridge.mjs`, `desktop-launcher-config.mjs`, `src/components/layout/WindowOverlayShell.js`, `src/components/layout/overlayHostAnchors.js`, `src/components/widgets/CapsuleBarWidget.js`, `src/components/settings/BridgeStatusNotice.js`, `src/styles/overlay.css`.
     - Note: Without CDP host route injection, session selection degrades cleanly to **"most recently active conversation + manual dropdown switcher"**.
     - Slim `bridge-daemon.mjs` down to a clean MCP-supervised daemon (kept via `mcp-entry.mjs` solely to host optional `standalonePort` HTTP server cleanly without CDP injection or DevTools scanning).

---

## Step-by-Step Execution Plan (`P0` -> `P4`)

### Phase 0 (`P0`): Entrypoint Hygiene, Single Thresholds & Version SSOT
1. **Symlink-Safe Entrypoints**:
   - In `mcp-entry.mjs`, `bridge-daemon.mjs`, `standalone.mjs`, `cli-statusline.mjs`, `scripts/build-bundle.mjs`, `scripts/pack-release-zip.mjs`: normalize BOTH `process.argv[1]` and `fileURLToPath(import.meta.url)` via `realpathSync()` (with fallback to `resolve()`) before checking direct execution. Without this, invoking a symlinked plugin directory exits `0` immediately and causes MCP `initialize: EOF`. Add a symlink invocation regression test.
2. **Single Source of Truth for Quota Thresholds (`sidecars/panel/shared/quota-thresholds.mjs`)**:
   - Unify on **Remaining %** everywhere with one threshold table:
     - `warnRemainingPct: 30`
     - `criticalRemainingPct: 15`
     - `resolveQuotaRedline(remainingPct, thresholds)` -> `'ok' | 'warn' | 'critical' | 'unknown'`
   - Wire `telemetry-builder.mjs`, `pulse-api.mjs`, `BudgetWidget.js`, `metricRegistry.js`, and `cli-statusline.mjs` to import this sole module.
3. **Single Version SSOT**:
   - Create root `VERSION` containing `0.2.0`.
   - Update `plugin.json` (`name: "agy-pulse"`, `displayName: "AGY Pulse"`, `version: "0.2.0"`, clean non-affiliated description), `sidecars/panel/sidecar.json`, `mcp_config.json` (`agy-pulse-host`), `sidecars/panel/package.json` (`name: "agy-pulse-panel"`, `version: "0.2.0"`), and `mcp-entry.mjs` fallback version.
   - Make `scripts/build-bundle.mjs` read root `VERSION` and verify/sync version consistency across manifests.

---

### Phase 1 (`P1`): Hardening Cleanup, `/pulse/v1/*` Read-Only API & External Local Overlay
1. **Remove Stripped Modules & Clean Dead Routes**:
   - Delete all modules listed in Principle #2 above (CloudCode proxy, OAuth/account switcher, updater, session-migrator, host-i18n, CDP overlay).
   - Keep explicit 403/404 regression assertions in backend tests ensuring stripped endpoints cannot be invoked.
   - Remove dead frontend calls in `telemetryStore.js` (`/api/cloud-sync`, `/api/plugin-update`, `/api/session-migration/*`, account/host-i18n calls) and remove dead settings keys (`pluginUpdateMode`, `experimentalModernUi`, `windowMountMode`/`enableWindowOverlay` overlay options).
2. **Declarative External Local Overlay (`sidecars/panel/backend/local-overlay.mjs`)**:
   - Single module responsible for reading optional external JSON configs from `~/.config/agy-pulse/local/` (never depend on shell env vars for Dock-launched sidecars; allow `AGY_PULSE_LOCAL_DIR` override ONLY for tests/dev, and `AGY_PULSE_DISABLE_LOCAL_OVERLAY=1` for `dev:clean`, `npm test`, and `--demo`).
   - Support 3 strictly validated pure-JSON files (**zero local JS execution**):
     - `profile.json`: allowlisted keys `{ overviewModules, overviewMetrics, panelZoom, density, quotaThresholds, standalonePort, apiAliases }`. Unknown keys must surface a visible non-fatal diagnostic warning rather than silently failing.
     - `feeds.json`: array of read-only local feed definitions:
       ```json
       [
         {
           "id": "focus",
           "title": "Local Focus",
           "sourceType": "file",
           "path": "/path/to/local-status.json",
           "linkUrl": "http://127.0.0.1:8080",
           "linkLabel": "Open",
           "map": {
             "itemsPath": "lanes",
             "titleKey": "title",
             "badgeCountPath": "pendingCount",
             "datePath": "date"
           }
         }
       ]
       ```
       - Backend fetch constraints: `sourceType: "http"` restricted strictly to `127.0.0.1` (`http:`/`https:`, no auth credentials, `redirect: 'error'`, `1000ms` timeout, max `64 KiB`); `sourceType: "file"` capped at `64 KiB` (regular file only); date freshness uses local system timezone (or explicit optional `timezone` field — never hardcoded UTC+8).
       - Serve evaluated feeds ONLY via internal `/api/local-feeds` for the UI; **NEVER** expose feeds on `/pulse/v1/*`.
     - `providers.json`: validate schema and reserve cleanly for v0.4 read-only multi-provider quota adapters.
   - **Three-Layer Config Precedence**:
     - `Core Defaults < local/profile.json < UI settings.json`
     - Ensure `main.mjs`, `standalone.mjs`, and `bridge-daemon.mjs` read the exact same `settings.json` and `local-overlay.mjs`.
     - UI saves write ONLY to `settings.json` (never mutate `profile.json`).
     - "Reset settings" restores to `local/profile.json` if present, otherwise Core defaults.
     - Add `settingsVersion: 2` migration: only auto-upgrade `overviewModules` if the saved list matches a known legacy default AND is not overridden by `local/profile.json`; otherwise preserve user layout and show a one-time dismissible notice.
3. **Read-Only Loopback API (`sidecars/panel/backend/pulse-api.mjs`)**:
   - Mount on both `main.mjs` (Sidecar) and `standalone-server.mjs`:
     - `GET /pulse/v1/health` -> schema `agy-pulse.health.v1` (MUST NOT echo local overlay paths)
     - `GET /pulse/v1/quota` -> schema `agy-pulse.quota.v1` (projected directly from `telemetry-builder.mjs` single computation: `pools`, `tightestPool`, `burnRatePctPerHour`, `etaHours`, `forecast`, `redline`, `stale`)
     - `GET /pulse/v1/sessions?since=` -> schema `agy-pulse.sessions.v1` (metadata, token counts, local-catalog USD estimate, anomaly codes ONLY — zero prompt/conversation text)
     - `GET /pulse/v1/workers` -> schema `agy-pulse.workers.v1` (active/recent subagent & native Swarm workers, step counts, estimated cost, duration, status, alert flags)
   - Generic alias routing: if `local/profile.json` defines `apiAliases` (array of path prefixes like `["/custom/v1"]`), map `<alias>/{health,quota,sessions,workers}` (plus optional legacy alias `swarm-watch` -> `workers`) to `/pulse/v1/*`.
   - Security contract: non-`GET` returns `405` (`Allow: GET`), zero CORS headers, loopback-only (`127.0.0.1` / `::1`), and **frozen field-allowlist contract tests** for every response object.

---

### Phase 2 (`P2`): Clarity & Information-Architecture Overhaul
1. **Crisp 4-Card Default Overview (Single Source of Truth)**:
   - Update `DEFAULT_OVERVIEW_MODULES` to `['budget', 'metrics', 'context', 'live']` (plus auto-mounted optional `'local_feed'` when `feeds.json` is configured; hidden completely otherwise).
   - **`BudgetWidget` (`src/features/budget/BudgetWidget.js`)** — merges quota guard & upstream `QuotaPoolsWidget`:
     - Hero block: tightest pool **remaining %** (`26px` tabular mono) + **single-sentence budget forecast** + reset countdown;
     - Compact pool rows: 1 row per pool, 5h & weekly bars unified on **Remaining %** + single `quota-thresholds.mjs` tone + Ultra multiplier badge;
     - Expandable details section: preserves full upstream cycle token/cost figures, reservation striped indicator + legend, and `?` effective full-pool rate popover;
     - Reads strictly from `telemetryStore` (zero independent widget polling).
   - **`MetricMatrixWidget` (`metrics`)**: restored to default Overview (`tps`, `ttft`, `step_cost`, `session_cost`; all 9 metrics still selectable/reorderable).
   - **`ContextWindowWidget` (`context`)**: preserves 10-channel bar, legend grid, and subagent switcher.
   - **`LiveWorkersWidget` (`src/features/workers/LiveWorkersWidget.js`, key `live`)**: merges `LiveActivityWidget` + Swarm/Subagent tracking; collapses to a single quiet status line when idle; expands when tasks/workers are running or recent, showing inline `step_spike` (`>=25` steps) / `stalled` (`>=180s` silent while running) / estimated cost pills.
   - **`LocalFeedWidget` (`src/features/feed/LocalFeedWidget.js`, key `local_feed`)**: renders only when `/api/local-feeds` returns configured feeds; clean single-line strip with freshness dot + optional loopback/external link.
2. **Visual Clarity, Contrast, Zoom & Density**:
   - Delete legacy `modernUi` toggle and duplicate CSS; ship ONE high-contrast modern theme:
     - Light mode: subtle neutral canvas (`#f5f7fa`) + crisp white cards (`#ffffff`) + clear 1px hairline border;
     - Dark mode: cards elevated 3.5–4.5% brighter than canvas with clean contrast separation.
   - Collapse font scale tokens from 9 stops to **5 readable stops**: `11.5px / 12px / 13px / 18px / 26px` multiplied by `--ui-panel-zoom` (eliminate `10.5px` and `11px`).
   - Add automated **WCAG contrast unit test** verifying light & dark host token pairs meet body `>= 4.5:1` and secondary `>= 3.0:1`.
   - **Never dim stale cards to `opacity: 0.62`**: keep numbers at full contrast; render a clear `As of HH:MM` status pill. Move all data-source diagnostics (`LS ✓ · CLI SQLite ✓ · Catalog YYYY-MM-DD`) into a single collapsible status strip at the top of the panel instead of per-card footer noise.
   - **7-Step Independent Panel Zoom (`panelZoom`)**: `0.85 / 0.925 / 1.00 / 1.075 / 1.15 / 1.225 / 1.30` via explicit topbar `− / 100% / +` controls (never `CSS zoom` or `transform: scale()`), paired with SVG `ResizeObserver` + `svg.getScreenCTM().inverse()` pointer math and measured virtual row height in `StepTableWidget`.
   - Add **Density toggle** (`comfortable` | `compact`) and `@container` narrow-sidebar breakpoints (`280px` and `360px`).
3. **Streamlined 2-Level Settings**:
   - Flatten 3-level nested Settings into **2-level 4 tabs**: `General` / `Layout` (Overview modules, metrics, step columns & token DSL) / `Data` (Weekly budget mode, cache rebuild, export/backup) / `Advanced` (collapsed by default: model display mode, standalone port, local overlay diagnostics, CLI `--print` hint, version & compliance info).
   - Remove dead DOM nodes (`cliCapsuleToggle`, `cliStatusDetailEl`) and trim `settings.*` i18n keys from >400 down to `<200`.

---

### Phase 3 (`P3`): 4 High-Leverage v0.2 Innovations
1. **Budget Forecast One-Liner (Backend -> UI & `/pulse/v1/quota`)**:
   - Compute `forecast` in `telemetry-builder.mjs` using `account-quota-history.mjs` burn rate and official reset timestamp:
     - `status: 'safe_until_reset'` -> `"Safe until reset at current pace"` / `"按当前速率重置前够用"`
     - `status: 'depletes_before_reset'` -> `"Depletes in ~1.6h (40m before reset)"` / `"约 1.6 小时后见底，比重置早 40 分钟"`
     - `status: 'insufficient_data'` -> `"Observing burn rate..."` / `"消耗速率观测中..."`
2. **Deterministic Demo Mode (`--demo` / `?demo=1`)**:
   - Create `sidecars/panel/backend/demo-fixtures.mjs` covering all 4 pools (including one warning pool with forecast), 10-channel context, active & alert Swarm workers, 9 anomaly step types, multi-model LOESS points, >90-day calendar heatmap, and sample Local Feed toggle.
   - Support `node sidecars/panel/standalone.mjs --demo --port 8787` and `?demo=1`. Always disable `~/.config/agy-pulse/local/` in demo mode.
3. **Read-Only CLI StatusLine Snippet Generator (`cli-statusline.mjs --print`)**:
   - Add `--print` flag outputting a ready-to-paste JSON snippet for `~/.gemini/antigravity-cli/settings.json` (supporting `--preset compact|balanced|full` and `--style pill|bar|compact`), without ever writing to the user's config file.
4. **Open-Source Local Overlay Examples**:
   - Add `examples/local-overlay/{profile,feeds,providers}.example.json` + `docs/local-overlay.md` demonstrating how any user can hook up their own local JSON dashboard/focus feed cleanly.

---

### Phase 4 (`P4`): Transparent Open-Source Docs, 8-Gate `audit:oss` & CI
1. **Package Scripts (`sidecars/panel/package.json`)**:
   - `build`: build `app.js` & `styles.css` + check `VERSION` sync
   - `dev`: run `standalone.mjs --port 8787` (with local overlay if present)
   - `dev:clean`: run `AGY_PULSE_DISABLE_LOCAL_OVERLAY=1 node standalone.mjs --port 8787`
   - `dev:demo`: run `node standalone.mjs --demo --port 8787`
   - `test`: run `node --test test/*.test.mjs` with isolated temp `HOME` & overlay disabled
   - `test:overlay`: run overlay contract tests against `examples/local-overlay/`
   - `audit:oss`: run `node scripts/audit-oss.mjs`
   - `pack:release`: run `node scripts/pack-release-zip.mjs` (outputs `dist/agy-pulse.zip` prefixed `agy-pulse/`)
2. **8-Gate Audit Script (`sidecars/panel/scripts/audit-oss.mjs`)**:
   1. Generic leak scan across tracked files, compiled bundles (`app.js`/`styles.css`), and `git log -p --all`: reject home absolute paths (`/Users/<x>`, `/home/<x>`, `C:\Users\`), non-noreply/non-upstream emails, hardcoded private IP:port pairs, high-entropy tokens;
   2. External optional private blocklist via `--blocklist <file>` (never committed to repo);
   3. Security redline scan: 0 hits for `SetCloudCodeURL`, `cloudcode-proxy`, `app.asar`, `remote-debugging-port`, or writes to `antigravity-cli/settings.json`;
   4. Read-only `/pulse/v1/*` contract check (405 on non-GET, 0 CORS headers, loopback-only, allowlisted fields);
   5. GPL-3.0 §5 audit (`LICENSE` byte-identical to `upstream/v1.5.5`, `NOTICE` contains upstream SHA/date, modified files carry modification header);
   6. Bilingual README structural parity via `<!-- section:id -->` markers & code-block comparison;
   7. Reproducible bundle check (`npm run build && git diff --exit-code sidecars/panel/app.js sidecars/panel/styles.css`);
   8. Clean empty-`HOME` test execution with `net.connect` monkey-patch allowing only `127.0.0.1` (zero outbound network proof).
3. **Complete Open-Source Documentation**:
   - `README.md` (English primary) & `README.zh-CN.md` (structural parity):
     - Crisp 1-sentence positioning + Demo screenshots + **Side-by-Side Comparison Table vs Upstream v1.5.5** (honest, respectful tone — never disparaging upstream) + 3-line install + full GPL-3.0 credit to `yuhuan-dev/antigravity-usage-monitor`;
   - `UPSTREAM_DIFF.md`: exact inventory of Adopted / Removed / Refactored / Added + cherry-pick maintenance workflow;
   - `ARCHITECTURE.md`: single-computation multi-surface diagram + Cloud Core vs External Local Overlay model;
   - `SECURITY.md`: local read paths, never-exposed boundaries, vulnerability reporting;
   - `docs/api.md` & `docs/local-overlay.md`;
   - `NOTICE` (GPL-3.0 §5(a) complete notice + non-affiliation trademark disclaimer), `CHANGELOG.md`, `skills/agy-pulse/SKILL.md` (genericized, zero personal terms), rewritten `.github/ISSUE_TEMPLATE/config.yml`, and `.github/workflows/ci.yml` (Node 22 + `audit:oss` + `gitleaks`).
4. **Refresh Demo Screenshots**:
   - Replace upstream `assets/*.png` (which show removed features) with fresh zero-leak screenshots rendered from `--demo` mode (or remove outdated upstream screenshots cleanly if headless browser capture is unavailable in the cloud container and note in PR/walkthrough).

---

## Future Roadmap (Document in `README.md` / `UPSTREAM_DIFF.md`, Do NOT Implement in v0.2.0)
- **v0.3.0**: Runaway Worker Detection v2 (relative p90 steps, `$/min` burn, repeated same-tool loop); opt-in read-only `hooks.json` threshold alert (`<=400ms` cache-only, dropping `lastUserInput`/`transcriptPath`); opt-in `pulse_budget` lightweight MCP tool (~100 tokens) + MCP App inline card spike.
- **v0.4.0**: Pluggable read-only multi-provider quota adapters (Claude Code + Codex standard local paths, opt-in default OFF); `/pulse/v1/digest?week=` weekly report; pricing catalog provenance URLs.

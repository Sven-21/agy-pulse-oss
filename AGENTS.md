# AGY Pulse — Agent Development Guide

## Overview
- **Project**: `AGY Pulse` — Unofficial, read-only, local-only usage, speed, context & quota monitor for Google Antigravity.
- **License**: `GPL-3.0` (derived from `yuhuan-dev/antigravity-usage-monitor` `v1.5.5` @ `710b09275f26a0028addcdf9b04194035e01eea2`, anchored at tag `upstream/v1.5.5`).
- **Runtime Dependencies**: **Zero external npm dependencies**. Pure Node.js ESM (`Node >= 22.5` for built-in `node:sqlite` and `node:test`).
- **Execution Blueprint**: Read [`CLOUD_HANDOFF_PLAN.md`](./CLOUD_HANDOFF_PLAN.md) before making changes. Execute phases strictly in order (`P0 -> P1 -> P2 -> P3 -> P4`) with clean topical commits.

## Build, Test & Audit Commands
```bash
cd sidecars/panel
npm run build         # Rebuilds app.js and styles.css from src/
npm test              # Runs full node:test suite (isolated temp HOME, local overlay disabled)
npm run test:overlay  # Runs declarative local-overlay contract tests using examples/local-overlay/
npm run audit:oss     # Runs 8-gate OSS compliance, security, GPL-3.0 & zero-outbound checks
npm run pack:release  # Builds runtime-only dist/agy-pulse.zip
```

## Non-Negotiable Security & Open-Source Guardrails
1. **Zero CloudCode Traffic Interception**: Permanently remove and NEVER reintroduce `cloudcode-proxy.mjs` or `SetCloudCodeURL`.
2. **Zero Credential/OAuth/Account Switching**: Permanently remove Windows OAuth, credential vaults, and account switchers.
3. **Zero Host Injection / CDP Overlay**: Permanently remove `window-bridge.mjs`, `WindowOverlayShell.js`, `CapsuleBarWidget.js`, `overlay.css`, `desktop-launcher-config.mjs`, `host-i18n/`, and any `--remote-debugging-port` or `app.asar` mutation. Only official extension points (Antigravity Sidecar `AUX_PANE` + Standalone Web + Read-Only HTTP API + CLI `--print`).
4. **Zero CLI Config Mutation**: NEVER write `~/.gemini/antigravity-cli/settings.json`. Only expose read-only `cli-statusline.mjs --print`.
5. **Zero Outbound Network Calls**: Permanently remove `plugin-updater.mjs` and remote price-catalog fetching. Pin to bundled `pricing-catalog.json`.
6. **Strict Read-Only Loopback API (`/pulse/v1/*`)**: `GET`-only, `127.0.0.1` only, zero CORS headers, strict field allowlist, zero prompt/conversation text exposure, and NEVER expose external local feeds or overlay paths on `/pulse/v1/*`.
7. **Zero Local JS Execution in Overlay**: `~/.config/agy-pulse/local/` supports declarative JSON only (`profile.json`, `feeds.json`, `providers.json`).
8. **GPL-3.0 Compliance**: Preserve `LICENSE` verbatim, preserve upstream `yuhuan-dev` copyright, maintain `NOTICE`, `UPSTREAM_DIFF.md`, and modification notice headers on all modified files relative to `upstream/v1.5.5`.
9. **Zero Personal / Machine-Specific Strings**: Never commit absolute home paths, personal emails, private hostnames/ports, or personal workspace names. Use GitHub noreply author identity.

---
name: agy-pulse
description: Launch, inspect, or diagnose AGY Pulse — the unofficial, strictly read-only, local-only usage, speed, context & quota monitor for Google Antigravity.
---

# AGY Pulse Skill

Use this skill when the user wants to inspect their local Google Antigravity quota, burn-rate forecast, context window breakdown, active Swarm workers, or standalone monitor dashboard.

## Guardrails
- AGY Pulse is **strictly read-only and local-only**.
- NEVER modify `~/.gemini/antigravity-cli/settings.json` directly; use `cli-statusline.mjs --print` to print a copy-pasteable JSON snippet.
- NEVER introduce CloudCode proxies, OAuth credential vaults, CDP debug-port flags, or outbound network calls.

## Common Workflows

### 1. Start Standalone Web UI (Live or Deterministic Demo)
```bash
# Live local monitor (loopback 127.0.0.1:8787)
node sidecars/panel/standalone.mjs --port 8787

# Clean mode (ignore ~/.config/agy-pulse/local/)
AGY_PULSE_DISABLE_LOCAL_OVERLAY=1 node sidecars/panel/standalone.mjs --port 8787

# Deterministic Demo Mode (zero local data required)
node sidecars/panel/standalone.mjs --demo --port 8787
```

### 2. Query Read-Only Loopback API (`/pulse/v1/*`)
```bash
curl -s http://127.0.0.1:8787/pulse/v1/health | jq .
curl -s http://127.0.0.1:8787/pulse/v1/quota | jq .
curl -s http://127.0.0.1:8787/pulse/v1/sessions | jq .
curl -s http://127.0.0.1:8787/pulse/v1/workers | jq .
```

### 3. Generate Read-Only CLI StatusLine Config Snippet
```bash
node sidecars/panel/cli-statusline.mjs --print --preset balanced --style bar
```
Paste the printed `"statusLine"` block manually into `~/.gemini/antigravity-cli/settings.json`.

### 4. Build, Test & Run 8-Gate OSS Audit
```bash
cd sidecars/panel
npm run build
npm test
npm run test:overlay
npm run audit:oss
npm run pack:release
```

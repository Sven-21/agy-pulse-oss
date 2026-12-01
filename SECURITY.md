# Security Policy & Read-Only Guarantees

AGY Pulse is designed from the ground up as a **strictly read-only, local-only observability tool** for Google Antigravity.

## Security Boundaries & Non-Negotiables

| Boundary | Guarantee | Verification |
| --- | --- | --- |
| **CloudCode Traffic** | Zero interception or proxy (`cloudcode-proxy.mjs` and `SetCloudCodeURL` are permanently removed). | `audit:oss` Gate 3 |
| **Credentials & OAuth** | Zero OAuth token handling, zero OS keychain/vault access, zero account switching. | Removed modules + `audit:oss` Gate 3 |
| **Host Application Integrity** | Zero CDP `--remote-debugging-port` flags, zero `app.asar` patching, zero desktop shortcut mutation, zero host DOM injection. | `audit:oss` Gate 3 |
| **CLI Configuration** | Never writes `~/.gemini/antigravity-cli/settings.json`. Only prints copy-pasteable JSON via `cli-statusline.mjs --print`. | Unit test + `audit:oss` Gate 3 |
| **Outbound Network** | Zero outbound internet requests at runtime (no auto-updater, no telemetry beacon, no remote price-catalog fetch). | `audit:oss` Gate 8 (`no-outbound-preload.mjs`) |
| **Loopback API (`/pulse/v1/*`)** | `GET`-only (`405 Allow: GET` on mutations), `127.0.0.1` loopback-only (`403` otherwise), zero CORS headers, frozen field allowlists, zero prompt text or local file paths. | `audit:oss` Gate 4 + `phase1-hardening-and-api.test.mjs` |
| **Local Overlay (`~/.config/agy-pulse/local/`)** | Pure JSON only (`profile.json`, `feeds.json`, `providers.json`); `.js`/`.mjs` files are ignored and never executed; HTTP feeds restricted to `127.0.0.1`, `GET`, `<=1000ms`, `<=64 KiB`, `redirect: 'error'`; file feeds must be regular files `<=64 KiB`. | `overlay-contract.test.mjs` + `phase1-hardening-and-api.test.mjs` |
| **Standalone Web Exposure** | Defaults to `127.0.0.1` loopback. Non-loopback binds (`--host 0.0.0.0`) fail closed unless `--token <secret>` is set. All `POST /api/*` routes enforce same-origin checks (`403` on cross-origin). | `standalone-and-discovery.test.mjs` |

---

## Local Files Read by AGY Pulse

AGY Pulse reads only local telemetry and its own plugin data directory:

- **Antigravity Language Server** (loopback `127.0.0.1` RPC, read-only status & trajectory endpoints)
- **Antigravity local conversation stores** (`~/.gemini/antigravity/` and `~/.gemini/antigravity-cli/`, opened strictly read-only)
- **AGY Pulse own data directory** (`sidecar_data` / `USAGE_MONITOR_DATA_DIR`, for its own settings, trajectory cache, and quota history)
- **Optional declarative overlay** (`~/.config/agy-pulse/local/{profile,feeds,providers}.json`, disabled by `AGY_PULSE_DISABLE_LOCAL_OVERLAY=1` or `--demo`)

AGY Pulse **never** reads SSH keys, browser cookies, Google OAuth credentials, or arbitrary files outside the paths above.

---

## Data Never Exposed on `/pulse/v1/*`

- User prompts, chat messages, tool outputs, or conversation titles/transcripts
- OAuth tokens, CSRF tokens, or account credentials
- External local feed items (`feeds.json`) or local filesystem paths
- Arbitrary unallowlisted fields from internal telemetry objects

---

## Reporting a Vulnerability

If you discover a security issue (such as a CORS leak, non-loopback bypass, unintended write, or sensitive data exposure on `/pulse/v1/*`), please open a private security advisory via GitHub Security Advisories on this repository rather than posting exploit details in a public issue.

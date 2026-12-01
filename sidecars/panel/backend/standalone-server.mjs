// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview 无 `sidecar_sdk` 依赖的独立 Web 监控 HTTP 服务端 (`standalone-server.mjs`)。
 *
 * 面向无头 Linux CLI (`agy` / `agy remote-control serve`)、SSH 端口转发 (`ssh -L`) 与受保护远程访问场景：
 * 1. 默认严格绑定 `127.0.0.1`（本机浏览器或 `ssh -L` 零配置直连）；
 * 2. 若显式绑定非回环地址（如 `0.0.0.0`、`::` 或局域网 IP），强制要求配置 `--token <secret>` 或
 *    `USAGE_MONITOR_STANDALONE_TOKEN`；
 * 3. 完整托管四分页 Web 面板（`/`、`/app.js`、`/styles.css`、`/preload.js`）、内部 `/api/*`
 *    以及严格只读回环 `/pulse/v1/*`（含 `local/profile.json` 声明的 `apiAliases`）。
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import {
  dispatchBridgeApiRequest,
  isLocalHostRequest,
  readLocalAsync,
} from './api-actions.mjs';
import { lsRuntimeEndpoint, setLsRuntimeEndpoint } from './config.mjs';
import { getDemoFeeds as defaultGetDemoFeeds, getDemoTelemetry as defaultGetDemoTelemetry } from './demo-fixtures.mjs';
import { flushAllEndpointCachesNow } from './endpoint-registry.mjs';
import { loadLocalOverlayState } from './local-overlay.mjs';
import { ensureLsEndpointDiscovered } from './ls-discovery.mjs';
import { readInstalledPluginVersion } from './pricing-catalog.mjs';
import { handlePulseApiRequest, resolvePulseApiRoute } from './pulse-api.mjs';

const MAX_JSON_BODY_BYTES = 1024 * 1024;
const AUTH_COOKIE_NAME = 'agy_pulse_token';
const LEGACY_AUTH_COOKIE_NAME = 'ag_um_token';
const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'X-Content-Type-Options': 'nosniff',
};

export function isLoopbackBindHost(host) {
  const clean = String(host || '127.0.0.1')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!clean) return true;
  if (clean === 'localhost' || clean === '::1' || clean === '0:0:0:0:0:0:0:1') {
    return true;
  }
  return /^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(
    clean
  );
}

function isLoopbackRemoteAddress(remoteAddress) {
  const addr = String(remoteAddress || '').trim().toLowerCase();
  if (!addr) return true;
  if (addr === '::1' || addr === '127.0.0.1') return true;
  if (addr.startsWith('::ffff:')) {
    return isLoopbackBindHost(addr.slice(7));
  }
  return isLoopbackBindHost(addr);
}

function sha256Buffer(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest();
}

function safeEqualSecret(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string' || !expected) {
    return false;
  }
  return timingSafeEqual(sha256Buffer(candidate), sha256Buffer(expected));
}

function deriveCookieValue(secret) {
  return createHmac('sha256', 'ag-usage-monitor-standalone-cookie-v1')
    .update(secret, 'utf8')
    .digest('hex');
}

function parseCookies(cookieHeader) {
  const out = {};
  for (const part of String(cookieHeader || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function extractBearerToken(authHeader) {
  const raw = String(authHeader || '').trim();
  const m = raw.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : '';
}

function renderTokenLoginHtml(hasError = false) {
  const errHtml = hasError
    ? '<p class="err">Invalid access token. Please verify and try again.</p>'
    : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>AGY Pulse · Access Verification</title>
  <style>
    :root { color-scheme: dark light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #131720;
      color: #e6ebf2;
      padding: 16px;
    }
    .card {
      width: 100%;
      max-width: 360px;
      background: #1a202c;
      border: 1px solid #2b3445;
      border-radius: 6px;
      padding: 20px;
    }
    h1 { margin: 0 0 6px; font-size: 15px; font-weight: 600; }
    p { margin: 0 0 14px; font-size: 12px; color: #9aa6b8; line-height: 1.5; }
    p.err { color: #f06a6a; margin-bottom: 12px; }
    input {
      width: 100%;
      padding: 8px 10px;
      font-size: 13px;
      border-radius: 4px;
      border: 1px solid #364156;
      background: #11151d;
      color: #e6ebf2;
      margin-bottom: 12px;
      outline: none;
    }
    input:focus { border-color: #3b82f6; }
    button {
      width: 100%;
      padding: 8px 12px;
      font-size: 13px;
      font-weight: 500;
      border: none;
      border-radius: 4px;
      background: #2563eb;
      color: #ffffff;
      cursor: pointer;
    }
    button:hover { background: #1d4ed8; }
  </style>
</head>
<body>
  <form class="card" method="POST" action="/api/standalone-auth">
    <h1>AGY Pulse</h1>
    <p>This standalone monitor requires an access token to continue.</p>
    ${errHtml}
    <input type="password" name="token" placeholder="Enter --token secret" autocomplete="current-password" required autofocus>
    <button type="submit">Continue</button>
  </form>
</body>
</html>`;
}

export function parseStandaloneCliArgs(argv = [], env = process.env, { defaultPort = 8787 } = {}) {
  const out = {
    help: false,
    demo: false,
    standaloneFlag: false,
    host: String(env.USAGE_MONITOR_STANDALONE_HOST || '127.0.0.1').trim() || '127.0.0.1',
    port: null,
    portExplicit: false,
    token: String(env.USAGE_MONITOR_STANDALONE_TOKEN || '').trim(),
    lsAddr: String(env.ANTIGRAVITY_LS_ADDRESS || '').trim(),
    csrfToken: String(env.ANTIGRAVITY_CSRF_TOKEN || env.ANTIGRAVITY_SERVER_CSRF_TOKEN || '').trim(),
    dataDir: String(env.USAGE_MONITOR_DATA_DIR || '').trim(),
    appDataDir: String(env.USAGE_MONITOR_APP_DATA_DIR || env.ANTIGRAVITY_APP_DATA_DIR || '').trim(),
    geminiDir: String(env.ANTIGRAVITY_GEMINI_DIR || '').trim(),
  };

  if (env.USAGE_MONITOR_STANDALONE_PORT !== undefined && String(env.USAGE_MONITOR_STANDALONE_PORT).trim() !== '') {
    const envPort = Number(env.USAGE_MONITOR_STANDALONE_PORT);
    if (Number.isInteger(envPort) && envPort >= 0 && envPort <= 65535) {
      out.port = envPort;
      out.portExplicit = true;
    }
  }

  const args = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < args.length; i++) {
    const raw = String(args[i] || '');
    if (!raw) continue;
    if (raw === '--help' || raw === '-h') {
      out.help = true;
      continue;
    }
    if (raw === '--demo') {
      out.demo = true;
      continue;
    }
    if (raw === '--standalone') {
      out.standaloneFlag = true;
      continue;
    }

    const eqIdx = raw.indexOf('=');
    const flag = eqIdx > 0 ? raw.slice(0, eqIdx) : raw;
    const readVal = () => {
      if (eqIdx > 0) return raw.slice(eqIdx + 1);
      if (i + 1 < args.length) {
        i += 1;
        return String(args[i] || '');
      }
      return '';
    };

    if (flag === '--port' || flag === '-p') {
      const num = Number(readVal().trim());
      if (!Number.isInteger(num) || num < 0 || num > 65535) {
        throw new Error('Invalid --port value (expected 0..65535)');
      }
      out.port = num;
      out.portExplicit = true;
    } else if (flag === '--host' || flag === '-H') {
      const val = readVal().trim();
      if (!val) throw new Error('Missing value for --host');
      out.host = val;
    } else if (flag === '--token') {
      out.token = readVal().trim();
    } else if (flag === '--ls-addr') {
      out.lsAddr = readVal().trim();
    } else if (flag === '--csrf-token') {
      out.csrfToken = readVal().trim();
    } else if (flag === '--data-dir') {
      out.dataDir = readVal().trim();
    } else if (flag === '--app-data-dir') {
      out.appDataDir = readVal().trim();
    } else if (flag === '--gemini-dir') {
      out.geminiDir = readVal().trim();
    }
  }

  if (out.port === null) {
    out.port = defaultPort;
  }
  return out;
}

export function formatStandaloneHelpText() {
  return [
    'AGY Pulse - Standalone Web Monitor (Read-Only)',
    '',
    'Usage:',
    '  node sidecars/panel/standalone.mjs [options]',
    '',
    'Options:',
    '  --port, -p <port>       Listening port (default: 8787)',
    '  --host, -H <host>       Bind host (default: 127.0.0.1; non-loopback requires --token)',
    '  --token <secret>        Access token for non-loopback or protected access',
    '  --demo                  Start with deterministic demo fixtures (disables local overlay)',
    '  --ls-addr <host:port>   Explicit Antigravity Language Server / Hub address',
    '  --csrf-token <token>    Explicit Language Server CSRF token',
    '  --data-dir <path>       Custom cache & settings directory',
    '  --gemini-dir <path>     Custom .gemini base directory',
    '  --help, -h              Show this help message',
  ].join('\n');
}

function readRawBody(req, maxBytes = MAX_JSON_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function isSameOriginPostRequest(req) {
  const host = String(req.headers?.host || '').trim().toLowerCase();
  const origin = String(req.headers?.origin || '').trim();
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

export function createStandaloneWebServer(options = {}) {
  const host = String(options.host || '127.0.0.1').trim() || '127.0.0.1';
  const requestedPort = Number.isInteger(Number(options.port)) ? Number(options.port) : 8787;
  const token = String(options.token || '').trim();
  const demoMode = Boolean(options.demo || options.demoMode);
  const loopbackHost = isLoopbackBindHost(host);

  if (!loopbackHost && !token) {
    throw new Error(
      `Refusing to bind non-loopback host "${host}" without --token (or USAGE_MONITOR_STANDALONE_TOKEN)`
    );
  }

  if (options.lsAddr) {
    setLsRuntimeEndpoint(options.lsAddr, options.csrfToken || '', { isDynamic: false });
  }

  const expectedCookieVal = token ? deriveCookieValue(token) : '';
  const readAsset =
    typeof options.readAssetFn === 'function' ? options.readAssetFn : readLocalAsync;
  const handleApi =
    typeof options.handleApiRequest === 'function'
      ? options.handleApiRequest
      : (pathname, method, data, extra) => dispatchBridgeApiRequest(pathname, method, data, extra);
  const getDemoTelemetry =
    typeof options.getDemoTelemetry === 'function'
      ? options.getDemoTelemetry
      : defaultGetDemoTelemetry;
  const getDemoFeeds =
    typeof options.getDemoFeeds === 'function'
      ? options.getDemoFeeds
      : defaultGetDemoFeeds;
  const getPulseTelemetry =
    typeof options.getPulseTelemetry === 'function' ? options.getPulseTelemetry : null;
  const getApiAliases =
    typeof options.getApiAliases === 'function' ? options.getApiAliases : null;

  let server = null;
  let boundPort = 0;

  function sendResponse(res, status, contentType, body, extraHeaders = {}) {
    const safeHeaders = { ...NO_STORE_HEADERS };
    for (const [k, v] of Object.entries(extraHeaders || {})) {
      // Never leak CORS headers on standalone or /pulse/v1/* responses
      if (/^access-control-/i.test(k)) continue;
      safeHeaders[k] = v;
    }
    safeHeaders['Content-Type'] = contentType;
    res.writeHead(status, safeHeaders);
    res.end(body);
  }

  function checkRequestAuthorized(req, urlObj) {
    if (!token) {
      if (!isLoopbackRemoteAddress(req.socket?.remoteAddress)) {
        return { ok: false, status: 403, reason: 'Loopback access only' };
      }
      if (!isLocalHostRequest(req)) {
        return { ok: false, status: 403, reason: 'Forbidden host or origin' };
      }
      return { ok: true, viaQueryToken: false };
    }

    const bearer = extractBearerToken(req.headers?.authorization);
    if (bearer && safeEqualSecret(bearer, token)) {
      return { ok: true, viaQueryToken: false };
    }
    const headerToken = String(req.headers?.['x-usage-monitor-token'] || '').trim();
    if (headerToken && safeEqualSecret(headerToken, token)) {
      return { ok: true, viaQueryToken: false };
    }
    const cookies = parseCookies(req.headers?.cookie);
    const cookieVal = cookies[AUTH_COOKIE_NAME] || cookies[LEGACY_AUTH_COOKIE_NAME] || '';
    if (cookieVal && safeEqualSecret(cookieVal, expectedCookieVal)) {
      return { ok: true, viaQueryToken: false };
    }
    const queryTok = String(urlObj.searchParams.get('token') || '').trim();
    if (queryTok && safeEqualSecret(queryTok, token)) {
      return { ok: true, viaQueryToken: true };
    }

    return { ok: false, status: 401, reason: 'Unauthorized: valid access token required' };
  }

  async function handleHttpRequest(req, res) {
    try {
      const method = String(req.method || 'GET').toUpperCase();
      const rawUrl = String(req.url || '/');
      const urlObj = new URL(rawUrl, 'http://127.0.0.1');
      const pathname = urlObj.pathname || '/';
      const isRequestDemo = demoMode || urlObj.searchParams.get('demo') === '1';

      if (token && pathname === '/api/standalone-auth' && method === 'POST') {
        if (!isSameOriginPostRequest(req)) {
          sendResponse(res, 403, 'text/plain; charset=utf-8', 'Forbidden cross-origin request');
          return;
        }
        const formRaw = await readRawBody(req, 16 * 1024);
        const formParams = new URLSearchParams(formRaw);
        const submitted = String(formParams.get('token') || '').trim();
        if (!safeEqualSecret(submitted, token)) {
          sendResponse(res, 401, 'text/html; charset=utf-8', renderTokenLoginHtml(true));
          return;
        }
        res.writeHead(303, {
          Location: '/',
          'Set-Cookie': `${AUTH_COOKIE_NAME}=${expectedCookieVal}; HttpOnly; SameSite=Strict; Path=/`,
          ...NO_STORE_HEADERS,
        });
        res.end();
        return;
      }

      // Check strict read-only loopback /pulse/v1/* (and local profile apiAliases) BEFORE general API
      const overlay = isRequestDemo ? { active: false, profile: {} } : loadLocalOverlayState();
      const apiAliases = getApiAliases
        ? getApiAliases()
        : Array.isArray(overlay.profile?.apiAliases)
          ? overlay.profile.apiAliases
          : [];
      const pulseRoute = resolvePulseApiRoute(pathname, apiAliases);
      if (pulseRoute.matched) {
        if (!isLoopbackRemoteAddress(req.socket?.remoteAddress) || !isLocalHostRequest(req)) {
          sendResponse(
            res,
            403,
            'application/json; charset=utf-8',
            JSON.stringify({ error: 'Loopback access only' })
          );
          return;
        }
        const query = Object.fromEntries(urlObj.searchParams.entries());
        const pulseRes = await handlePulseApiRequest({
          pathname,
          method,
          query,
          remoteAddress: req.socket?.remoteAddress || '127.0.0.1',
          apiAliases,
          version: readInstalledPluginVersion(),
          overlayActive: overlay.active,
          demoMode: isRequestDemo,
          getTelemetry: async () => {
            if (isRequestDemo && getDemoTelemetry) {
              return getDemoTelemetry({ query });
            }
            if (getPulseTelemetry) {
              return getPulseTelemetry({ query });
            }
            const tRes = await handleApi('/api/telemetry', 'GET', { range: 'today' });
            return tRes?.body ? JSON.parse(tRes.body) : null;
          },
        });
        if (pulseRes) {
          sendResponse(
            res,
            pulseRes.status,
            pulseRes.contentType,
            pulseRes.body,
            pulseRes.headers
          );
          return;
        }
      }

      const auth = checkRequestAuthorized(req, urlObj);
      if (!auth.ok) {
        if (auth.status === 401 && (pathname === '/' || pathname === '/index.html') && method === 'GET') {
          sendResponse(res, 401, 'text/html; charset=utf-8', renderTokenLoginHtml(false));
          return;
        }
        sendResponse(
          res,
          auth.status,
          'application/json; charset=utf-8',
          JSON.stringify({ error: auth.reason })
        );
        return;
      }

      if (auth.viaQueryToken && (pathname === '/' || pathname === '/index.html') && method === 'GET') {
        urlObj.searchParams.delete('token');
        const cleanSearch = urlObj.searchParams.toString();
        const redirectTarget = cleanSearch ? `/?${cleanSearch}` : '/';
        res.writeHead(302, {
          Location: redirectTarget,
          'Set-Cookie': `${AUTH_COOKIE_NAME}=${expectedCookieVal}; HttpOnly; SameSite=Strict; Path=/`,
          ...NO_STORE_HEADERS,
        });
        res.end();
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        if (pathname === '/' || pathname === '/index.html') {
          const html = await readAsset('index.html');
          sendResponse(res, 200, 'text/html; charset=utf-8', method === 'HEAD' ? '' : html);
          return;
        }
        if (pathname === '/preload.js') {
          const demoFlagJs = demoMode ? 'window.__AGY_PULSE_DEMO__ = true;\n' : '';
          sendResponse(
            res,
            200,
            'application/javascript; charset=utf-8',
            method === 'HEAD' ? '' : `/* standalone web mode */\n${demoFlagJs}`
          );
          return;
        }
        if (pathname === '/app.js') {
          const js = await readAsset('app.js');
          sendResponse(res, 200, 'application/javascript; charset=utf-8', method === 'HEAD' ? '' : js);
          return;
        }
        if (pathname === '/styles.css') {
          const css = await readAsset('styles.css');
          sendResponse(res, 200, 'text/css; charset=utf-8', method === 'HEAD' ? '' : css);
          return;
        }
        if (pathname === '/favicon.ico') {
          res.writeHead(204, NO_STORE_HEADERS);
          res.end();
          return;
        }
      }

      if (pathname.startsWith('/api/')) {
        if (pathname === '/api/export-file' || pathname === '/api/reveal-file') {
          sendResponse(
            res,
            403,
            'application/json; charset=utf-8',
            JSON.stringify({
              ok: false,
              fallbackBrowser: true,
              error: 'Standalone web mode uses browser file download instead of server disk export',
            })
          );
          return;
        }

        if (isRequestDemo && method === 'GET' && pathname === '/api/telemetry' && getDemoTelemetry) {
          const query = Object.fromEntries(urlObj.searchParams.entries());
          const demoPayload = await getDemoTelemetry({ query });
          sendResponse(res, 200, 'application/json; charset=utf-8', JSON.stringify(demoPayload));
          return;
        }

        if (isRequestDemo && method === 'GET' && pathname === '/api/local-feeds' && getDemoFeeds) {
          const demoFeeds = await getDemoFeeds({ query: Object.fromEntries(urlObj.searchParams.entries()) });
          sendResponse(res, 200, 'application/json; charset=utf-8', JSON.stringify(demoFeeds));
          return;
        }

        let data = undefined;
        if (method === 'GET') {
          data = Object.fromEntries(urlObj.searchParams.entries());
          delete data.token;
        } else if (method === 'POST') {
          if (!isSameOriginPostRequest(req)) {
            sendResponse(
              res,
              403,
              'application/json; charset=utf-8',
              JSON.stringify({ error: 'Forbidden cross-origin POST request' })
            );
            return;
          }
          const rawBody = await readRawBody(req, MAX_JSON_BODY_BYTES);
          if (rawBody.trim()) {
            try {
              data = JSON.parse(rawBody);
            } catch {
              sendResponse(
                res,
                400,
                'application/json; charset=utf-8',
                JSON.stringify({ error: 'Invalid JSON request body' })
              );
              return;
            }
          } else {
            data = {};
          }
          if (
            pathname === '/api/settings' &&
            data &&
            typeof data === 'object' &&
            typeof data.__exportFileAction === 'string'
          ) {
            sendResponse(
              res,
              403,
              'application/json; charset=utf-8',
              JSON.stringify({
                ok: false,
                fallbackBrowser: true,
                error: 'Standalone web mode uses browser file download instead of server disk export',
              })
            );
            return;
          }
        } else {
          sendResponse(
            res,
            405,
            'application/json; charset=utf-8',
            JSON.stringify({ error: 'Method not allowed' })
          );
          return;
        }

        const out = await handleApi(pathname, method, data, {
          remoteAddress: req.socket?.remoteAddress || '127.0.0.1',
          demoMode: isRequestDemo,
        });
        sendResponse(
          res,
          out?.status || 200,
          out?.contentType || 'application/json; charset=utf-8',
          out?.body ?? '{}',
          out?.headers || {}
        );
        return;
      }

      sendResponse(
        res,
        404,
        'application/json; charset=utf-8',
        JSON.stringify({ error: 'Not found' })
      );
    } catch (err) {
      const status = Number(err?.statusCode) || 500;
      sendResponse(
        res,
        status,
        'application/json; charset=utf-8',
        JSON.stringify({ error: err?.message || 'Internal server error' })
      );
    }
  }

  async function start() {
    if (server && boundPort > 0) {
      return getStatus();
    }
    if (!demoMode && !options.skipStartupDiscovery && lsRuntimeEndpoint.addr !== 'test.invalid') {
      if (!lsRuntimeEndpoint.baseUrl) {
        ensureLsEndpointDiscovered({ force: false }).catch(() => {});
      }
    }

    const srv = http.createServer((req, res) => {
      void handleHttpRequest(req, res);
    });

    await new Promise((resolve, reject) => {
      const onError = (err) => {
        srv.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        srv.removeListener('error', onError);
        resolve();
      };
      srv.once('error', onError);
      srv.once('listening', onListening);
      srv.listen(requestedPort, host);
    });

    server = srv;
    const addrInfo = srv.address();
    boundPort = typeof addrInfo === 'object' && addrInfo ? Number(addrInfo.port || 0) : requestedPort;
    return getStatus();
  }

  async function stop() {
    flushAllEndpointCachesNow();
    const srv = server;
    server = null;
    boundPort = 0;
    if (!srv) return;
    await new Promise((resolve) => {
      srv.close(() => resolve());
    });
  }

  function getStatus() {
    const displayHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
    return {
      running: Boolean(server && boundPort > 0),
      host,
      port: boundPort,
      loopbackOnly: loopbackHost,
      tokenProtected: Boolean(token),
      demoMode,
      url: boundPort > 0 ? `http://${displayHost}:${boundPort}` : '',
    };
  }

  return {
    start,
    stop,
    getStatus,
  };
}

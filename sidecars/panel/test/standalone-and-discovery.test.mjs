import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { discoverAntigravityLsEndpoint } from '../backend/ls-discovery.mjs';
import { createStandaloneWebServer } from '../backend/standalone-server.mjs';
import { ensureCliStatusLineConfigured } from '../backend/cli-statusline-config.mjs';

const PANEL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function httpRequest(port, reqPath, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method, headers },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: raw }));
      }
    );
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

test('discoverAntigravityLsEndpoint probes Linux processes cleanly and extracts CSRF + port', async () => {
  const procFs = {
    readdirSync: () => [],
    readFileSync: () => '',
    readlinkSync: () => '',
  };
  const probedUrls = [];
  const res = await discoverAntigravityLsEndpoint({
    platform: 'linux',
    daemonDirs: [],
    procFs,
    execCmdFn: async (cmd) => {
      if (cmd === 'ps') {
        return '4242 1 /opt/antigravity/language_server_linux_x64 --csrf_token tok-abc-123 --extension_server_port 41234\n';
      }
      if (cmd === 'ss') {
        return 'LISTEN 0 128 127.0.0.1:45002 0.0.0.0:* users:(("language_server",pid=4242,fd=12))\n';
      }
      return '';
    },
    fetchFn: async (url, init) => {
      probedUrls.push(String(url));
      const hdrs = init?.headers || {};
      const csrfVal = hdrs['x-codeium-csrf-token'] || hdrs['X-Codeium-Csrf-Token'] || '';
      const ok = String(url).includes(':45002') && csrfVal === 'tok-abc-123';
      return { ok, status: ok ? 200 : 404, json: async () => ({ userStatus: {} }) };
    },
  });
  assert.equal(res?.addr, '127.0.0.1:45002');
  assert.equal(res?.csrfToken, 'tok-abc-123');
  assert.equal(probedUrls.length >= 1, true);
});

test('standalone-server enforces token auth when configured and Origin guard on POST', async () => {
  const secretToken = 'test-secret-token-12345';
  const srv = createStandaloneWebServer({
    host: '127.0.0.1',
    port: 0,
    token: secretToken,
    handleApiRequest: async (pathname, method) => ({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: true, pathname, method }),
    }),
    getPulseTelemetry: async () => ({
      account: { status: 'signedIn', tier: 'Pro' },
      quotas: { pools: [] },
      conversations: [],
      runningConversations: [],
      sources: { ls: 'ok', cliSqlite: 'ok', catalogDate: '2026-11-25' },
    }),
  });
  const started = await srv.start();
  try {
    // 1. /api/telemetry without token -> 401
    const unauthRes = await httpRequest(started.port, '/api/telemetry');
    assert.equal(unauthRes.status, 401);

    // 2. /api/telemetry with valid Bearer token -> 200
    const authRes = await httpRequest(started.port, '/api/telemetry', {
      headers: { Authorization: `Bearer ${secretToken}` },
    });
    assert.equal(authRes.status, 200);
    assert.equal(JSON.parse(authRes.body).ok, true);

    // 3. Cross-origin POST /api/settings rejected with 403
    const evilOriginRes = await httpRequest(started.port, '/api/settings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretToken}`,
        Origin: 'https://evil.example.com',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(evilOriginRes.status, 403);
  } finally {
    await srv.stop();
  }
});

test('mcp-entry.mjs responds to stdio initialize + tools/list with 0 tools and zero side effects', async () => {
  const mcpPath = path.join(PANEL_DIR, 'mcp-entry.mjs');
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pulse-mcp-'));
  try {
    const child = spawn(process.execPath, [mcpPath], {
      env: { ...process.env, HOME: tmpHome, AGY_PULSE_DISABLE_LOCAL_OVERLAY: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = [];
    let buf = '';
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('MCP response timeout')), 5000);
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          try {
            responses.push(JSON.parse(line));
            if (responses.length >= 2) {
              clearTimeout(timer);
              resolve();
            }
          } catch {
            // ignore non-JSON
          }
        }
      });
      child.on('error', (err) => { clearTimeout(timer); reject(err); });
    });

    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
    await done;
    child.kill();

    assert.equal(responses[0].id, 1);
    assert.equal(responses[0].result.serverInfo.name, 'agy-pulse-host');
    assert.equal(responses[1].id, 2);
    assert.deepEqual(responses[1].result.tools, []);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('CLI statusline --print is strictly read-only and never writes ~/.gemini/antigravity-cli/settings.json', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pulse-cli-ro-'));
  const cliSettingsPath = path.join(tmpHome, '.gemini', 'antigravity-cli', 'settings.json');
  try {
    const roRes = ensureCliStatusLineConfigured({ homeDir: tmpHome });
    assert.equal(roRes.updated, false);
    assert.equal(roRes.readOnly, true);
    assert.equal(fs.existsSync(cliSettingsPath), false, 'Must NEVER create antigravity-cli/settings.json');

    const cliPath = path.join(PANEL_DIR, 'cli-statusline.mjs');
    const out = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [cliPath, '--print', '--preset', 'compact', '--style', 'bar'], {
        env: { ...process.env, HOME: tmpHome, AGY_PULSE_DISABLE_LOCAL_OVERLAY: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
      child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
      child.on('close', (code) => {
        if (code !== 0) reject(new Error(`exit ${code}: ${stderr}`));
        else resolve(stdout);
      });
    });
    const snippet = JSON.parse(out);
    assert.equal(snippet.statusLine.type, 'command');
    assert.ok(snippet.statusLine.command.includes('--preset compact'));
    assert.ok(snippet.statusLine.command.includes('--style bar'));
    assert.equal(fs.existsSync(cliSettingsPath), false, '--print must NEVER write antigravity-cli/settings.json');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

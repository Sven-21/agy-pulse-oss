import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDirectExecution, resolveCanonicalPath } from '../shared/entrypoint-utils.mjs';
import {
  DEFAULT_QUOTA_THRESHOLDS,
  normalizeQuotaThresholds,
  resolveQuotaRedline,
  resolveQuotaToneClass,
  resolveTightestQuotaWindow,
} from '../shared/quota-thresholds.mjs';
import { readMcpServerVersion } from '../mcp-entry.mjs';
import { verifyVersionConsistency } from '../scripts/build-bundle.mjs';

const PANEL_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const REPO_ROOT = resolve(PANEL_DIR, '..', '..');

test('P0: root VERSION is SSOT across manifests, mcp-entry, and build-bundle verification', () => {
  const rootVersion = readFileSync(join(REPO_ROOT, 'VERSION'), 'utf8').trim();
  assert.equal(rootVersion, '0.2.0');

  const pluginJson = JSON.parse(readFileSync(join(REPO_ROOT, 'plugin.json'), 'utf8'));
  const pkgJson = JSON.parse(readFileSync(join(PANEL_DIR, 'package.json'), 'utf8'));
  const mcpConfig = JSON.parse(readFileSync(join(REPO_ROOT, 'mcp_config.json'), 'utf8'));

  assert.equal(pluginJson.name, 'agy-pulse');
  assert.equal(pluginJson.displayName, 'AGY Pulse');
  assert.equal(pluginJson.version, rootVersion);
  assert.equal(pkgJson.name, 'agy-pulse-panel');
  assert.equal(pkgJson.version, rootVersion);
  assert.ok(mcpConfig.mcpServers['agy-pulse-host']);
  assert.equal(readMcpServerVersion(), rootVersion);
  assert.equal(verifyVersionConsistency(REPO_ROOT), rootVersion);
});

test('P0: quota-thresholds.mjs provides unified Remaining-% redline classification', () => {
  assert.deepEqual(DEFAULT_QUOTA_THRESHOLDS, {
    warnRemainingPct: 30,
    criticalRemainingPct: 15,
  });

  assert.equal(resolveQuotaRedline(null), 'unknown');
  assert.equal(resolveQuotaRedline(undefined), 'unknown');
  assert.equal(resolveQuotaRedline(''), 'unknown');
  assert.equal(resolveQuotaRedline(100), 'ok');
  assert.equal(resolveQuotaRedline(31), 'ok');
  assert.equal(resolveQuotaRedline(30), 'warn');
  assert.equal(resolveQuotaRedline(16), 'warn');
  assert.equal(resolveQuotaRedline(15), 'critical');
  assert.equal(resolveQuotaRedline(0), 'critical');

  assert.equal(resolveQuotaToneClass(80), '');
  assert.equal(resolveQuotaToneClass(25), 'tone-warn');
  assert.equal(resolveQuotaToneClass(10), 'tone-danger');

  const custom = normalizeQuotaThresholds({ warnRemainingPct: 40, criticalRemainingPct: 20 });
  assert.deepEqual(custom, { warnRemainingPct: 40, criticalRemainingPct: 20 });
  assert.equal(resolveQuotaRedline(35, custom), 'warn');
  assert.equal(resolveQuotaRedline(18, custom), 'critical');

  const tightest = resolveTightestQuotaWindow({
    pools: [
      { poolKey: 'Gemini', poolLabel: 'Gemini', remainingPct: 68, weeklyRemainingPct: 42 },
      {
        poolKey: 'Claude & GPT',
        poolLabel: 'Claude & GPT',
        remainingPct: 14,
        weeklyRemainingPct: 28,
        resetTime: '2026-12-01T12:00:00Z',
      },
    ],
  });
  assert.deepEqual(tightest, {
    poolKey: 'Claude & GPT',
    poolLabel: 'Claude & GPT',
    window: '5h',
    remainingPct: 14,
    resetTime: '2026-12-01T12:00:00Z',
    redline: 'critical',
  });
});

test('P0: symlink-safe entrypoints handle symlinked plugin directories without MCP initialize EOF', async (t) => {
  const workDir = mkdtempSync(join(tmpdir(), 'agy-pulse-symlink-test-'));
  t.after(() => {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  const linkedRepo = join(workDir, 'linked-plugin');
  symlinkSync(REPO_ROOT, linkedRepo, 'dir');

  const linkedMcpEntry = join(linkedRepo, 'sidecars', 'panel', 'mcp-entry.mjs');
  const realMcpEntry = join(PANEL_DIR, 'mcp-entry.mjs');
  assert.equal(resolveCanonicalPath(linkedMcpEntry), resolveCanonicalPath(realMcpEntry));
  assert.equal(
    isDirectExecution(`file://${realMcpEntry}`, linkedMcpEntry),
    true,
    'isDirectExecution must match symlinked argv[1] to canonical import.meta.url'
  );

  // Spawn real mcp-entry.mjs via the symlinked path and verify MCP initialize handshake succeeds
  const response = await new Promise((resolveDone, rejectDone) => {
    const child = spawn(process.execPath, [linkedMcpEntry], {
      cwd: workDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        HOME: workDir,
        ANTIGRAVITY_LS_ADDRESS: 'test.invalid',
      },
    });
    let stdoutBuf = '';
    const timer = setTimeout(() => {
      child.kill();
      rejectDone(new Error(`Timed out waiting for MCP initialize response (stdout=${stdoutBuf})`));
    }, 5000);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk;
      const nl = stdoutBuf.indexOf('\n');
      if (nl >= 0) {
        const line = stdoutBuf.slice(0, nl).trim();
        clearTimeout(timer);
        try {
          const parsed = JSON.parse(line);
          child.stdin.end();
          child.kill();
          resolveDone(parsed);
        } catch (err) {
          child.kill();
          rejectDone(err);
        }
      }
    });

    child.on('exit', (code) => {
      if (!stdoutBuf.includes('\n')) {
        clearTimeout(timer);
        rejectDone(new Error(`mcp-entry exited early (code=${code}) before MCP initialize response (EOF regression)`));
      }
    });

    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      })}\n`
    );
  });

  assert.equal(response.jsonrpc, '2.0');
  assert.equal(response.id, 1);
  assert.equal(response.result.serverInfo.name, 'agy-pulse-host');
  assert.equal(response.result.serverInfo.version, '0.2.0');
});

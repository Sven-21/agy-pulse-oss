import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  PULSE_HEALTH_KEYS,
  PULSE_HEALTH_SOURCE_KEYS,
  PULSE_QUOTA_KEYS,
  PULSE_QUOTA_POOL_KEYS,
  PULSE_SESSION_ITEM_KEYS,
  PULSE_SESSIONS_KEYS,
  PULSE_WORKER_ITEM_KEYS,
  PULSE_WORKERS_KEYS,
  handlePulseApiRequest,
  resolvePulseApiRoute,
} from '../backend/pulse-api.mjs';
import {
  evaluateLocalFeeds,
  loadLocalOverlayState,
  validateFeedsJson,
  validateProfileJson,
} from '../backend/local-overlay.mjs';
import { createStandaloneWebServer } from '../backend/standalone-server.mjs';
import { normalizeFullSettings } from '../backend/settings-schema.mjs';
import { backendHarness } from './backend-harness.mjs';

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

test('P1 Security: all stripped unsafe routes return 404 from dispatchBridgeApiRequest', async () => {
  const h = backendHarness({});
  const strippedRoutes = [
    ['/api/context-window', 'POST'],
    ['/api/accounts', 'GET'],
    ['/api/accounts', 'POST'],
    ['/api/cloud-sync', 'POST'],
    ['/api/plugin-update', 'POST'],
    ['/api/bridge/relaunch', 'POST'],
    ['/api/host-i18n', 'GET'],
    ['/api/host-i18n', 'POST'],
    ['/api/session-migration/catalog', 'GET'],
    ['/api/session-migration/migrate', 'POST'],
  ];
  for (const [routePath, method] of strippedRoutes) {
    const res = await h.dispatchBridgeApiRequest(routePath, method, {});
    assert.equal(res.status, 404, `Stripped route ${method} ${routePath} must return 404`);
  }
});

test('P1 /pulse/v1/* strict read-only contract: allowlisted schemas, 405 Allow: GET, 0 CORS, loopback-only, zero text/feed/path leakage, generic apiAliases', async () => {
  const sampleTelemetry = {
    account: { status: 'signedIn', tier: 'Google AI Ultra (5x)', email: 'secret@example.com' },
    sources: { ls: 'ok', cliSqlite: 'ok', catalogDate: '2026-11-25' },
    quotas: {
      pools: [
        {
          poolKey: 'Gemini',
          poolLabel: 'Gemini Models',
          remainingPct: 42,
          weeklyRemainingPct: 78,
          resetTime: '2026-11-25T15:00:00Z',
          weeklyResetTime: '2026-11-30T00:00:00Z',
          forecast: { status: 'depletes_before_reset', burnRatePctPerHour: 18.5, hoursToDepletion: 2.3 },
          internalSecretField: 'must-not-leak',
        },
      ],
      forecast: {
        tightestPool: 'Gemini',
        tightestRemainingPct: 42,
        status: 'depletes_before_reset',
        burnRatePctPerHour: 18.5,
        hoursToDepletion: 2.3,
        messageEn: 'At current pace, Gemini 5h pool depletes in ~2.3h (before reset).',
        messageZh: '按当前消耗速率，Gemini 5h 配额预计约 2.3 小时耗尽（早于重置）。',
      },
    },
    conversations: [
      {
        cascadeId: '11111111-2222-4333-8444-555555555555',
        title: 'TOP SECRET PROMPT CONTENT MUST NOT APPEAR',
        prompt: 'TOP SECRET USER PROMPT',
        isRunning: true,
        source: 'desktop',
        stepCount: 12,
        totalTokens: 125000,
        costUsd: 0.42,
        latestTokPerSec: 74.2,
        avgTtftSec: 1.1,
        contextUsedPct: 48.5,
        lastModifiedMs: Date.parse('2026-11-25T12:00:00Z'),
        subagentCount: 2,
        runningSubagentCount: 1,
      },
    ],
    runningConversations: [
      {
        cascadeId: '11111111-2222-4333-8444-555555555555',
        title: 'TOP SECRET CONVERSATION TITLE',
        isMainRunning: true,
        isRunning: true,
        stepCount: 12,
        costUsd: 0.42,
        lastModifiedMs: Date.parse('2026-11-25T11:55:00Z'),
        subagents: [
          {
            cascadeId: 'sub-worker-1',
            agentId: 'sub-worker-1',
            agentKind: 'subagent',
            customRole: 'Researcher',
            isRunning: true,
            stepCount: 28,
            costUsd: 0.19,
            lastActivityMs: Date.parse('2026-11-25T11:54:00Z'),
            promptText: 'NEVER LEAK THIS',
          },
        ],
      },
    ],
    localOverlay: {
      enabled: true,
      dir: '/Users/private/secret-dir',
      feeds: [{ id: 'private-feed', summary: 'PRIVATE FEED MUST NOT APPEAR ON PULSE API' }],
    },
  };

  // 1. Non-loopback remote address -> 403
  const nonLoopback = await handlePulseApiRequest({
    pathname: '/pulse/v1/health',
    method: 'GET',
    remoteAddress: '192.168.1.50',
    getTelemetry: async () => sampleTelemetry,
  });
  assert.equal(nonLoopback.status, 403);

  // 2. Non-GET methods -> 405 with Allow: GET and zero CORS
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const res = await handlePulseApiRequest({
      pathname: '/pulse/v1/quota',
      method: m,
      remoteAddress: '127.0.0.1',
      getTelemetry: async () => sampleTelemetry,
    });
    assert.equal(res.status, 405);
    assert.equal(res.headers.Allow, 'GET');
    for (const hKey of Object.keys(res.headers)) {
      assert.equal(hKey.toLowerCase().startsWith('access-control-'), false, `Zero CORS headers allowed, saw ${hKey}`);
    }
  }

  // 3. Verify all 4 endpoints + generic apiAliases + swarm-watch -> workers over real loopback HTTP server
  const srv = createStandaloneWebServer({
    host: '127.0.0.1',
    port: 0,
    handleApiRequest: async () => ({ status: 404, body: '{}' }),
    getPulseTelemetry: async () => sampleTelemetry,
    getApiAliases: () => ['/custom/v1'],
  });
  const started = await srv.start();
  try {
    const checkNoCors = (headers) => {
      for (const k of Object.keys(headers)) {
        assert.equal(k.toLowerCase().startsWith('access-control-'), false, `Unexpected CORS header: ${k}`);
      }
    };

    // /pulse/v1/health
    const hRes = await httpRequest(started.port, '/pulse/v1/health');
    assert.equal(hRes.status, 200);
    checkNoCors(hRes.headers);
    const health = JSON.parse(hRes.body);
    assert.deepEqual(Object.keys(health).sort(), [...PULSE_HEALTH_KEYS].sort());
    assert.deepEqual(Object.keys(health.sources).sort(), [...PULSE_HEALTH_SOURCE_KEYS].sort());
    assert.equal(hRes.body.includes('secret-dir'), false);
    assert.equal(hRes.body.includes('PRIVATE FEED'), false);

    // /pulse/v1/quota
    const qRes = await httpRequest(started.port, '/pulse/v1/quota');
    assert.equal(qRes.status, 200);
    checkNoCors(qRes.headers);
    const quota = JSON.parse(qRes.body);
    assert.deepEqual(Object.keys(quota).sort(), [...PULSE_QUOTA_KEYS].sort());
    assert.deepEqual(Object.keys(quota.pools[0]).sort(), [...PULSE_QUOTA_POOL_KEYS].sort());
    assert.equal(qRes.body.includes('must-not-leak'), false);
    assert.equal(qRes.body.includes('secret@example.com'), false);

    // /pulse/v1/sessions (zero prompt/title leakage)
    const sRes = await httpRequest(started.port, '/pulse/v1/sessions');
    assert.equal(sRes.status, 200);
    checkNoCors(sRes.headers);
    const sessions = JSON.parse(sRes.body);
    assert.deepEqual(Object.keys(sessions).sort(), [...PULSE_SESSIONS_KEYS].sort());
    assert.deepEqual(Object.keys(sessions.sessions[0]).sort(), [...PULSE_SESSION_ITEM_KEYS].sort());
    assert.equal(sRes.body.includes('TOP SECRET'), false, 'Session prompt/title must NEVER leak on /pulse/v1/sessions');

    // /pulse/v1/workers + /pulse/v1/swarm-watch alias + generic apiAliases prefix
    const wRes = await httpRequest(started.port, '/pulse/v1/workers');
    assert.equal(wRes.status, 200);
    checkNoCors(wRes.headers);
    const workers = JSON.parse(wRes.body);
    assert.deepEqual(Object.keys(workers).sort(), [...PULSE_WORKERS_KEYS].sort());
    assert.deepEqual(Object.keys(workers.workers[0]).sort(), [...PULSE_WORKER_ITEM_KEYS].sort());
    assert.equal(wRes.body.includes('NEVER LEAK'), false);
    assert.equal(wRes.body.includes('TOP SECRET'), false);

    const swarmRes = await httpRequest(started.port, '/pulse/v1/swarm-watch');
    assert.equal(swarmRes.status, 200);
    assert.deepEqual(JSON.parse(swarmRes.body).workers, workers.workers);

    const customAliasRes = await httpRequest(started.port, '/custom/v1/workers');
    assert.equal(customAliasRes.status, 200);
    assert.deepEqual(JSON.parse(customAliasRes.body).workers, workers.workers);

    // Alias route still enforces 405 on POST
    const aliasPost = await httpRequest(started.port, '/custom/v1/workers', { method: 'POST', body: '{}' });
    assert.equal(aliasPost.status, 405);
    assert.equal(aliasPost.headers.allow, 'GET');
  } finally {
    await srv.stop();
  }

  // resolvePulseApiRoute rejects unknown resource suffixes
  assert.equal(
    resolvePulseApiRoute('/custom/v1/settings', ['/custom/v1']).matched,
    false
  );
});

test('P1 Local Overlay: 3-layer config precedence, v2 migration preserving custom layouts, reset restoring profile.json, and strict feed guardrails', async () => {
  // 1. Profile allowlist validation warns on unknown keys & ignores them
  const validatedProfile = validateProfileJson({
    panelZoom: 1.15,
    density: 'compact',
    standalonePort: 8787,
    apiAliases: ['/my/v1'],
    evilScript: 'alert(1)',
  });
  assert.equal(validatedProfile.profile.panelZoom, 1.15);
  assert.equal(validatedProfile.profile.density, 'compact');
  assert.equal(validatedProfile.profile.standalonePort, 8787);
  assert.deepEqual(validatedProfile.profile.apiAliases, ['/my/v1']);
  assert.equal(validatedProfile.profile.evilScript, undefined);
  assert.ok(validatedProfile.warnings.some((w) => w.includes('evilScript')));

  // 2. settingsVersion: 2 migration preserves custom v1 layout & sets layoutPreservedNotice
  const migratedCustom = normalizeFullSettings({
    overviewModules: ['quotas', 'metrics'],
    overviewMetrics: ['avg_tps', 'cache_hit'],
  });
  assert.equal(migratedCustom.settingsVersion, 2);
  assert.deepEqual(migratedCustom.overviewModules, ['budget', 'metrics']);
  assert.deepEqual(migratedCustom.overviewMetrics, ['avg_tps', 'cache_hit']);
  assert.equal(migratedCustom.layoutPreservedNotice, true);

  // Known upstream default layout migrates smoothly to AGY Pulse v2 default without notice
  const migratedDefault = normalizeFullSettings({
    overviewModules: ['metrics', 'context', 'quotas', 'live_tasks'],
    overviewMetrics: ['tps', 'ttft', 'avg_tps', 'step_cost'],
  });
  assert.equal(migratedDefault.settingsVersion, 2);
  assert.deepEqual(migratedDefault.overviewModules, ['budget', 'metrics', 'context', 'live']);
  assert.deepEqual(migratedDefault.overviewMetrics, ['tps', 'ttft', 'step_cost', 'session_cost']);
  assert.equal(Boolean(migratedDefault.layoutPreservedNotice), false);

  // 3. 3-layer precedence (Core < profile.json < settings.json) & reset restores profile.json
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pulse-ov-'));
  try {
    const profilePath = path.join(tmpDir, 'profile.json');
    fs.writeFileSync(
      profilePath,
      JSON.stringify({ panelZoom: 1.15, density: 'compact', standalonePort: 8787 }),
      'utf8'
    );
    const loadedOverlay = loadLocalOverlayState({ env: { AGY_PULSE_LOCAL_DIR: tmpDir } });
    assert.equal(loadedOverlay.active, true);
    assert.equal(loadedOverlay.profile.panelZoom, 1.15);

    // Disabled via env var completely suppresses overlay
    const disabledOverlay = loadLocalOverlayState({
      env: { AGY_PULSE_LOCAL_DIR: tmpDir, AGY_PULSE_DISABLE_LOCAL_OVERLAY: '1' },
    });
    assert.equal(disabledOverlay.active, false);
    assert.deepEqual(disabledOverlay.profile, {});

    // Verify 3-layer precedence through backendHarness
    const h = backendHarness({
      disableLocalOverlay: false,
      localOverlayFiles: {
        '/test-home/.config/agy-pulse/local/profile.json': {
          panelZoom: 1.15,
          density: 'compact',
          standalonePort: 8787,
        },
      },
      settings: {
        settingsVersion: 2,
        density: 'comfortable', // User override beats profile.json
      },
    });
    const merged = h.loadSettings();
    assert.equal(merged.panelZoom, 1.15, 'Inherited from profile.json');
    assert.equal(merged.standalonePort, 8787, 'Inherited from profile.json');
    assert.equal(merged.density, 'comfortable', 'User settings.json beats profile.json');

    // Reset restores profile.json baseline (not blank core defaults)
    const resetRes = h.executeResetSettingsAction();
    assert.equal(resetRes.ok, true);
    assert.equal(resetRes.updated.panelZoom, 1.15);
    assert.equal(resetRes.updated.density, 'compact', 'Reset restores profile.json density');
    assert.equal(resetRes.updated.standalonePort, 8787, 'Reset restores profile.json standalonePort');

    // 4. feeds.json enforces 127.0.0.1 loopback-only HTTP and 64KiB max file size
    const okPath = path.join(tmpDir, 'ok.json');
    fs.writeFileSync(okPath, JSON.stringify({ items: [{ title: 'All systems nominal' }], date: new Date().toISOString().slice(0, 10) }), 'utf8');
    const bigPath = path.join(tmpDir, 'big.json');
    fs.writeFileSync(bigPath, JSON.stringify({ msg: 'x'.repeat(70 * 1024) }), 'utf8');

    const feedValidation = validateFeedsJson([
      { id: 'remote-bad', title: 'Remote', sourceType: 'http', url: 'https://example.com/feed.json' },
      { id: 'local-ok', title: 'Local File', sourceType: 'file', path: okPath },
    ]);
    assert.equal(feedValidation.feeds.length, 1);
    assert.equal(feedValidation.feeds[0].id, 'local-ok');
    assert.ok(feedValidation.warnings.some((w) => w.includes('non_loopback_host')));

    // Oversized (>64KiB) file feed is rejected safely
    fs.writeFileSync(
      path.join(tmpDir, 'feeds.json'),
      JSON.stringify([
        { id: 'ok-feed', title: 'Status', sourceType: 'file', path: okPath, map: { itemsPath: 'items', titleKey: 'title', datePath: 'date' } },
        { id: 'big-feed', title: 'Too Big', sourceType: 'file', path: bigPath },
      ]),
      'utf8'
    );

    const evalRes = await evaluateLocalFeeds({ env: { AGY_PULSE_LOCAL_DIR: tmpDir } });
    assert.equal(evalRes.enabled, true);
    assert.equal(evalRes.feeds.length, 2);
    assert.equal(evalRes.feeds[0].ok, true);
    assert.equal(evalRes.feeds[0].items[0].title, 'All systems nominal');
    assert.equal(evalRes.feeds[1].ok, false);
    assert.match(evalRes.feeds[1].error, /file_too_large/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

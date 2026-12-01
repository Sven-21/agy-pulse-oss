import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { computeQuotaBurnForecast } from '../backend/quota-forecast.mjs';
import { getDemoFeeds, getDemoTelemetry } from '../backend/demo-fixtures.mjs';
import { createStandaloneWebServer } from '../backend/standalone-server.mjs';
import { createMockDom } from './mock-dom.mjs';
import { BudgetWidget } from '../src/features/budget/BudgetWidget.js';
import { setI18nLanguage } from '../src/i18n/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PANEL_ROOT = path.resolve(__dirname, '..');

test('P3 Budget Forecast: covers safe_until_reset, depletes_before_reset, and insufficient_data in EN & ZH and syncs with BudgetWidget', () => {
  const now = Date.parse('2026-11-24T12:00:00.000Z');
  const reset2h = new Date(now + 2 * 3600_000).toISOString();

  // 1. insufficient_data (< 10 min history)
  const fInsuff = computeQuotaBurnForecast({
    tightestPool: { poolKey: 'Claude', window: '5h', remainingPct: 60, resetTime: reset2h },
    historyPoints: [[now - 120_000, 62, 80], [now, 60, 80]],
    nowMs: now,
  });
  assert.equal(fInsuff.forecast.status, 'insufficient_data');
  assert.match(fInsuff.forecast.en, /Observing burn rate/i);
  assert.match(fInsuff.forecast.zh, /消耗速率观测中/);

  // 2. safe_until_reset (slow burn: 4%/hr with 50% left and 2h to reset -> 12.5h ETA)
  const fSafe = computeQuotaBurnForecast({
    tightestPool: { poolKey: 'Gemini', window: '5h', remainingPct: 50, resetTime: reset2h },
    historyPoints: [[now - 3600_000, 54, 80], [now, 50, 79]],
    nowMs: now,
  });
  assert.equal(fSafe.forecast.status, 'safe_until_reset');
  assert.match(fSafe.forecast.en, /Safe until reset/i);
  assert.match(fSafe.forecast.zh, /重置前够用/);

  // 3. depletes_before_reset (fast burn: 15%/hr with 18% left and 2h to reset -> ~1.2h ETA)
  const fWarn = computeQuotaBurnForecast({
    tightestPool: { poolKey: 'Claude', window: '5h', remainingPct: 18, resetTime: reset2h },
    historyPoints: [[now - 3600_000, 33, 66], [now, 18, 62]],
    nowMs: now,
  });
  assert.equal(fWarn.forecast.status, 'depletes_before_reset');
  assert.match(fWarn.forecast.en, /Depletes in ~1\.2h/i);
  assert.match(fWarn.forecast.zh, /约 1\.2 小时后见底/);

  // 4. BudgetWidget renders canonical forecast.en / forecast.zh from demo fixture
  const { document } = createMockDom();
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  globalThis.document = document;
  globalThis.window = {
    innerWidth: 420,
    innerHeight: 720,
    addEventListener() {},
    removeEventListener() {},
    location: { origin: 'http://127.0.0.1:8787', href: 'http://127.0.0.1:8787/' },
  };
  try {
    const demo = getDemoTelemetry();
    const widget = BudgetWidget({});
    try {
      setI18nLanguage('en-US');
      widget.refs.update({ data: demo, minuteTick: 1 });
      assert.equal(widget.refs.forecastEl.textContent, demo.quotas.forecast.en);

      setI18nLanguage('zh-CN');
      widget.refs.update({ data: demo, minuteTick: 2 });
      assert.equal(widget.refs.forecastEl.textContent, demo.quotas.forecast.zh);
    } finally {
      widget.destroy();
    }
  } finally {
    globalThis.document = origDoc;
    globalThis.window = origWin;
  }
});

test('P3 Deterministic Demo Mode: fixtures cover 4 pools, 10 channels, Swarm alerts, 9 anomalies, >90d heatmap, and standalone --demo / ?demo=1 HTTP endpoints', async (t) => {
  const demo = getDemoTelemetry();
  assert.equal(demo.demoMode, true);
  assert.equal(demo.quotas.pools.length, 4);
  assert.equal(demo.quotas.forecast.status, 'depletes_before_reset');
  assert.equal(demo.activeConversation.contextBreakdown.channels.length, 10);
  assert.ok(demo.consumption.dailyHeatmap.length >= 120, '>90d heatmap fixture');

  const anomalyKinds = new Set(
    demo.activeConversation.recentSteps
      .filter((s) => s.anomalySummaryKind)
      .map((s) => s.anomalySummaryKind)
  );
  assert.equal(anomalyKinds.size, 9, 'all 9 anomaly step types present in demo fixtures');

  // Verify sample Local Feed toggle
  assert.equal(getDemoFeeds({ query: {} }).enabled, true);
  assert.equal(getDemoFeeds({ query: { demoFeed: '0' } }).enabled, false);

  // Spin up standalone server in demo mode and verify /, /api/*, and /pulse/v1/*
  const srv = createStandaloneWebServer({
    host: '127.0.0.1',
    port: 0,
    demoMode: true,
    skipStartupDiscovery: true,
  });
  const status = await srv.start();
  t.after(() => srv.stop());

  const htmlRes = await fetch(`${status.url}/`);
  assert.equal(htmlRes.status, 200);
  const preloadRes = await fetch(`${status.url}/preload.js`);
  assert.match(await preloadRes.text(), /__AGY_PULSE_DEMO__/);

  const telRes = await fetch(`${status.url}/api/telemetry?range=all`);
  assert.equal(telRes.status, 200);
  const telJson = await telRes.json();
  assert.equal(telJson.demoMode, true);
  assert.equal(telJson.localOverlay.active, false);

  const feedsRes = await fetch(`${status.url}/api/local-feeds`);
  assert.equal(feedsRes.status, 200);
  const feedsJson = await feedsRes.json();
  assert.equal(feedsJson.enabled, true);
  assert.equal(feedsJson.feeds.length, 1);

  for (const ep of ['/pulse/v1/health', '/pulse/v1/quota', '/pulse/v1/sessions', '/pulse/v1/workers']) {
    const r = await fetch(`${status.url}${ep}`);
    assert.equal(r.status, 200, `${ep} should return 200`);
    assert.equal(r.headers.get('access-control-allow-origin'), null, `${ep} must not emit CORS`);
  }

  const quotaJson = await (await fetch(`${status.url}/pulse/v1/quota`)).json();
  assert.equal(quotaJson.forecast.status, 'depletes_before_reset');
  assert.equal(quotaJson.forecast.en, demo.quotas.forecast.en);

  const postRes = await fetch(`${status.url}/pulse/v1/quota`, { method: 'POST' });
  assert.equal(postRes.status, 405);
  assert.equal(postRes.headers.get('allow'), 'GET');

  // Verify ?demo=1 works even on a non-demo standalone server
  const normalSrv = createStandaloneWebServer({
    host: '127.0.0.1',
    port: 0,
    demoMode: false,
    skipStartupDiscovery: true,
  });
  const normalStatus = await normalSrv.start();
  t.after(() => normalSrv.stop());

  const qDemoRes = await fetch(`${normalStatus.url}/api/telemetry?demo=1`);
  assert.equal(qDemoRes.status, 200);
  const qDemoJson = await qDemoRes.json();
  assert.equal(qDemoJson.demoMode, true);
});

test('P3 CLI StatusLine --print outputs valid JSON snippet across presets/styles and never writes settings.json', (t) => {
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pulse-cli-print-'));
  t.after(() => fs.rmSync(tempHome, { recursive: true, force: true }));

  const cliScript = path.join(PANEL_ROOT, 'cli-statusline.mjs');
  const cliSettingsPath = path.join(tempHome, '.gemini', 'antigravity-cli', 'settings.json');

  const outBalanced = execFileSync(
    process.execPath,
    [cliScript, '--print', '--preset', 'balanced', '--style', 'bar', '--no-multi'],
    {
      env: { ...process.env, HOME: tempHome, USERPROFILE: tempHome },
      encoding: 'utf8',
    }
  );
  const parsedBalanced = JSON.parse(outBalanced);
  assert.ok(parsedBalanced.statusLine?.command, 'statusLine.command present');
  assert.match(parsedBalanced.statusLine.command, /--preset balanced/);
  assert.match(parsedBalanced.statusLine.command, /--style bar/);
  assert.match(parsedBalanced.statusLine.command, /--no-multi/);

  const outCompact = execFileSync(
    process.execPath,
    [cliScript, '--print', '--preset', 'compact', '--style', 'compact'],
    {
      env: { ...process.env, HOME: tempHome, USERPROFILE: tempHome },
      encoding: 'utf8',
    }
  );
  const parsedCompact = JSON.parse(outCompact);
  assert.match(parsedCompact.statusLine.command, /--preset compact/);
  assert.match(parsedCompact.statusLine.command, /--style compact/);

  assert.equal(
    fs.existsSync(cliSettingsPath),
    false,
    '--print must NEVER create or mutate ~/.gemini/antigravity-cli/settings.json'
  );
});

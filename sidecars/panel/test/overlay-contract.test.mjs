import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  evaluateLocalFeeds,
  loadLocalOverlayState,
} from '../backend/local-overlay.mjs';
import { createStandaloneWebServer } from '../backend/standalone-server.mjs';
import { getDemoTelemetry } from '../backend/demo-fixtures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const EXAMPLES_DIR = path.join(REPO_ROOT, 'examples', 'local-overlay');

test('Overlay contract: examples/local-overlay/*.example.json validate with zero warnings, resolve feeds, and stay isolated from /pulse/v1/*', async (t) => {
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pulse-overlay-contract-'));
  const localDir = path.join(tempHome, '.config', 'agy-pulse', 'local');
  fs.mkdirSync(localDir, { recursive: true });
  t.after(() => fs.rmSync(tempHome, { recursive: true, force: true }));

  fs.copyFileSync(
    path.join(EXAMPLES_DIR, 'profile.example.json'),
    path.join(localDir, 'profile.json')
  );
  fs.copyFileSync(
    path.join(EXAMPLES_DIR, 'feeds.example.json'),
    path.join(localDir, 'feeds.json')
  );
  fs.copyFileSync(
    path.join(EXAMPLES_DIR, 'providers.example.json'),
    path.join(localDir, 'providers.json')
  );
  fs.copyFileSync(
    path.join(EXAMPLES_DIR, 'sample-feed-data.json'),
    path.join(localDir, 'sample-feed-data.json')
  );

  // Drop an unauthorized JS file to confirm zero JS execution / silent ignore
  fs.writeFileSync(
    path.join(localDir, 'evil.mjs'),
    'throw new Error("Local JS must never be executed!");\n',
    'utf8'
  );

  const state = loadLocalOverlayState({
    env: { AGY_PULSE_LOCAL_DIR: localDir },
    homeDir: tempHome,
  });

  assert.equal(state.active, true, 'overlay state should be active');
  assert.deepEqual(state.warnings, [], 'bundled example overlay files must produce zero warnings');
  assert.equal(state.profile.panelZoom, 1.075);
  assert.equal(state.profile.density, 'comfortable');
  assert.deepEqual(state.profile.apiAliases, ['/local-telemetry/v1']);
  assert.equal(state.feeds.length, 1);
  assert.equal(state.providers.length, 2);

  // Evaluate feeds using tempHome so `~/` resolves to tempHome/.config/agy-pulse/local/sample-feed-data.json
  const feedRes = await evaluateLocalFeeds({
    env: { AGY_PULSE_LOCAL_DIR: localDir },
    homeDir: tempHome,
  });
  assert.equal(feedRes.enabled, true);
  assert.equal(feedRes.feeds.length, 1);
  assert.equal(feedRes.feeds[0].ok, true);
  assert.equal(feedRes.feeds[0].title, 'Daily Focus');
  assert.equal(feedRes.feeds[0].badgeCount, 3);
  assert.equal(feedRes.feeds[0].items.length, 3);
  assert.match(feedRes.feeds[0].items[0].title, /quota burn-rate forecast/i);

  // Verify alias works on standalone server while /pulse/v1/* NEVER exposes feed titles or localDir path
  const srv = createStandaloneWebServer({
    host: '127.0.0.1',
    port: 0,
    skipStartupDiscovery: true,
    getPulseTelemetry: () => getDemoTelemetry(),
    getApiAliases: () => state.profile.apiAliases,
  });
  const status = await srv.start();
  t.after(() => srv.stop());

  const aliasRes = await fetch(`${status.url}/local-telemetry/v1/quota`);
  assert.equal(aliasRes.status, 200);
  const aliasBodyText = await aliasRes.text();
  assert.equal(aliasBodyText.includes('Daily Focus'), false, 'feed title must never leak on API');
  assert.equal(aliasBodyText.includes(localDir), false, 'overlay path must never leak on API');
  assert.equal(aliasRes.headers.get('access-control-allow-origin'), null);

  const parsed = JSON.parse(aliasBodyText);
  assert.ok(Array.isArray(parsed.pools) && parsed.pools.length === 4);
});

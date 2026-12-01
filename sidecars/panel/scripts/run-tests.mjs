#!/usr/bin/env node
/**
 * @fileoverview Isolated test runner for AGY Pulse (`run-tests.mjs`).
 *
 * Runs `node --test` against an isolated ephemeral `HOME` / `USERPROFILE` with
 * `AGY_PULSE_DISABLE_LOCAL_OVERLAY=1` so developer machine configs and local
 * overlays never affect deterministic CI or local test runs.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PANEL_ROOT = resolve(__dirname, '..');
const TEST_DIR = join(PANEL_ROOT, 'test');

const userArgs = process.argv.slice(2);
const testFiles =
  userArgs.length > 0
    ? userArgs
    : readdirSync(TEST_DIR)
        .filter((f) => f.endsWith('.test.mjs'))
        .sort()
        .map((f) => join('test', f));

const tempHome = mkdtempSync(join(tmpdir(), 'agy-pulse-test-home-'));
let exitCode = 1;

try {
  const res = spawnSync(process.execPath, ['--test', ...testFiles], {
    cwd: PANEL_ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      HOME: tempHome,
      USERPROFILE: tempHome,
      XDG_CONFIG_HOME: join(tempHome, '.config'),
      AGY_PULSE_DISABLE_LOCAL_OVERLAY: '1',
    },
  });
  exitCode = res.status ?? (res.signal ? 1 : 0);
} finally {
  try {
    rmSync(tempHome, { recursive: true, force: true });
  } catch {
    // ignore cleanup error
  }
}

process.exit(exitCode);

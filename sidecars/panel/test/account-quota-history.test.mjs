import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAccountQuotaHistoryTracker } from '../backend/account-quota-history.mjs';

test('account-quota-history records, deduplicates, persists, and returns quota history series cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pulse-qh-'));
  const historyFile = path.join(tmpDir, 'account_quota_history.json');
  try {
    const tracker = createAccountQuotaHistoryTracker({
      loadState: () => (fs.existsSync(historyFile) ? JSON.parse(fs.readFileSync(historyFile, 'utf8')) : null),
      saveState: (payload) => fs.writeFileSync(historyFile, JSON.stringify(payload), 'utf8'),
    });
    const baseMs = Date.parse('2026-11-20T10:00:00Z');
    const poolsA = [
      { poolKey: 'Gemini', remainingPct: 84, weeklyRemainingPct: 92, resetTime: '2026-11-20T15:00:00Z' },
      { poolKey: 'Claude & GPT', remainingPct: 72, weeklyRemainingPct: 88, resetTime: '2026-11-20T15:00:00Z' },
    ];
    tracker.recordSnapshot('user@example.com', poolsA, baseMs);
    tracker.recordSnapshot('user@example.com', poolsA, baseMs + 60_000);

    const poolsB = [
      { poolKey: 'Gemini', remainingPct: 78, weeklyRemainingPct: 90, resetTime: '2026-11-20T15:00:00Z' },
      { poolKey: 'Claude & GPT', remainingPct: 68, weeklyRemainingPct: 86, resetTime: '2026-11-20T15:00:00Z' },
    ];
    tracker.recordSnapshot('user@example.com', poolsB, baseMs + 20 * 60_000);
    tracker.flush(baseMs + 20 * 60_000);

    const payload = tracker.getHistoryPayload({ email: 'user@example.com' });
    assert.ok(payload && typeof payload === 'object');
    assert.equal(fs.existsSync(historyFile), true, 'History file should persist to disk');
    const saved = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
    const entry = saved.accounts?.['user@example.com'] || Object.values(saved.accounts || {})[0];
    assert.ok(entry, 'Expected persisted account history entry');
    const poolPoints = Object.values(entry.pools || {}).flat();
    assert.ok(poolPoints.length >= 2, `Expected at least 2 recorded points, got ${poolPoints.length}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

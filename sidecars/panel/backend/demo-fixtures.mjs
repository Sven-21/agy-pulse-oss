/**
 * @fileoverview Deterministic Demo Mode Fixture Generator (`demo-fixtures.mjs`).
 *
 * Powers `node sidecars/panel/standalone.mjs --demo --port 8787` and `/?demo=1`.
 * Produces 100% synthetic, zero-personal-data telemetry covering:
 * - All 4 quota pools (Gemini, Argon, Claude, GPT) with Ultra 5x tier badge,
 *   reservation stripes, empirical burn rates, and a live `depletes_before_reset` forecast;
 * - 10-channel context breakdown + subagent switcher;
 * - Active & alert Swarm workers (`step_spike` >= 25 steps, `stalled` >= 180s silent, cost);
 * - All 9 anomaly step categories + auto-compaction + TTFT breakdown;
 * - Multi-model LOESS fit samples and a 120-day (>90d) daily heatmap;
 * - Optional sample Local Feed items for UI demonstration.
 */

import { computeQuotaBurnForecast } from './quota-forecast.mjs';
import { readInstalledPluginVersion } from './pricing-catalog.mjs';
import {
  DEFAULT_OVERVIEW_METRICS,
  DEFAULT_OVERVIEW_MODULES,
  DEFAULT_PANEL_DENSITY,
  DEFAULT_PANEL_ZOOM,
  DEFAULT_STEP_TABLE_COLUMNS,
  DEFAULT_STEP_TOKEN_COMBO_FORMAT,
  DEFAULT_TOPBAR_SLOTS,
} from '../shared/settings-normalization.mjs';
import { DEFAULT_QUOTA_THRESHOLDS } from '../shared/quota-thresholds.mjs';

const ANCHOR_NOW_MS = Date.parse('2026-11-24T14:30:00.000Z');

function isoOffset(baseMs, offsetMs) {
  return new Date(baseMs + offsetMs).toISOString();
}

function buildDemoDailyBuckets(baseMs, days = 120) {
  const buckets = [];
  const dayMs = 24 * 3600 * 1000;
  const startMs = baseMs - (days - 1) * dayMs;
  for (let i = 0; i < days; i += 1) {
    const ts = startMs + i * dayMs;
    const d = new Date(ts);
    const key = d.toISOString().slice(0, 10);
    // Deterministic wave with weekend dips and realistic spikes
    const dow = d.getUTCDay();
    const isWeekend = dow === 0 || dow === 6;
    const wave = Math.sin(i * 0.37) * 0.4 + Math.cos(i * 0.13) * 0.3 + 0.85;
    const scale = isWeekend ? 0.32 : 1.0;
    const active = i % 11 === 4 ? 0 : Math.max(1, Math.round(wave * scale * 22));
    const inputTokens = active * 18_500;
    const cacheReadTokens = active * 145_000;
    const outputTokens = active * 4_200;
    const thinkingTokens = active * 1_650;
    const totalTokens = inputTokens + cacheReadTokens + outputTokens;
    const costUsd = +((inputTokens * 2.5 + cacheReadTokens * 0.25 + outputTokens * 12) / 1e6).toFixed(4);
    buckets.push({
      key,
      label: key,
      startMs: ts,
      endMs: ts + dayMs - 1,
      calls: active,
      inputTokens,
      cacheReadTokens,
      outputTokens,
      thinkingTokens,
      responseTokens: Math.max(0, outputTokens - thinkingTokens),
      totalTokens,
      costUsd,
    });
  }
  return buckets;
}

function buildDemoMonthlyBuckets(dailyBuckets) {
  const byMonth = new Map();
  for (const b of dailyBuckets) {
    const ym = b.key.slice(0, 7);
    let cur = byMonth.get(ym);
    if (!cur) {
      cur = {
        key: ym,
        year: Number(ym.slice(0, 4)),
        month: Number(ym.slice(5, 7)),
        calls: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        models: [
          { model: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', totalTokens: 0, costUsd: 0, calls: 0 },
          { model: 'gemini-3-pro', label: 'Gemini 3 Pro', totalTokens: 0, costUsd: 0, calls: 0 },
          { model: 'gpt-5-4-codex', label: 'GPT-5.4 Codex', totalTokens: 0, costUsd: 0, calls: 0 },
        ],
      };
      byMonth.set(ym, cur);
    }
    cur.calls += b.calls;
    cur.inputTokens += b.inputTokens;
    cur.cacheReadTokens += b.cacheReadTokens;
    cur.outputTokens += b.outputTokens;
    cur.thinkingTokens += b.thinkingTokens;
    cur.totalTokens += b.totalTokens;
    cur.costUsd = +(cur.costUsd + b.costUsd).toFixed(4);
    cur.models[0].totalTokens += Math.round(b.totalTokens * 0.52);
    cur.models[0].costUsd = +(cur.models[0].costUsd + b.costUsd * 0.58).toFixed(4);
    cur.models[0].calls += Math.round(b.calls * 0.5);
    cur.models[1].totalTokens += Math.round(b.totalTokens * 0.31);
    cur.models[1].costUsd = +(cur.models[1].costUsd + b.costUsd * 0.27).toFixed(4);
    cur.models[1].calls += Math.round(b.calls * 0.32);
    cur.models[2].totalTokens += Math.round(b.totalTokens * 0.17);
    cur.models[2].costUsd = +(cur.models[2].costUsd + b.costUsd * 0.15).toFixed(4);
    cur.models[2].calls += Math.max(0, b.calls - Math.round(b.calls * 0.82));
  }
  return Array.from(byMonth.values());
}

function buildDemoRecentSteps(baseMs) {
  const models = [
    { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', family: 'Claude', baseTps: 68, baseTtft: 1.4 },
    { id: 'gemini-3-pro', label: 'Gemini 3 Pro', family: 'Gemini', baseTps: 94, baseTtft: 1.1 },
    { id: 'gpt-5-4-codex', label: 'GPT-5.4 Codex', family: 'GPT', baseTps: 81, baseTtft: 1.8 },
  ];

  // All 9 anomaly categories explicitly represented for interactive step filter & popover demo
  const anomalyKinds = [
    'timeout',
    'rate_limit',
    'capacity',
    'disconnect',
    'upstream',
    'model_output',
    'safety',
    'auth_or_model',
    'error',
  ];

  const steps = [];
  let cumTokens = 0;
  for (let i = 1; i <= 24; i += 1) {
    const m = models[(i - 1) % models.length];
    const createdAtMs = baseMs - (25 - i) * 58_000;
    const isCompaction = i === 12;
    const anomalyKind = i >= 14 && i <= 22 ? anomalyKinds[i - 14] : null;
    const ctxTokens = isCompaction ? 182_000 : 28_000 + ((i * 9_400) % 148_000);
    const cacheReadTokens = Math.round(ctxTokens * (i % 5 === 0 ? 0.34 : 0.84));
    const inputTokens = Math.max(800, ctxTokens - cacheReadTokens);
    const thinkingTokens = isCompaction ? 0 : 420 + (i % 4) * 310;
    const responseTokens = isCompaction ? 1_450 : 780 + (i % 6) * 290;
    const outputTokens = thinkingTokens + responseTokens;
    const totalTokens = inputTokens + cacheReadTokens + outputTokens;
    cumTokens += totalTokens;

    const ttftSec = +(m.baseTtft + (anomalyKind === 'timeout' ? 31.4 : (i % 5) * 0.45)).toFixed(2);
    const tps = +(m.baseTps - (ctxTokens / 100_000) * 11 + (i % 3) * 4.2).toFixed(1);
    const streamSec = +(outputTokens / Math.max(15, tps)).toFixed(2);
    const durationSec = +(ttftSec + streamSec).toFixed(2);
    const cacheHitPct = +((cacheReadTokens / Math.max(1, inputTokens + cacheReadTokens)) * 100).toFixed(1);
    const costUsd = +((inputTokens * 3 + cacheReadTokens * 0.3 + outputTokens * 15) / 1e6).toFixed(5);

    const agentId = i % 6 === 0 ? 'demo-sub-worker-1' : i % 8 === 0 ? 'demo-sub-worker-2' : 'demo-conv-main';
    const isSub = agentId !== 'demo-conv-main';

    steps.push({
      stepIndex: i,
      turnIndex: Math.ceil(i / 3),
      turnPrompt: i % 3 === 1 ? `Demo turn #${Math.ceil(i / 3)}: inspect quota forecast and worker health` : '',
      createdAt: new Date(createdAtMs).toISOString(),
      createdAtMs,
      finishedAtMs: createdAtMs + Math.round(durationSec * 1000),
      model: m.id,
      modelLabel: m.label,
      modelFamily: m.family,
      agentCascadeId: agentId,
      agentRole: isSub ? (agentId === 'demo-sub-worker-1' ? 'Audit Worker' : 'Test Runner') : 'Main Agent',
      agentBadge: isSub ? (agentId === 'demo-sub-worker-1' ? 'W1' : 'W2') : 'Main',
      isSubagent: isSub,
      isSwarmWorker: isSub,
      isCompaction,
      inputTokens,
      cacheReadTokens,
      contextTokens: ctxTokens,
      outputTokens,
      thinkingTokens,
      responseTokens,
      totalTokens,
      cumulativeTokens: cumTokens,
      cacheHitPct,
      tps,
      ttftSec,
      streamSec,
      durationSec,
      speedValid: !isCompaction,
      costUsd,
      anomalies: anomalyKind
        ? [
            {
              kind: anomalyKind,
              count: 1,
              delaySec: anomalyKind === 'rate_limit' ? 4.5 : anomalyKind === 'timeout' ? 12.0 : 1.2,
              terminal: anomalyKind === 'safety',
            },
          ]
        : [],
      anomalyCount: anomalyKind ? 1 : 0,
      anomalySummaryKind: anomalyKind || null,
    });
  }
  return steps;
}

/**
 * Generates a deterministic, zero-personal-data demo telemetry payload.
 *
 * @param {{ nowMs?: number, query?: Record<string, string> }} [options]
 */
export function getDemoTelemetry({ nowMs = ANCHOR_NOW_MS, query = {} } = {}) {
  const effectiveNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : ANCHOR_NOW_MS;
  const range = String(query?.range || 'today');
  const version = readInstalledPluginVersion();

  const claudeResetTime = isoOffset(effectiveNow, 2 * 3600_000); // 2h from now
  const geminiResetTime = isoOffset(effectiveNow, 3.5 * 3600_000);
  const argonResetTime = isoOffset(effectiveNow, 4.2 * 3600_000);
  const gptResetTime = isoOffset(effectiveNow, 3.8 * 3600_000);
  const weeklyResetTime = isoOffset(effectiveNow, 3 * 24 * 3600_000);

  // Synthetic 5h burn history for Claude -> 11.25%/hr -> depletes in ~1.6h (24m before 2h reset)
  const claudeHistoryPoints = [
    [effectiveNow - 120 * 60_000, 40.5, 66.0],
    [effectiveNow - 60 * 60_000, 29.25, 64.0],
    [effectiveNow, 18.0, 62.0],
  ];

  const tightestPool = {
    poolKey: 'Claude',
    poolLabel: 'Claude',
    window: '5h',
    remainingPct: 18,
    resetTime: claudeResetTime,
  };

  const forecastResult = computeQuotaBurnForecast({
    tightestPool,
    historyPoints: claudeHistoryPoints,
    nowMs: effectiveNow,
  });

  const pools = [
    {
      poolKey: 'Claude',
      poolLabel: 'Claude',
      family: 'Claude',
      remainingPct: 18,
      usedPct: 82,
      reservedPct: 1.0,
      reservedLeaseCount: 1,
      resetTime: claudeResetTime,
      weeklyRemainingPct: 62,
      weeklyUsedPct: 38,
      weeklyReservedPct: 0.5,
      weeklyReservedLeaseCount: 1,
      weeklyResetTime,
      cycle5h: { tokens: 12_450_000, costUsd: 11.84, calls: 84 },
      cycleWeekly: { tokens: 68_200_000, costUsd: 64.5, calls: 412 },
    },
    {
      poolKey: 'Gemini',
      poolLabel: 'Gemini Pro',
      family: 'Gemini',
      remainingPct: 74,
      usedPct: 26,
      reservedPct: 0.5,
      reservedLeaseCount: 1,
      resetTime: geminiResetTime,
      weeklyRemainingPct: 81,
      weeklyUsedPct: 19,
      weeklyReservedPct: 0,
      weeklyReservedLeaseCount: 0,
      weeklyResetTime,
      cycle5h: { tokens: 8_920_000, costUsd: 5.12, calls: 61 },
      cycleWeekly: { tokens: 42_100_000, costUsd: 24.8, calls: 279 },
    },
    {
      poolKey: 'Argon',
      poolLabel: 'Argon',
      family: 'Argon',
      remainingPct: 89,
      usedPct: 11,
      reservedPct: 0,
      reservedLeaseCount: 0,
      resetTime: argonResetTime,
      weeklyRemainingPct: 92,
      weeklyUsedPct: 8,
      weeklyReservedPct: 0,
      weeklyReservedLeaseCount: 0,
      weeklyResetTime,
      cycle5h: { tokens: 3_150_000, costUsd: 1.45, calls: 29 },
      cycleWeekly: { tokens: 15_600_000, costUsd: 7.2, calls: 138 },
    },
    {
      poolKey: 'GPT',
      poolLabel: 'GPT',
      family: 'GPT',
      remainingPct: 56,
      usedPct: 44,
      reservedPct: 0,
      reservedLeaseCount: 0,
      resetTime: gptResetTime,
      weeklyRemainingPct: 73,
      weeklyUsedPct: 27,
      weeklyReservedPct: 0,
      weeklyReservedLeaseCount: 0,
      weeklyResetTime,
      cycle5h: { tokens: 5_840_000, costUsd: 6.42, calls: 38 },
      cycleWeekly: { tokens: 29_400_000, costUsd: 31.1, calls: 196 },
    },
  ];

  const recentSteps = buildDemoRecentSteps(effectiveNow);
  const dailyBuckets = buildDemoDailyBuckets(effectiveNow, 120);
  const monthlyBuckets = buildDemoMonthlyBuckets(dailyBuckets);

  const rangeBuckets =
    range === 'today' || range === '24h'
      ? dailyBuckets.slice(-1)
      : range === '7d'
        ? dailyBuckets.slice(-7)
        : range === '14d'
          ? dailyBuckets.slice(-14)
          : range === '30d'
            ? dailyBuckets.slice(-30)
            : dailyBuckets;

  const summary = rangeBuckets.reduce(
    (acc, b) => {
      acc.calls += b.calls;
      acc.inputTokens += b.inputTokens;
      acc.cacheReadTokens += b.cacheReadTokens;
      acc.outputTokens += b.outputTokens;
      acc.thinkingTokens += b.thinkingTokens;
      acc.responseTokens += b.responseTokens;
      acc.totalTokens += b.totalTokens;
      acc.costUsd = +(acc.costUsd + b.costUsd).toFixed(4);
      return acc;
    },
    {
      calls: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      responseTokens: 0,
      totalTokens: 0,
      costUsd: 0,
    }
  );
  summary.cacheHitRatePct = +(
    (summary.cacheReadTokens / Math.max(1, summary.inputTokens + summary.cacheReadTokens)) *
    100
  ).toFixed(1);
  summary.savedCostUsd = +((summary.cacheReadTokens * 2.25) / 1e6).toFixed(4);

  const workerSpike = {
    cascadeId: 'demo-sub-worker-1',
    agentId: 'demo-sub-worker-1',
    isMain: false,
    isRunning: true,
    status: 'running',
    role: 'Audit Worker',
    customRole: 'Audit Worker',
    agentBadge: 'W1',
    isSwarmWorker: true,
    model: 'claude-sonnet-4-6',
    modelLabel: 'Claude Sonnet 4.6',
    stepCount: 29,
    lastActivityMs: effectiveNow - 210_000, // >= 180s -> stalled + step_spike
    sessionCostUsd: 0.64,
    contextUsedTokens: 118_000,
    contextLimitTokens: 200_000,
    contextPct: 59,
    liveActivity: {
      kind: 'tool_call',
      actionKey: 'grep_search',
      label: 'Search Code',
      detail: 'Scanning quota-forecast.mjs',
      updatedAtMs: effectiveNow - 210_000,
    },
  };

  const workerActive = {
    cascadeId: 'demo-sub-worker-2',
    agentId: 'demo-sub-worker-2',
    isMain: false,
    isRunning: true,
    status: 'running',
    role: 'Test Runner',
    customRole: 'Test Runner',
    agentBadge: 'W2',
    isSwarmWorker: true,
    model: 'gemini-3-pro',
    modelLabel: 'Gemini 3 Pro',
    stepCount: 9,
    lastActivityMs: effectiveNow - 14_000,
    sessionCostUsd: 0.19,
    contextUsedTokens: 64_000,
    contextLimitTokens: 1_000_000,
    contextPct: 6.4,
    liveActivity: {
      kind: 'tool_call',
      actionKey: 'run_command',
      label: 'Run Command',
      detail: 'npm test',
      updatedAtMs: effectiveNow - 14_000,
    },
  };

  const mainContextChannels = [
    { key: 'assistant', tokens: 34_200, pct: 17.1 },
    { key: 'toolResults', tokens: 48_900, pct: 24.45 },
    { key: 'userInput', tokens: 9_600, pct: 4.8 },
    { key: 'subagent', tokens: 12_400, pct: 6.2 },
    { key: 'checkpoint', tokens: 6_800, pct: 3.4 },
    { key: 'systemPrompt', tokens: 8_200, pct: 4.1 },
    { key: 'systemTools', tokens: 11_400, pct: 5.7 },
    { key: 'mcpTools', tokens: 4_300, pct: 2.15 },
    { key: 'skills', tokens: 3_100, pct: 1.55 },
    { key: 'userRules', tokens: 1_900, pct: 0.95 },
  ];

  return {
    ok: true,
    demoMode: true,
    updatedAtMs: effectiveNow,
    timestampMs: effectiveNow,
    stepRevision: 'demo-rev-24',
    sources: {
      ls: 'ok',
      cliSqlite: 'ok',
      catalogDate: '2026-11-20',
      mode: 'demo',
    },
    cloudStatus: {
      currentPluginVersion: version,
      catalogVersion: '2026-11-20',
      catalogUpdatedAt: '2026-11-20T00:00:00Z',
      modelCount: 42,
      source: 'bundled',
    },
    account: {
      status: 'signed_in',
      tier: 'ultra-5x',
      tierBadge: 'Ultra 5x',
      tierName: 'Google AI Ultra 5x',
      planName: 'Ultra 5x',
      credits: 4850,
    },
    localOverlay: {
      active: false,
      disabled: true,
      feedCount: 0,
      warnings: [],
    },
    settings: {
      language: 'auto',
      themeAccent: 'host',
      panelZoom: DEFAULT_PANEL_ZOOM,
      density: DEFAULT_PANEL_DENSITY,
      quotaThresholds: { ...DEFAULT_QUOTA_THRESHOLDS },
      overviewModules: [...DEFAULT_OVERVIEW_MODULES],
      overviewMetrics: [...DEFAULT_OVERVIEW_METRICS],
      stepTableColumns: [...DEFAULT_STEP_TABLE_COLUMNS],
      stepTokenComboFormat: DEFAULT_STEP_TOKEN_COMBO_FORMAT,
      topbarCapsuleSlots: [...DEFAULT_TOPBAR_SLOTS],
      experimentalQuotaReservation: true,
      weeklyLimitMode: 'auto',
      standalonePort: 8787,
    },
    quotas: {
      status: 'ok',
      activePool: pools[0],
      pools,
      forecast: {
        ...forecastResult.forecast,
        poolKey: tightestPool.poolKey,
        poolLabel: tightestPool.poolLabel,
        windowKind: tightestPool.window,
        remainingPct: tightestPool.remainingPct,
        resetTime: tightestPool.resetTime,
        burnRatePctPerHour: forecastResult.burnRatePctPerHour,
        etaHours: forecastResult.etaHours,
      },
      burnRatePctPerHour: forecastResult.burnRatePctPerHour,
      etaHours: forecastResult.etaHours,
      weekly: {
        isOfficial: true,
        resetTime: weeklyResetTime,
        usedPct: 38,
        remainingPct: 62,
        tokens: 155_300_000,
        costUsd: 127.6,
        calls: 1025,
      },
      rateEstimates: {
        accountScope: 'Demo Account',
        models: [
          { model: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', pool: 'Claude', rate5hPerUsd: 6.8, rateWeeklyPerUsd: 0.92, samples: 18, eqFull5hUsd: 14.7, eqFullWeeklyUsd: 108.7 },
          { model: 'gemini-3-pro', label: 'Gemini 3 Pro', pool: 'Gemini', rate5hPerUsd: 4.1, rateWeeklyPerUsd: 0.55, samples: 14, eqFull5hUsd: 24.4, eqFullWeeklyUsd: 181.8 },
        ],
      },
    },
    conversations: [
      {
        cascadeId: 'demo-conv-main',
        title: 'Refactor Quota Forecast & Swarm Telemetry',
        workspaceName: 'demo-workspace',
        clientSource: 'Antigravity App',
        model: 'claude-sonnet-4-6',
        stepCount: recentSteps.length,
        subagentCount: 2,
        swarmCount: 2,
        isRunning: true,
        lastModifiedMs: effectiveNow - 14_000,
        totalTokens: summary.totalTokens,
        costUsd: 2.84,
      },
      {
        cascadeId: 'demo-conv-cli',
        title: 'CLI Diagnostics & SQLite Ledger Verification',
        workspaceName: 'demo-cli-tools',
        clientSource: 'Antigravity CLI',
        model: 'gemini-3-pro',
        stepCount: 16,
        subagentCount: 0,
        swarmCount: 0,
        isRunning: false,
        lastModifiedMs: effectiveNow - 3_600_000,
        totalTokens: 1_920_000,
        costUsd: 0.91,
      },
    ],
    runningConversations: [
      {
        cascadeId: 'demo-conv-main',
        title: 'Refactor Quota Forecast & Swarm Telemetry',
        isMainRunning: true,
        isRunning: true,
        stepCount: recentSteps.length,
        subagentCount: 2,
        runningSubagentCount: 2,
        subagents: [workerSpike, workerActive],
      },
    ],
    activeConversation: {
      cascadeId: 'demo-conv-main',
      title: 'Refactor Quota Forecast & Swarm Telemetry',
      workspaceName: 'demo-workspace',
      clientSource: 'Antigravity App',
      isRunning: true,
      model: 'claude-sonnet-4-6',
      modelLabel: 'Claude Sonnet 4.6',
      stepCount: recentSteps.length,
      latestTps: 72.4,
      avgTps: 76.8,
      latestTtftSec: 1.52,
      avgTtftSec: 1.78,
      latestCacheHitPct: 84.2,
      avgCacheHitPct: 81.6,
      latestStepCostUsd: 0.0482,
      sessionCostUsd: 2.84,
      sessionTokens: 2_890_000,
      inputTokens: 412_000,
      cacheReadTokens: 2_310_000,
      outputTokens: 168_000,
      contextUsedTokens: 140_800,
      contextLimitTokens: 200_000,
      contextPct: 70.4,
      contextBreakdown: {
        totalTokens: 140_800,
        limitTokens: 200_000,
        usedPct: 70.4,
        channels: mainContextChannels,
      },
      agents: [
        {
          cascadeId: 'demo-conv-main',
          isMain: true,
          isRunning: true,
          role: 'Main Agent',
          agentBadge: 'Main',
          stepCount: recentSteps.length,
          contextUsedTokens: 140_800,
          contextLimitTokens: 200_000,
          contextPct: 70.4,
          contextBreakdown: {
            totalTokens: 140_800,
            limitTokens: 200_000,
            usedPct: 70.4,
            channels: mainContextChannels,
          },
        },
        workerSpike,
        workerActive,
      ],
      recentSteps,
    },
    consumption: {
      range,
      summary,
      trend: rangeBuckets,
      dailyHeatmap: dailyBuckets,
      monthly: monthlyBuckets,
      clientSources: [
        { key: 'app', label: 'Antigravity App', calls: Math.round(summary.calls * 0.56), totalTokens: Math.round(summary.totalTokens * 0.58), costUsd: +(summary.costUsd * 0.6).toFixed(4) },
        { key: 'ide', label: 'Antigravity IDE', calls: Math.round(summary.calls * 0.28), totalTokens: Math.round(summary.totalTokens * 0.27), costUsd: +(summary.costUsd * 0.26).toFixed(4) },
        { key: 'cli', label: 'Antigravity CLI', calls: Math.max(0, summary.calls - Math.round(summary.calls * 0.84)), totalTokens: Math.round(summary.totalTokens * 0.15), costUsd: +(summary.costUsd * 0.14).toFixed(4) },
      ],
      models: [
        { model: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', calls: Math.round(summary.calls * 0.48), totalTokens: Math.round(summary.totalTokens * 0.51), costUsd: +(summary.costUsd * 0.56).toFixed(4), avgTps: 68.4, avgTtftSec: 1.55, cacheHitPct: 83.2 },
        { model: 'gemini-3-pro', label: 'Gemini 3 Pro', calls: Math.round(summary.calls * 0.34), totalTokens: Math.round(summary.totalTokens * 0.32), costUsd: +(summary.costUsd * 0.28).toFixed(4), avgTps: 93.1, avgTtftSec: 1.18, cacheHitPct: 85.4 },
        { model: 'gpt-5-4-codex', label: 'GPT-5.4 Codex', calls: Math.max(0, summary.calls - Math.round(summary.calls * 0.82)), totalTokens: Math.round(summary.totalTokens * 0.17), costUsd: +(summary.costUsd * 0.16).toFixed(4), avgTps: 80.5, avgTtftSec: 1.82, cacheHitPct: 79.1 },
      ],
      topConversations: [
        { cascadeId: 'demo-conv-main', title: 'Refactor Quota Forecast & Swarm Telemetry', workspaceName: 'demo-workspace', totalTokens: 2_890_000, costUsd: 2.84, cacheHitPct: 81.6, calls: 24 },
        { cascadeId: 'demo-conv-cli', title: 'CLI Diagnostics & SQLite Ledger Verification', workspaceName: 'demo-cli-tools', totalTokens: 1_920_000, costUsd: 0.91, cacheHitPct: 86.2, calls: 16 },
      ],
      workspaces: [
        { workspaceName: 'demo-workspace', sessions: 4, totalTokens: 5_420_000, costUsd: 4.92 },
        { workspaceName: 'demo-cli-tools', sessions: 2, totalTokens: 2_180_000, costUsd: 1.18 },
      ],
    },
  };
}

/**
 * Generates deterministic sample Local Feed data for Demo Mode.
 * Enabled by default in `--demo` or when `?demoFeed=1` is passed; set `?demoFeed=0` to hide.
 *
 * @param {{ query?: Record<string, string> }} [options]
 */
export function getDemoFeeds({ query = {} } = {}) {
  if (String(query?.demoFeed || '') === '0') {
    return { enabled: false, feeds: [], demoMode: true };
  }
  return {
    enabled: true,
    demoMode: true,
    feeds: [
      {
        id: 'demo-daily-focus',
        title: 'Daily Focus',
        ok: true,
        isFreshToday: true,
        badgeCount: 3,
        linkUrl: 'https://example.org/demo-focus',
        linkLabel: 'Board',
        items: [
          { title: 'Review v0.2.0 quota forecast & audit gates', status: 'ok' },
          { title: 'Run deterministic demo verification', status: 'ok' },
        ],
      },
    ],
  };
}

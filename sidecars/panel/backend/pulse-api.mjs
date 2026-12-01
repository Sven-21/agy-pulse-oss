/**
 * @fileoverview Strict Read-Only Loopback API (`/pulse/v1/*`) for AGY Pulse.
 *
 * Security & Contract Invariants:
 * - GET-only: any non-GET returns HTTP 405 with `Allow: GET`.
 * - Loopback-only: rejects non-loopback remote addresses and non-loopback Host headers with 403.
 * - Zero CORS headers: never emits `Access-Control-*`.
 * - Strict field allowlist projection for every schema (`health`, `quota`, `sessions`, `workers`).
 * - Zero prompt/conversation text exposure on `/pulse/v1/sessions`.
 * - NEVER exposes external local feeds or overlay filesystem paths on `/pulse/v1/*`.
 * - Supports generic alias prefixes from `local/profile.json` (`apiAliases`) including `swarm-watch` -> `workers`.
 */

import { basename } from 'node:path';
import {
  DEFAULT_QUOTA_THRESHOLDS,
  normalizeQuotaThresholds,
  resolveQuotaRedline,
  resolveTightestQuotaWindow,
} from '../shared/quota-thresholds.mjs';
import { parseIsoMs } from '../trajectory-metrics.mjs';

export const PULSE_API_HEADERS = Object.freeze({
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'X-Content-Type-Options': 'nosniff',
});

export const PULSE_HEALTH_KEYS = Object.freeze([
  'schema',
  'version',
  'status',
  'uptimeSec',
  'timestamp',
  'sources',
  'overlayActive',
]);

export const PULSE_HEALTH_SOURCE_KEYS = Object.freeze([
  'lsConnected',
  'cliSqliteAvailable',
  'catalogVersion',
  'catalogUpdatedAt',
  'demoMode',
]);

export const PULSE_QUOTA_KEYS = Object.freeze([
  'schema',
  'timestamp',
  'stale',
  'redline',
  'thresholds',
  'tightestPool',
  'burnRatePctPerHour',
  'etaHours',
  'forecast',
  'pools',
]);

export const PULSE_QUOTA_POOL_KEYS = Object.freeze([
  'poolKey',
  'poolLabel',
  'remainingPct',
  'usedPct',
  'resetTime',
  'weeklyRemainingPct',
  'weeklyUsedPct',
  'weeklyResetTime',
  'redline',
  'isAvailable',
]);

export const PULSE_SESSIONS_KEYS = Object.freeze([
  'schema',
  'timestamp',
  'since',
  'count',
  'sessions',
]);

export const PULSE_SESSION_ITEM_KEYS = Object.freeze([
  'id',
  'workspace',
  'client',
  'status',
  'isRunning',
  'updatedAt',
  'stepCount',
  'inputTokens',
  'cacheReadTokens',
  'outputTokens',
  'totalTokens',
  'estimatedCostUsd',
  'model',
  'anomalyCodes',
]);

export const PULSE_WORKERS_KEYS = Object.freeze([
  'schema',
  'timestamp',
  'activeCount',
  'alertCount',
  'workers',
]);

export const PULSE_WORKER_ITEM_KEYS = Object.freeze([
  'id',
  'parentSessionId',
  'role',
  'kind',
  'status',
  'isRunning',
  'stepCount',
  'estimatedCostUsd',
  'durationSec',
  'idleSec',
  'alerts',
]);

const WORKER_STEP_SPIKE_THRESHOLD = 25;
const WORKER_STALLED_IDLE_SEC = 180;
const PROCESS_BOOT_MS = Date.now();

const RESOURCE_ALIAS_MAP = Object.freeze({
  health: 'health',
  quota: 'quota',
  sessions: 'sessions',
  workers: 'workers',
  'swarm-watch': 'workers',
});

export function isLoopbackRemoteAddr(remoteAddr) {
  const addr = String(remoteAddr || '').trim().toLowerCase();
  if (!addr) return true;
  if (addr === '127.0.0.1' || addr === '::1' || addr === '0:0:0:0:0:0:0:1') return true;
  if (addr.startsWith('::ffff:')) {
    return /^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(
      addr.slice(7)
    );
  }
  return /^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(
    addr
  );
}

/**
 * Resolves `/pulse/v1/<resource>` or configured `apiAliases` prefix `<alias>/<resource>`.
 *
 * @param {string} pathname
 * @param {string[]} [apiAliases=[]]
 * @returns {{ matched: boolean, resource: 'health'|'quota'|'sessions'|'workers'|null, aliasUsed: string|null }}
 */
export function resolvePulseApiRoute(pathname, apiAliases = []) {
  const cleanPath = String(pathname || '').replace(/\/+$/, '');
  const prefixes = ['/pulse/v1', ...(Array.isArray(apiAliases) ? apiAliases : [])];
  for (const rawPrefix of prefixes) {
    const prefix = String(rawPrefix || '').trim().replace(/\/+$/, '');
    if (!prefix || !prefix.startsWith('/')) continue;
    if (!cleanPath.startsWith(`${prefix}/`)) continue;
    const tail = cleanPath.slice(prefix.length + 1);
    if (tail.includes('/')) continue;
    const mapped = RESOURCE_ALIAS_MAP[tail];
    if (mapped) {
      return {
        matched: true,
        resource: mapped,
        aliasUsed: prefix === '/pulse/v1' ? null : prefix,
      };
    }
  }
  return { matched: false, resource: null, aliasUsed: null };
}

function pickAllowlisted(obj, allowedKeys) {
  const out = {};
  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      out[key] = obj[key];
    }
  }
  return out;
}

function safeWorkspaceName(rawWorkspace) {
  const s = String(rawWorkspace || '').trim();
  if (!s) return null;
  // Strip any absolute path components so /pulse/v1/sessions never leaks full home paths
  const cleaned = s.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = basename(cleaned);
  return base || null;
}

function numOrNull(val, decimals = null) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return decimals === null ? n : +n.toFixed(decimals);
}

export function projectPulseHealth({
  version = '0.2.0',
  telemetry = null,
  overlayActive = false,
  demoMode = false,
  nowMs = Date.now(),
} = {}) {
  const sources = pickAllowlisted(
    {
      lsConnected: Boolean(telemetry?.lsConnected ?? telemetry?.quotas?.meta?.hasOfficialData),
      cliSqliteAvailable: Boolean(telemetry?.sources?.cliSqliteAvailable ?? telemetry?.cliStatusLine?.installed),
      catalogVersion: String(telemetry?.cloudStatus?.catalogVersion || 'bundled'),
      catalogUpdatedAt: telemetry?.cloudStatus?.catalogUpdatedAt || null,
      demoMode: Boolean(demoMode),
    },
    PULSE_HEALTH_SOURCE_KEYS
  );

  return pickAllowlisted(
    {
      schema: 'agy-pulse.health.v1',
      version: String(version || '0.2.0'),
      status: 'ok',
      uptimeSec: Math.max(0, Math.floor((nowMs - PROCESS_BOOT_MS) / 1000)),
      timestamp: new Date(nowMs).toISOString(),
      sources,
      overlayActive: Boolean(overlayActive),
    },
    PULSE_HEALTH_KEYS
  );
}

export function projectPulseQuota(telemetry, { nowMs = Date.now() } = {}) {
  const quotas = telemetry?.quotas || {};
  const thresholds = normalizeQuotaThresholds(quotas.thresholds || telemetry?.settings?.quotaThresholds || DEFAULT_QUOTA_THRESHOLDS);
  const rawPools = Array.isArray(quotas.pools) ? quotas.pools : [];
  const pools = rawPools.map((p) => {
    const rem5h = numOrNull(p?.remainingPct, 1);
    const remWk = numOrNull(p?.weeklyRemainingPct, 1);
    const poolMin =
      rem5h !== null && remWk !== null
        ? Math.min(rem5h, remWk)
        : rem5h !== null
          ? rem5h
          : remWk;
    return pickAllowlisted(
      {
        poolKey: String(p?.poolKey || p?.family || 'Unknown'),
        poolLabel: String(p?.poolLabel || p?.family || p?.poolKey || 'Unknown'),
        remainingPct: rem5h,
        usedPct: numOrNull(p?.usedPct, 1),
        resetTime: p?.resetTime || null,
        weeklyRemainingPct: remWk,
        weeklyUsedPct: numOrNull(p?.weeklyUsedPct, 1),
        weeklyResetTime: p?.weeklyResetTime || null,
        redline: resolveQuotaRedline(poolMin, thresholds),
        isAvailable: Boolean(p?.isAvailable !== false && (rem5h !== null || remWk !== null)),
      },
      PULSE_QUOTA_POOL_KEYS
    );
  });

  const tightestPool = quotas.tightestPool || resolveTightestQuotaWindow({ pools, weekly: quotas.weekly }, thresholds);
  const forecastObj = quotas.forecast || {
    status: 'insufficient_data',
    en: 'Observing burn rate...',
    zh: '消耗速率观测中...',
  };

  return pickAllowlisted(
    {
      schema: 'agy-pulse.quota.v1',
      timestamp: new Date(nowMs).toISOString(),
      stale: Boolean(quotas.meta?.isStale || !quotas.meta?.hasOfficialData),
      redline: tightestPool?.redline || quotas.redline || 'unknown',
      thresholds,
      tightestPool: tightestPool
        ? {
            poolKey: String(tightestPool.poolKey || 'Unknown'),
            poolLabel: String(tightestPool.poolLabel || tightestPool.poolKey || 'Unknown'),
            window: tightestPool.window === 'weekly' ? 'weekly' : '5h',
            remainingPct: numOrNull(tightestPool.remainingPct, 1),
            resetTime: tightestPool.resetTime || null,
            redline: tightestPool.redline || resolveQuotaRedline(tightestPool.remainingPct, thresholds),
          }
        : null,
      burnRatePctPerHour: numOrNull(quotas.burnRatePctPerHour, 2),
      etaHours: numOrNull(quotas.etaHours, 2),
      forecast: {
        status: String(forecastObj.status || 'insufficient_data'),
        en: String(forecastObj.en || 'Observing burn rate...'),
        zh: String(forecastObj.zh || '消耗速率观测中...'),
      },
      pools,
    },
    PULSE_QUOTA_KEYS
  );
}

export function projectPulseSessions(telemetry, { since = null, nowMs = Date.now() } = {}) {
  const sinceMs = since ? parseIsoMs(since) || (Number.isFinite(Number(since)) ? Number(since) : 0) : 0;
  const rawSessions = Array.isArray(telemetry?.conversations) ? telemetry.conversations : [];
  const activeConv = telemetry?.activeConversation || null;

  const sessions = [];
  for (const conv of rawSessions) {
    if (!conv || typeof conv !== 'object') continue;
    const id = String(conv.cascadeId || conv.id || '').trim();
    if (!id) continue;
    const updatedMs =
      Number(conv.lastModifiedMs || conv.updatedAtMs || 0) || parseIsoMs(conv.lastModifiedTime || conv.updatedAt);
    if (sinceMs > 0 && updatedMs > 0 && updatedMs < sinceMs) continue;

    const isActive = activeConv && activeConv.cascadeId === id;
    const anomalyCodes = [];
    const rawSteps = isActive && Array.isArray(activeConv.recentSteps) ? activeConv.recentSteps : [];
    const seenCodes = new Set();
    for (const st of rawSteps) {
      const kind = st?.anomaly?.primaryKind;
      if (kind && !seenCodes.has(kind)) {
        seenCodes.add(kind);
        anomalyCodes.push(String(kind));
      }
    }
    if (Array.isArray(conv.anomalyCodes)) {
      for (const code of conv.anomalyCodes) {
        const clean = String(code || '').trim();
        if (clean && !seenCodes.has(clean)) {
          seenCodes.add(clean);
          anomalyCodes.push(clean);
        }
      }
    }

    const inTok = Math.max(0, Number(conv.inputTokens ?? (isActive ? activeConv.inputTokens : 0) ?? 0));
    const cacheTok = Math.max(0, Number(conv.cacheReadTokens ?? (isActive ? activeConv.cacheReadTokens : 0) ?? 0));
    const outTok = Math.max(0, Number(conv.outputTokens ?? (isActive ? activeConv.outputTokens : 0) ?? 0));
    const totalTok = Math.max(
      0,
      Number(conv.totalTokens ?? (isActive ? activeConv.totalTokens : inTok + cacheTok + outTok) ?? 0)
    );
    const estCost = numOrNull(
      conv.costUsd ?? conv.sessionCostUsd ?? (isActive ? activeConv.sessionCostUsd : null),
      4
    );

    sessions.push(
      pickAllowlisted(
        {
          id,
          workspace: safeWorkspaceName(conv.workspaceName || conv.workspacePath || conv.workspace),
          client: String(conv.sourceClient || conv.client || 'unknown'),
          status: String(conv.status || (conv.isRunning ? 'running' : 'idle')),
          isRunning: Boolean(conv.isRunning),
          updatedAt: updatedMs > 0 ? new Date(updatedMs).toISOString() : null,
          stepCount: Math.max(0, Number(conv.totalStepCount ?? conv.stepCount ?? 0)),
          inputTokens: inTok,
          cacheReadTokens: cacheTok,
          outputTokens: outTok,
          totalTokens: totalTok,
          estimatedCostUsd: estCost,
          model: String(
            conv.activeModelShort || conv.modelShort || (isActive ? activeConv.activeModelShort : '') || 'unknown'
          ),
          anomalyCodes,
        },
        PULSE_SESSION_ITEM_KEYS
      )
    );
  }

  return pickAllowlisted(
    {
      schema: 'agy-pulse.sessions.v1',
      timestamp: new Date(nowMs).toISOString(),
      since: sinceMs > 0 ? new Date(sinceMs).toISOString() : null,
      count: sessions.length,
      sessions,
    },
    PULSE_SESSIONS_KEYS
  );
}

export function projectPulseWorkers(telemetry, { nowMs = Date.now() } = {}) {
  const activeConv = telemetry?.activeConversation || {};
  const parentId = String(activeConv.cascadeId || '');
  const agents = Array.isArray(activeConv.agents) ? activeConv.agents : [];
  const runningConvs = Array.isArray(telemetry?.runningConversations) ? telemetry.runningConversations : [];

  const workers = [];
  const seenIds = new Set();

  for (const agent of agents) {
    if (!agent || typeof agent !== 'object') continue;
    const isMain = agent.isMain === true || agent.agentId === 'main';
    if (isMain) continue;
    const id = String(agent.agentCascadeId || agent.agentId || '').trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const stepCount = Math.max(0, Number(agent.stepCount || 0));
    const isRunning = Boolean(agent.isRunning);
    const status = String(
      agent.swarmKilled
        ? 'killed'
        : isRunning
          ? agent.liveActivity?.phase || 'running'
          : 'idle'
    );
    const lastStepTs = Number(agent.lastModifiedMs || agent.liveActivity?.updatedAtMs || 0);
    const firstStepTs = Number(agent.startedAtMs || 0);
    const durationSec =
      firstStepTs > 0 && lastStepTs >= firstStepTs
        ? Math.round((lastStepTs - firstStepTs) / 1000)
        : numOrNull(agent.totalDurationSec, 1);
    const idleSec = lastStepTs > 0 ? Math.max(0, Math.round((nowMs - lastStepTs) / 1000)) : null;

    const alerts = [];
    if (stepCount >= WORKER_STEP_SPIKE_THRESHOLD) alerts.push('step_spike');
    if (isRunning && idleSec !== null && idleSec >= WORKER_STALLED_IDLE_SEC) alerts.push('stalled');

    workers.push(
      pickAllowlisted(
        {
          id,
          parentSessionId: parentId || null,
          role: String(agent.agentCustomRole || agent.agentRole || agent.agentLabel || agent.agentBadge || 'worker'),
          kind: String(agent.agentKind || 'subagent'),
          status,
          isRunning,
          stepCount,
          estimatedCostUsd: numOrNull(agent.sessionCostUsd ?? agent.costUsd, 4),
          durationSec,
          idleSec,
          alerts,
        },
        PULSE_WORKER_ITEM_KEYS
      )
    );
  }

  for (const rc of runningConvs) {
    if (!rc || typeof rc !== 'object') continue;
    const nestedSubs = Array.isArray(rc.subagents) ? rc.subagents : [];
    for (const sub of nestedSubs) {
      if (!sub || typeof sub !== 'object') continue;
      const id = String(sub.cascadeId || sub.agentCascadeId || sub.agentId || '').trim();
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);

      const stepCount = Math.max(0, Number(sub.stepCount || 0));
      const isRunning = Boolean(sub.isRunning !== false);
      const lastTs = Number(sub.lastActivityMs || sub.lastModifiedMs || sub.liveActivity?.updatedAtMs || 0);
      const idleSec = lastTs > 0 ? Math.max(0, Math.round((nowMs - lastTs) / 1000)) : null;
      const alerts = [];
      if (stepCount >= WORKER_STEP_SPIKE_THRESHOLD) alerts.push('step_spike');
      if (isRunning && idleSec !== null && idleSec >= WORKER_STALLED_IDLE_SEC) alerts.push('stalled');

      workers.push(
        pickAllowlisted(
          {
            id,
            parentSessionId: String(rc.cascadeId || '') || null,
            role: String(sub.customRole || sub.agentCustomRole || sub.agentRole || sub.agentBadge || 'subagent'),
            kind: String(sub.agentKind || 'subagent'),
            status: sub.swarmKilled ? 'killed' : isRunning ? (sub.liveActivity?.phase || 'running') : 'idle',
            isRunning,
            stepCount,
            estimatedCostUsd: numOrNull(sub.sessionCostUsd ?? sub.costUsd, 4),
            durationSec: numOrNull(sub.totalDurationSec, 1),
            idleSec,
            alerts,
          },
          PULSE_WORKER_ITEM_KEYS
        )
      );
    }

    if (!rc.isSubagent && !rc.parentConversationId) continue;
    const id = String(rc.cascadeId || '').trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const stepCount = Math.max(0, Number(rc.stepCount || 0));
    const isRunning = Boolean(rc.isRunning !== false);
    const lastTs = Number(rc.lastModifiedMs || 0);
    const idleSec = lastTs > 0 ? Math.max(0, Math.round((nowMs - lastTs) / 1000)) : null;
    const alerts = [];
    if (stepCount >= WORKER_STEP_SPIKE_THRESHOLD) alerts.push('step_spike');
    if (isRunning && idleSec !== null && idleSec >= WORKER_STALLED_IDLE_SEC) alerts.push('stalled');

    workers.push(
      pickAllowlisted(
        {
          id,
          parentSessionId: String(rc.parentConversationId || '') || null,
          role: String(rc.agentCustomRole || rc.agentBadge || 'subagent'),
          kind: String(rc.agentKind || 'subagent'),
          status: isRunning ? 'running' : 'idle',
          isRunning,
          stepCount,
          estimatedCostUsd: numOrNull(rc.sessionCostUsd ?? rc.costUsd, 4),
          durationSec: null,
          idleSec,
          alerts,
        },
        PULSE_WORKER_ITEM_KEYS
      )
    );
  }

  const activeCount = workers.filter((w) => w.isRunning).length;
  const alertCount = workers.filter((w) => w.alerts.length > 0).length;

  return pickAllowlisted(
    {
      schema: 'agy-pulse.workers.v1',
      timestamp: new Date(nowMs).toISOString(),
      activeCount,
      alertCount,
      workers,
    },
    PULSE_WORKERS_KEYS
  );
}

/**
 * Executes a read-only `/pulse/v1/*` request with strict security enforcement.
 */
export async function handlePulseApiRequest({
  pathname,
  method = 'GET',
  query = {},
  remoteAddress = '127.0.0.1',
  apiAliases = [],
  getTelemetry,
  version = '0.2.0',
  overlayActive = false,
  demoMode = false,
  nowMs = Date.now(),
}) {
  const route = resolvePulseApiRoute(pathname, apiAliases);
  if (!route.matched) {
    return null;
  }

  if (!isLoopbackRemoteAddr(remoteAddress)) {
    return {
      status: 403,
      contentType: 'application/json; charset=utf-8',
      headers: { ...PULSE_API_HEADERS },
      body: JSON.stringify({ error: 'Loopback access only' }),
    };
  }

  const upperMethod = String(method || 'GET').toUpperCase();
  if (upperMethod !== 'GET') {
    return {
      status: 405,
      contentType: 'application/json; charset=utf-8',
      headers: { ...PULSE_API_HEADERS, Allow: 'GET' },
      body: JSON.stringify({ error: 'Method not allowed; /pulse/v1/* is strictly read-only (GET)' }),
    };
  }

  const telemetry = typeof getTelemetry === 'function' ? await getTelemetry() : null;
  let payload;
  if (route.resource === 'health') {
    payload = projectPulseHealth({ version, telemetry, overlayActive, demoMode, nowMs });
  } else if (route.resource === 'quota') {
    payload = projectPulseQuota(telemetry, { nowMs });
  } else if (route.resource === 'sessions') {
    payload = projectPulseSessions(telemetry, { since: query?.since || null, nowMs });
  } else {
    payload = projectPulseWorkers(telemetry, { nowMs });
  }

  return {
    status: 200,
    contentType: 'application/json; charset=utf-8',
    headers: { ...PULSE_API_HEADERS },
    body: JSON.stringify(payload),
  };
}

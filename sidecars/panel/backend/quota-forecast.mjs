/**
 * @fileoverview Single-computation quota burn-rate, depletion ETA, and 1-sentence budget forecast.
 *
 * Consumes `account-quota-history.mjs` time-series points `[tsMs, rem5h, remWeekly]`
 * alongside current pool remaining % and official reset timestamp so UI `BudgetWidget`
 * and `GET /pulse/v1/quota` always report identical numbers.
 */

import { parseIsoMs } from '../trajectory-metrics.mjs';

const MIN_BURN_OBSERVATION_MS = 10 * 60 * 1000; // >= 10 minutes span for stable burn slope
const MAX_BURN_LOOKBACK_MS = 4 * 3600 * 1000; // last 4 hours of active 5h window
const MIN_MEANINGFUL_BURN_PCT_PER_HOUR = 0.5;

function formatDurationCompact(hours, locale = 'en-US') {
  const totalMin = Math.max(1, Math.round(hours * 60));
  const isZh = String(locale || '').toLowerCase().startsWith('zh');
  if (totalMin < 60) {
    return isZh ? `${totalMin} 分钟` : `${totalMin}m`;
  }
  const h = hours >= 10 ? Math.round(hours) : +hours.toFixed(1);
  return isZh ? `${h} 小时` : `${h}h`;
}

function formatLeadTimeCompact(hours, locale = 'en-US') {
  const totalMin = Math.max(1, Math.round(hours * 60));
  const isZh = String(locale || '').toLowerCase().startsWith('zh');
  if (totalMin < 60) {
    return isZh ? `${totalMin} 分钟` : `${totalMin}m`;
  }
  const wholeH = Math.floor(totalMin / 60);
  const remM = totalMin % 60;
  if (remM === 0) {
    return isZh ? `${wholeH} 小时` : `${wholeH}h`;
  }
  return isZh ? `${wholeH} 小时 ${remM} 分` : `${wholeH}h ${remM}m`;
}

/**
 * Estimates burn rate (% per hour) from collinear-compressed history points for a pool window.
 *
 * @param {Array<[number, number|null, number|null]>} points
 * @param {'5h'|'weekly'} windowKind
 * @param {number} [nowMs=Date.now()]
 * @returns {number|null}
 */
export function estimatePoolBurnRatePctPerHour(points, windowKind = '5h', nowMs = Date.now()) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const valIdx = windowKind === 'weekly' ? 2 : 1;
  const lookbackMs = windowKind === 'weekly' ? 24 * 3600 * 1000 : MAX_BURN_LOOKBACK_MS;
  const cutoffMs = nowMs - lookbackMs;

  // Filter valid samples within lookback and stop at the most recent quota reset (upward jump >= 5%)
  const recent = [];
  for (let i = points.length - 1; i >= 0; i--) {
    const pt = points[i];
    if (!Array.isArray(pt)) continue;
    const ts = Number(pt[0]);
    const val = pt[valIdx];
    if (!Number.isFinite(ts) || val === null || val === undefined || !Number.isFinite(Number(val))) {
      continue;
    }
    const numVal = Number(val);
    if (recent.length > 0) {
      const newer = recent[recent.length - 1];
      // If remaining % jumped up significantly between older -> newer, a reset happened; stop here
      if (newer.val - numVal >= 5) {
        break;
      }
    }
    recent.push({ ts, val: numVal });
    if (ts < cutoffMs && recent.length >= 2) break;
  }

  if (recent.length < 2) return null;
  recent.reverse();
  const first = recent[0];
  const last = recent[recent.length - 1];
  const elapsedMs = last.ts - first.ts;
  if (elapsedMs < MIN_BURN_OBSERVATION_MS) return null;

  const dropPct = first.val - last.val;
  if (dropPct <= 0) return 0;
  const ratePerHour = dropPct / (elapsedMs / 3600_000);
  return Number.isFinite(ratePerHour) ? +ratePerHour.toFixed(2) : null;
}

/**
 * Computes burn rate, depletion ETA, and structured bilingual 1-sentence forecast
 * for the tightest quota window.
 *
 * @param {{
 *   tightestPool?: { poolKey?: string, poolLabel?: string, window?: '5h'|'weekly', remainingPct?: number|null, resetTime?: string|null } | null,
 *   historyPoints?: Array<[number, number|null, number|null]> | null,
 *   burnRateOverride?: number | null,
 *   nowMs?: number
 * }} params
 */
export function computeQuotaBurnForecast({
  tightestPool = null,
  historyPoints = null,
  burnRateOverride = null,
  nowMs = Date.now(),
} = {}) {
  const makeInsufficient = () => ({
    burnRatePctPerHour: null,
    etaHours: null,
    forecast: {
      status: 'insufficient_data',
      en: 'Observing burn rate...',
      zh: '消耗速率观测中...',
    },
  });

  if (!tightestPool || tightestPool.remainingPct === null || tightestPool.remainingPct === undefined) {
    return makeInsufficient();
  }
  const remPct = Number(tightestPool.remainingPct);
  if (!Number.isFinite(remPct)) {
    return makeInsufficient();
  }

  const windowKind = tightestPool.window === 'weekly' ? 'weekly' : '5h';
  const burnRate =
    burnRateOverride !== null && burnRateOverride !== undefined && Number.isFinite(Number(burnRateOverride))
      ? Math.max(0, +Number(burnRateOverride).toFixed(2))
      : estimatePoolBurnRatePctPerHour(historyPoints, windowKind, nowMs);

  if (burnRate === null) {
    return makeInsufficient();
  }

  const resetMs = parseIsoMs(tightestPool.resetTime);
  const hoursToReset = resetMs > nowMs ? (resetMs - nowMs) / 3600_000 : null;

  if (remPct <= 0) {
    return {
      burnRatePctPerHour: burnRate,
      etaHours: 0,
      forecast: {
        status: 'depletes_before_reset',
        en:
          hoursToReset != null
            ? `Depleted (${formatLeadTimeCompact(hoursToReset, 'en-US')} until reset)`
            : 'Quota depleted',
        zh:
          hoursToReset != null
            ? `额度已见底（距重置还有 ${formatLeadTimeCompact(hoursToReset, 'zh-CN')}）`
            : '额度已见底',
      },
    };
  }

  if (burnRate < MIN_MEANINGFUL_BURN_PCT_PER_HOUR) {
    return {
      burnRatePctPerHour: burnRate,
      etaHours: null,
      forecast: {
        status: 'safe_until_reset',
        en: 'Safe until reset at current pace',
        zh: '按当前速率重置前够用',
      },
    };
  }

  const etaHours = +(remPct / burnRate).toFixed(2);
  if (hoursToReset !== null && etaHours < hoursToReset) {
    const beforeResetHours = Math.max(1 / 60, hoursToReset - etaHours);
    const etaEn = formatDurationCompact(etaHours, 'en-US');
    const beforeEn = formatLeadTimeCompact(beforeResetHours, 'en-US');
    const etaZh = formatDurationCompact(etaHours, 'zh-CN');
    const beforeZh = formatLeadTimeCompact(beforeResetHours, 'zh-CN');
    return {
      burnRatePctPerHour: burnRate,
      etaHours,
      forecast: {
        status: 'depletes_before_reset',
        en: `Depletes in ~${etaEn} (${beforeEn} before reset)`,
        zh: `约 ${etaZh}后见底，比重置早 ${beforeZh}`,
      },
    };
  }

  return {
    burnRatePctPerHour: burnRate,
    etaHours,
    forecast: {
      status: 'safe_until_reset',
      en: 'Safe until reset at current pace',
      zh: '按当前速率重置前够用',
    },
  };
}

/**
 * @fileoverview Single Source of Truth for AGY Pulse quota thresholds and redline classification.
 *
 * All surfaces (telemetry-builder, /pulse/v1/quota, BudgetWidget, metricRegistry,
 * cli-statusline) unify on Remaining % using this sole module.
 */

export const DEFAULT_QUOTA_THRESHOLDS = Object.freeze({
  warnRemainingPct: 30,
  criticalRemainingPct: 15,
});

/**
 * Normalizes custom quota remaining-% thresholds while preserving the invariant
 * `0 <= criticalRemainingPct < warnRemainingPct <= 100`.
 *
 * @param {unknown} raw
 * @returns {{ warnRemainingPct: number, criticalRemainingPct: number }}
 */
export function normalizeQuotaThresholds(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_QUOTA_THRESHOLDS };
  }
  const warnRaw = Number(raw.warnRemainingPct);
  const critRaw = Number(raw.criticalRemainingPct);
  const warn =
    Number.isFinite(warnRaw) && warnRaw > 1 && warnRaw <= 100
      ? Math.round(warnRaw)
      : DEFAULT_QUOTA_THRESHOLDS.warnRemainingPct;
  const crit =
    Number.isFinite(critRaw) && critRaw >= 0 && critRaw < warn
      ? Math.round(critRaw)
      : Math.min(DEFAULT_QUOTA_THRESHOLDS.criticalRemainingPct, warn - 1);
  return {
    warnRemainingPct: warn,
    criticalRemainingPct: Math.max(0, crit),
  };
}

/**
 * Classifies a remaining-percentage reading into a unified redline status.
 *
 * @param {number|null|undefined} remainingPct
 * @param {{ warnRemainingPct?: number, criticalRemainingPct?: number }} [thresholds]
 * @returns {'ok' | 'warn' | 'critical' | 'unknown'}
 */
export function resolveQuotaRedline(remainingPct, thresholds = DEFAULT_QUOTA_THRESHOLDS) {
  if (remainingPct === null || remainingPct === undefined || remainingPct === '') {
    return 'unknown';
  }
  const pct = Number(remainingPct);
  if (!Number.isFinite(pct)) {
    return 'unknown';
  }
  const norm = normalizeQuotaThresholds(thresholds);
  const clamped = Math.max(0, Math.min(100, pct));
  if (clamped <= norm.criticalRemainingPct) return 'critical';
  if (clamped <= norm.warnRemainingPct) return 'warn';
  return 'ok';
}

/**
 * Maps a remaining-percentage reading to the shared UI CSS tone class.
 *
 * @param {number|null|undefined} remainingPct
 * @param {{ warnRemainingPct?: number, criticalRemainingPct?: number }} [thresholds]
 * @returns {'' | 'tone-warn' | 'tone-danger'}
 */
export function resolveQuotaToneClass(remainingPct, thresholds = DEFAULT_QUOTA_THRESHOLDS) {
  const redline = resolveQuotaRedline(remainingPct, thresholds);
  if (redline === 'critical') return 'tone-danger';
  if (redline === 'warn') return 'tone-warn';
  return '';
}

/**
 * Finds the tightest (lowest remaining %) window across all available quota pools.
 *
 * @param {object|null|undefined} quotas
 * @param {{ warnRemainingPct?: number, criticalRemainingPct?: number }} [thresholds]
 * @returns {{
 *   poolKey: string,
 *   poolLabel: string,
 *   window: '5h' | 'weekly',
 *   remainingPct: number,
 *   resetTime: string | null,
 *   redline: 'ok' | 'warn' | 'critical' | 'unknown'
 * } | null}
 */
export function resolveTightestQuotaWindow(quotas, thresholds = DEFAULT_QUOTA_THRESHOLDS) {
  if (!quotas || typeof quotas !== 'object') return null;
  const candidates = [];
  const pools = Array.isArray(quotas.pools) ? quotas.pools : [];
  for (const pool of pools) {
    if (!pool || typeof pool !== 'object') continue;
    const poolKey = String(pool.poolKey || pool.family || pool.poolLabel || 'Unknown');
    const poolLabel = String(pool.poolLabel || pool.family || poolKey);
    if (pool.remainingPct !== null && pool.remainingPct !== undefined) {
      const rem = Number(pool.remainingPct);
      if (Number.isFinite(rem)) {
        candidates.push({
          poolKey,
          poolLabel,
          window: '5h',
          remainingPct: Math.max(0, Math.min(100, +rem.toFixed(1))),
          resetTime: pool.resetTime || null,
        });
      }
    }
    if (pool.weeklyRemainingPct !== null && pool.weeklyRemainingPct !== undefined) {
      const rem = Number(pool.weeklyRemainingPct);
      if (Number.isFinite(rem)) {
        candidates.push({
          poolKey,
          poolLabel,
          window: 'weekly',
          remainingPct: Math.max(0, Math.min(100, +rem.toFixed(1))),
          resetTime: pool.weeklyResetTime || null,
        });
      }
    }
  }
  if (candidates.length === 0 && quotas.weekly?.remainingPct != null) {
    const rem = Number(quotas.weekly.remainingPct);
    if (Number.isFinite(rem)) {
      const poolKey = String(quotas.weekly.poolFamily || 'Weekly');
      candidates.push({
        poolKey,
        poolLabel: poolKey,
        window: 'weekly',
        remainingPct: Math.max(0, Math.min(100, +rem.toFixed(1))),
        resetTime: quotas.weekly.resetTime || null,
      });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.remainingPct - b.remainingPct);
  const tightest = candidates[0];
  return {
    ...tightest,
    redline: resolveQuotaRedline(tightest.remainingPct, thresholds),
  };
}

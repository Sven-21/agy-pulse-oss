// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview 偏好设置便携 JSON 备份及恢复工具 (`settingsBackup.js`).
 * 通过单一声明式字段描述符表同时驱动导出与导入归一化。
 */

import { normalizeQuotaThresholds } from '../../shared/quota-thresholds.mjs';
import {
  normalizeCliStatusLineSlots,
  normalizeContextAgentMode,
  normalizeDensity,
  normalizeExperimentalQuotaReservation,
  normalizeFontScale,
  normalizeLanguageSetting,
  normalizeModelDisplayMode,
  normalizeOrchestratorIdMode,
  normalizeOverviewMetrics,
  normalizeOverviewModules,
  normalizePanelZoom,
  normalizeStandalonePort,
  normalizeStepTableColumns,
  normalizeStepTokenComboFormat,
  normalizeThemeAccent,
  normalizeTopbarCapsuleSlots,
  normalizeWeeklyLimitMode,
} from '../../shared/settings-normalization.mjs';

const SETTINGS_BACKUP_SCHEMA = 'agy-pulse.settings';
const LEGACY_SETTINGS_BACKUP_SCHEMA = 'antigravity-usage-monitor.settings';
const MAX_SETTINGS_IMPORT_BYTES = 128 * 1024;

function sanitizePositiveBudgetNum(val) {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function triggerBlobDownload(
  filename,
  blobPart,
  mimeType = 'application/octet-stream'
) {
  try {
    if (
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function' ||
      typeof document === 'undefined'
    ) {
      return false;
    }
    const blob = new Blob([blobPart], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.setAttribute('href', url);
    a.setAttribute('download', String(filename || 'export.dat'));
    a.style.display = 'none';
    document.body?.appendChild?.(a);
    a.click?.();
    a.remove?.();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }, 1000);
    return true;
  } catch {
    return false;
  }
}

export function triggerTextFileDownload(
  filename,
  content,
  mimeType = 'application/json;charset=utf-8'
) {
  return triggerBlobDownload(
    String(filename || 'export.json'),
    String(content ?? ''),
    mimeType
  );
}

const normField = (key, normalizeFn) => ({
  exportTo: (src, out) => {
    out[key] = normalizeFn(src[key]);
  },
  importTo: (src, hasKey, patch) => {
    if (hasKey(key)) patch[key] = normalizeFn(src[key]);
  },
});

const boolField = (key, defaultVal) => ({
  exportTo: (src, out) => {
    out[key] = defaultVal ? src[key] !== false : src[key] === true;
  },
  importTo: (src, hasKey, patch) => {
    if (hasKey(key) && typeof src[key] === 'boolean') patch[key] = src[key];
  },
});

const arrayField = (key, normalizeFn) => ({
  exportTo: (src, out) => {
    out[key] = normalizeFn(src[key]);
  },
  importTo: (src, hasKey, patch) => {
    if (hasKey(key) && Array.isArray(src[key])) patch[key] = normalizeFn(src[key]);
  },
});

const positiveBudgetField = (key, fallbackVal) => ({
  exportTo: (src, out) => {
    out[key] = sanitizePositiveBudgetNum(src[key]) ?? fallbackVal;
  },
  importTo: (src, hasKey, patch) => {
    if (hasKey(key)) {
      const num = sanitizePositiveBudgetNum(src[key]);
      if (num !== null) patch[key] = num;
    }
  },
});

const PORTABLE_SETTING_DESCRIPTORS = Object.freeze([
  normField('language', normalizeLanguageSetting),
  normField('themeAccent', normalizeThemeAccent),
  normField('fontScale', normalizeFontScale),
  normField('panelZoom', normalizePanelZoom),
  normField('density', normalizeDensity),
  normField('quotaThresholds', normalizeQuotaThresholds),
  normField('weeklyLimitMode', normalizeWeeklyLimitMode),
  positiveBudgetField('weeklyTokenBudget', 150000000),
  positiveBudgetField('weeklyCostBudget', 100),
  {
    exportTo: (src, out) => {
      const mode = normalizeModelDisplayMode(src.modelDisplayMode, src.showUpstreamModel);
      out.modelDisplayMode = mode;
      out.showUpstreamModel = mode !== 'short';
    },
    importTo: (src, hasKey, patch) => {
      if (hasKey('modelDisplayMode') || hasKey('showUpstreamModel')) {
        const mode = normalizeModelDisplayMode(src.modelDisplayMode, src.showUpstreamModel);
        patch.modelDisplayMode = mode;
        patch.showUpstreamModel = mode !== 'short';
      }
    },
  },
  normField('orchestratorIdMode', normalizeOrchestratorIdMode),
  boolField('enableCliStatusLine', true),
  normField('cliStatusLineSlots', normalizeCliStatusLineSlots),
  normField('standalonePort', normalizeStandalonePort),
  boolField('showTopbarMultiSession', true),
  normField('contextAgentMode', normalizeContextAgentMode),
  arrayField('topbarCapsuleSlots', normalizeTopbarCapsuleSlots),
  arrayField('overviewModules', normalizeOverviewModules),
  arrayField('overviewMetrics', normalizeOverviewMetrics),
  boolField('showStepTurnRail', false),
  boolField('showStepAgentBadge', true),
  boolField('showStepSpeedColor', false),
  boolField('showStepFilterToolbar', false),
  normField('stepTokenComboFormat', normalizeStepTokenComboFormat),
  arrayField('stepTableColumns', normalizeStepTableColumns),
  normField('experimentalQuotaReservation', normalizeExperimentalQuotaReservation),
]);

export function buildExportableSettingsJson(settings = {}) {
  const src = settings && typeof settings === 'object' ? settings : {};
  const outSettings = {};
  for (const desc of PORTABLE_SETTING_DESCRIPTORS) {
    desc.exportTo(src, outSettings);
  }
  const payload = {
    schema: SETTINGS_BACKUP_SCHEMA,
    version: 2,
    exportedAt: new Date().toISOString(),
    settings: outSettings,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function parseImportedSettingsJson(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim() || rawText.length > MAX_SETTINGS_IMPORT_BYTES) {
    return { ok: false, errorCode: 'invalid_json' };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, errorCode: 'invalid_json' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, errorCode: 'invalid_json' };
  }

  const hasWrappedSettings =
    parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings);
  if (
    parsed.schema !== undefined &&
    parsed.schema !== SETTINGS_BACKUP_SCHEMA &&
    parsed.schema !== LEGACY_SETTINGS_BACKUP_SCHEMA
  ) {
    return { ok: false, errorCode: 'invalid_schema' };
  }
  const src = hasWrappedSettings ? parsed.settings : parsed;
  const hasKey = (k) => Object.prototype.hasOwnProperty.call(src, k);
  const patch = {};

  for (const desc of PORTABLE_SETTING_DESCRIPTORS) {
    desc.importTo(src, hasKey, patch);
  }

  const appliedCount = Object.keys(patch).length;
  if (appliedCount === 0) {
    return { ok: false, errorCode: 'empty_patch' };
  }
  return { ok: true, patch, appliedCount };
}

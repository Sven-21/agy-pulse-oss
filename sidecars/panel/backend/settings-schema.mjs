// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview 用户偏好设置完整 Schema、默认对象工厂与三层配置优先级合并器
 * (`Core Defaults < local/profile.json < UI settings.json`)。
 *
 * 所有跨端通用枚举与单项纯函数归一化规则统一源自 `../shared/settings-normalization.mjs`。
 */

import {
  DEFAULT_QUOTA_THRESHOLDS,
  normalizeQuotaThresholds,
} from '../shared/quota-thresholds.mjs';
import {
  CLI_STATUSLINE_PRESETS,
  CONTEXT_AGENT_MODES,
  DEFAULT_CLI_STATUSLINE_SLOTS,
  DEFAULT_CONTEXT_AGENT_MODE,
  DEFAULT_OVERVIEW_METRICS,
  DEFAULT_OVERVIEW_MODULES,
  DEFAULT_PANEL_DENSITY,
  DEFAULT_PANEL_ZOOM,
  DEFAULT_STEP_TABLE_COLUMNS,
  DEFAULT_STEP_TOKEN_COMBO_FORMAT,
  DEFAULT_TOPBAR_SLOTS,
  FONT_SCALE_KEYS,
  MAX_CLI_STATUSLINE_SLOTS,
  MAX_TOPBAR_SLOTS,
  MIN_CLI_STATUSLINE_SLOTS,
  MIN_TOPBAR_SLOTS,
  OVERVIEW_METRIC_KEYS,
  OVERVIEW_MODULE_KEYS,
  PANEL_DENSITY_KEYS,
  PANEL_ZOOM_STEPS,
  SETTINGS_SCHEMA_VERSION,
  STEP_TABLE_COLUMN_KEYS,
  STEP_TOKEN_SEGMENT_ALIASES,
  SUPPORTED_LANGUAGES,
  THEME_ACCENT_KEYS,
  TOPBAR_SLOT_KEYS,
  isKnownLegacyOverviewDefault,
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
  parseStepTokenComboSegments,
  resolveEffectiveCliStatusLineSlots,
} from '../shared/settings-normalization.mjs';

export {
  CLI_STATUSLINE_PRESETS,
  CONTEXT_AGENT_MODES,
  DEFAULT_CLI_STATUSLINE_SLOTS,
  DEFAULT_CONTEXT_AGENT_MODE,
  DEFAULT_OVERVIEW_METRICS,
  DEFAULT_OVERVIEW_MODULES,
  DEFAULT_PANEL_DENSITY,
  DEFAULT_PANEL_ZOOM,
  DEFAULT_QUOTA_THRESHOLDS,
  DEFAULT_STEP_TABLE_COLUMNS,
  DEFAULT_STEP_TOKEN_COMBO_FORMAT,
  DEFAULT_TOPBAR_SLOTS,
  FONT_SCALE_KEYS,
  MAX_CLI_STATUSLINE_SLOTS,
  MAX_TOPBAR_SLOTS,
  MIN_CLI_STATUSLINE_SLOTS,
  MIN_TOPBAR_SLOTS,
  OVERVIEW_METRIC_KEYS,
  OVERVIEW_MODULE_KEYS,
  PANEL_DENSITY_KEYS,
  PANEL_ZOOM_STEPS,
  SETTINGS_SCHEMA_VERSION,
  STEP_TABLE_COLUMN_KEYS,
  STEP_TOKEN_SEGMENT_ALIASES,
  SUPPORTED_LANGUAGES,
  THEME_ACCENT_KEYS,
  TOPBAR_SLOT_KEYS,
  isKnownLegacyOverviewDefault,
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
  normalizeQuotaThresholds,
  normalizeStandalonePort,
  normalizeStepTableColumns,
  normalizeStepTokenComboFormat,
  normalizeThemeAccent,
  normalizeTopbarCapsuleSlots,
  normalizeWeeklyLimitMode,
  parseStepTokenComboSegments,
  resolveEffectiveCliStatusLineSlots,
};

function isSchemaPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function schemaSanitizePositiveNum(val, fallback) {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

export const DEFAULT_SETTINGS_SCHEMA = Object.freeze({
  settingsVersion: SETTINGS_SCHEMA_VERSION,
  language: 'auto',
  themeAccent: 'host',
  fontScale: 'md',
  panelZoom: DEFAULT_PANEL_ZOOM,
  density: DEFAULT_PANEL_DENSITY,
  quotaThresholds: DEFAULT_QUOTA_THRESHOLDS,
  weeklyTokenBudget: 150000000,
  weeklyCostBudget: 100,
  weeklyLimitMode: 'official',
  modelDisplayMode: 'short',
  showUpstreamModel: false,
  orchestratorIdMode: 'compact',
  enableCliStatusLine: true,
  cliStatusLineSlots: null,
  standalonePort: 0,
  showTopbarMultiSession: true,
  contextAgentMode: DEFAULT_CONTEXT_AGENT_MODE,
  topbarCapsuleSlots: DEFAULT_TOPBAR_SLOTS,
  overviewModules: DEFAULT_OVERVIEW_MODULES,
  overviewMetrics: DEFAULT_OVERVIEW_METRICS,
  showStepTurnRail: false,
  showStepAgentBadge: true,
  showStepSpeedColor: false,
  showStepFilterToolbar: false,
  stepTokenComboFormat: DEFAULT_STEP_TOKEN_COMBO_FORMAT,
  stepTableColumns: DEFAULT_STEP_TABLE_COLUMNS,
  experimentalQuotaReservation: true,
  layoutNoticeDismissed: false,
});

/**
 * 创建一份深拷贝的全新默认偏好设置对象（可选叠加上层 `local/profile.json` 基线）。
 *
 * @param {object} [profileOverlay]
 */
export function createDefaultSettingsObject(profileOverlay = null) {
  const base = {
    ...DEFAULT_SETTINGS_SCHEMA,
    quotaThresholds: { ...DEFAULT_QUOTA_THRESHOLDS },
    topbarCapsuleSlots: [...DEFAULT_TOPBAR_SLOTS],
    overviewModules: [...DEFAULT_OVERVIEW_MODULES],
    overviewMetrics: [...DEFAULT_OVERVIEW_METRICS],
    stepTableColumns: [...DEFAULT_STEP_TABLE_COLUMNS],
  };
  if (isSchemaPlainObject(profileOverlay)) {
    if (Array.isArray(profileOverlay.overviewModules)) {
      base.overviewModules = normalizeOverviewModules(profileOverlay.overviewModules);
    }
    if (Array.isArray(profileOverlay.overviewMetrics)) {
      base.overviewMetrics = normalizeOverviewMetrics(profileOverlay.overviewMetrics);
    }
    if (profileOverlay.panelZoom !== undefined) {
      base.panelZoom = normalizePanelZoom(profileOverlay.panelZoom);
    }
    if (profileOverlay.density !== undefined) {
      base.density = normalizeDensity(profileOverlay.density);
    }
    if (profileOverlay.quotaThresholds !== undefined) {
      base.quotaThresholds = normalizeQuotaThresholds(profileOverlay.quotaThresholds);
    }
    if (profileOverlay.standalonePort !== undefined) {
      base.standalonePort = normalizeStandalonePort(profileOverlay.standalonePort);
    }
  }
  return base;
}

/**
 * 将三层配置（`Core Defaults < local/profile.json < UI settings.json`）合并并执行 `settingsVersion: 2` 迁移。
 *
 * @param {unknown} rawInput
 * @param {object|null} [profileOverlay=null]
 */
export function normalizeFullSettings(rawInput, profileOverlay = null) {
  const safeRaw = isSchemaPlainObject(rawInput) ? rawInput : {};
  const safeProfile = isSchemaPlainObject(profileOverlay) ? profileOverlay : {};
  const hasSavedSettings = Object.keys(safeRaw).length > 0;
  const savedVersion = Number(safeRaw.settingsVersion || 1);

  const profileOverridesModules = Array.isArray(safeProfile.overviewModules);
  const rawHasModules = Array.isArray(safeRaw.overviewModules);

  let resolvedOverviewModules;
  let layoutPreservedNotice = false;
  if (rawHasModules) {
    if (savedVersion < SETTINGS_SCHEMA_VERSION) {
      if (!profileOverridesModules && isKnownLegacyOverviewDefault(safeRaw.overviewModules)) {
        // Legacy default layout -> smoothly upgrade to crisp v0.2 4-card default
        resolvedOverviewModules = [...DEFAULT_OVERVIEW_MODULES];
      } else {
        // Custom user layout -> preserve order/items and surface one-time dismissible notice
        resolvedOverviewModules = normalizeOverviewModules(safeRaw.overviewModules);
        layoutPreservedNotice = safeRaw.layoutNoticeDismissed !== true;
      }
    } else {
      resolvedOverviewModules = normalizeOverviewModules(safeRaw.overviewModules);
    }
  } else if (profileOverridesModules) {
    resolvedOverviewModules = normalizeOverviewModules(safeProfile.overviewModules);
  } else {
    resolvedOverviewModules = [...DEFAULT_OVERVIEW_MODULES];
  }

  const isLegacyDefaultMetrics = (arr) =>
    Array.isArray(arr) &&
    arr.length === 4 &&
    arr[0] === 'tps' &&
    arr[1] === 'ttft' &&
    arr[2] === 'avg_tps' &&
    arr[3] === 'step_cost';

  const resolvedOverviewMetrics = Array.isArray(safeRaw.overviewMetrics)
    ? savedVersion < SETTINGS_SCHEMA_VERSION &&
      !Array.isArray(safeProfile.overviewMetrics) &&
      isLegacyDefaultMetrics(safeRaw.overviewMetrics)
      ? [...DEFAULT_OVERVIEW_METRICS]
      : normalizeOverviewMetrics(safeRaw.overviewMetrics)
    : Array.isArray(safeProfile.overviewMetrics)
      ? normalizeOverviewMetrics(safeProfile.overviewMetrics)
      : [...DEFAULT_OVERVIEW_METRICS];

  const resolvedPanelZoom =
    safeRaw.panelZoom !== undefined
      ? normalizePanelZoom(safeRaw.panelZoom)
      : safeProfile.panelZoom !== undefined
        ? normalizePanelZoom(safeProfile.panelZoom)
        : DEFAULT_PANEL_ZOOM;

  const resolvedDensity =
    safeRaw.density !== undefined
      ? normalizeDensity(safeRaw.density)
      : safeProfile.density !== undefined
        ? normalizeDensity(safeProfile.density)
        : DEFAULT_PANEL_DENSITY;

  const resolvedQuotaThresholds =
    safeRaw.quotaThresholds !== undefined
      ? normalizeQuotaThresholds(safeRaw.quotaThresholds)
      : safeProfile.quotaThresholds !== undefined
        ? normalizeQuotaThresholds(safeProfile.quotaThresholds)
        : { ...DEFAULT_QUOTA_THRESHOLDS };

  const resolvedStandalonePort =
    safeRaw.standalonePort !== undefined
      ? normalizeStandalonePort(safeRaw.standalonePort)
      : safeProfile.standalonePort !== undefined
        ? normalizeStandalonePort(safeProfile.standalonePort)
        : 0;

  const modelDisplayMode = normalizeModelDisplayMode(
    safeRaw.modelDisplayMode,
    safeRaw.showUpstreamModel
  );

  return {
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    language: normalizeLanguageSetting(safeRaw.language),
    themeAccent: normalizeThemeAccent(safeRaw.themeAccent),
    fontScale: normalizeFontScale(safeRaw.fontScale),
    panelZoom: resolvedPanelZoom,
    density: resolvedDensity,
    quotaThresholds: resolvedQuotaThresholds,
    weeklyTokenBudget: schemaSanitizePositiveNum(
      safeRaw.weeklyTokenBudget ?? safeRaw.weeklyTokenLimit,
      DEFAULT_SETTINGS_SCHEMA.weeklyTokenBudget
    ),
    weeklyCostBudget: schemaSanitizePositiveNum(
      safeRaw.weeklyCostBudget,
      DEFAULT_SETTINGS_SCHEMA.weeklyCostBudget
    ),
    weeklyLimitMode: normalizeWeeklyLimitMode(safeRaw.weeklyLimitMode),
    modelDisplayMode,
    showUpstreamModel: modelDisplayMode !== 'short',
    orchestratorIdMode: normalizeOrchestratorIdMode(safeRaw.orchestratorIdMode),
    enableCliStatusLine: safeRaw.enableCliStatusLine !== false,
    cliStatusLineSlots: normalizeCliStatusLineSlots(safeRaw.cliStatusLineSlots),
    standalonePort: resolvedStandalonePort,
    showTopbarMultiSession: safeRaw.showTopbarMultiSession !== false,
    contextAgentMode: normalizeContextAgentMode(safeRaw.contextAgentMode),
    topbarCapsuleSlots: normalizeTopbarCapsuleSlots(safeRaw.topbarCapsuleSlots),
    overviewModules: resolvedOverviewModules,
    overviewMetrics: resolvedOverviewMetrics,
    showStepTurnRail: safeRaw.showStepTurnRail === true,
    showStepAgentBadge: safeRaw.showStepAgentBadge !== false,
    showStepSpeedColor: safeRaw.showStepSpeedColor === true,
    showStepFilterToolbar: safeRaw.showStepFilterToolbar === true,
    stepTokenComboFormat: normalizeStepTokenComboFormat(safeRaw.stepTokenComboFormat),
    stepTableColumns: normalizeStepTableColumns(safeRaw.stepTableColumns),
    experimentalQuotaReservation: normalizeExperimentalQuotaReservation(
      safeRaw.experimentalQuotaReservation
    ),
    layoutNoticeDismissed: safeRaw.layoutNoticeDismissed === true,
    ...(hasSavedSettings && layoutPreservedNotice ? { layoutPreservedNotice: true } : {}),
  };
}

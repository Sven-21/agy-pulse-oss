// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview 后端全局路径常量、默认配置、JSON 持久化工具与运行时共享状态容器。
 *
 * 负责统一管理：
 * 1. 插件根目录 (`PLUGIN_ROOT`)、面板目录 (`HERE`) 与持久化数据目录 (`DATA_DIR`) 的路径解析；
 * 2. Language Server RPC 连接参数 (`LS_ADDR` / `LS_BASE_URL` / `CSRF_TOKEN`)；
 * 3. 安全的 JSON 读写封装 (`loadJson` / `saveJson`) 与三层用户设置合并 (`Core Defaults < local/profile.json < settings.json`)；
 * 4. 跨子系统共享的内存态缓存容器（采用对象属性就地更新设计，兼容 ES Module 与 VM 沙箱）。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJsonAtomicSync } from './fs-atomic.mjs';
import { isPlainObject } from './http-helpers.mjs';
import { loadLocalOverlayState } from './local-overlay.mjs';
import { writeTrajectoryCacheFile } from './trajectory-cache-file.mjs';
import {
  CACHE_RUNNING_SAVE_INTERVAL_MS,
  createTrajectoryCacheStore,
} from './trajectory-cache-store.mjs';
import {
  createDefaultSettingsObject,
  normalizeFullSettings,
} from './settings-schema.mjs';

export { CACHE_RUNNING_SAVE_INTERVAL_MS, isPlainObject };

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
  DEFAULT_SETTINGS_SCHEMA,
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
  SUPPORTED_LANGUAGES,
  THEME_ACCENT_KEYS,
  TOPBAR_SLOT_KEYS,
  createDefaultSettingsObject,
  isKnownLegacyOverviewDefault,
  normalizeCliStatusLineSlots,
  normalizeContextAgentMode,
  normalizeDensity,
  normalizeExperimentalQuotaReservation,
  normalizeFontScale,
  normalizeFullSettings,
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
} from './settings-schema.mjs';

const rawModuleDir = dirname(fileURLToPath(import.meta.url));
export const HERE = /[\\/]backend$/i.test(rawModuleDir) ? dirname(rawModuleDir) : rawModuleDir;
export const PLUGIN_ROOT = dirname(dirname(HERE));
export const ROOT_VERSION_FILE = join(PLUGIN_ROOT, 'VERSION');
export const PLUGIN_MANIFEST_FILE = join(PLUGIN_ROOT, 'plugin.json');
export const LOCAL_CATALOG_FILE = join(PLUGIN_ROOT, 'pricing-catalog.json');

function resolveGeminiBaseDir() {
  const envGemini = String(process.env.ANTIGRAVITY_GEMINI_DIR || '').trim();
  return envGemini || join(homedir(), '.gemini');
}

function dedupeDirCandidates(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const key = process.platform === 'win32' ? clean.toLowerCase() : clean;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function resolveProductDataRoots() {
  const geminiBase = resolveGeminiBaseDir();
  const explicitAppDir = String(
    process.env.USAGE_MONITOR_APP_DATA_DIR || process.env.ANTIGRAVITY_APP_DATA_DIR || ''
  ).trim();
  const customRoot = explicitAppDir
    ? /[\\/]|^[a-zA-Z]:/.test(explicitAppDir)
      ? explicitAppDir
      : join(geminiBase, explicitAppDir)
    : '';
  return dedupeDirCandidates([
    customRoot,
    join(geminiBase, 'antigravity'),
    join(geminiBase, 'antigravity-cli'),
    join(geminiBase, 'antigravity-ide'),
    join(geminiBase, 'antigravity-idea'),
  ]);
}

function resolveDefaultDataDir() {
  const explicitDataDir = String(process.env.USAGE_MONITOR_DATA_DIR || '').trim();
  if (explicitDataDir) {
    return explicitDataDir;
  }
  if (process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR) {
    return process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  }
  if (String(process.env.ANTIGRAVITY_LS_ADDRESS || '').trim() === 'test.invalid') {
    return join(HERE, '.data');
  }
  const geminiBase = resolveGeminiBaseDir();
  const antigravityRoot = join(geminiBase, 'antigravity');
  const cliRoot = join(geminiBase, 'antigravity-cli');
  const agyPulseDataDir = join(antigravityRoot, 'sidecar_data', 'agy-pulse', 'panel', 'data');
  const panelDataDir = join(antigravityRoot, 'sidecar_data', 'usage-monitor', 'panel', 'data');
  const legacyDataDir = join(antigravityRoot, 'sidecar_data', 'usage-monitor', 'data');
  const cliAgyPulseDir = join(cliRoot, 'sidecar_data', 'agy-pulse', 'panel', 'data');
  const cliPanelDataDir = join(cliRoot, 'sidecar_data', 'usage-monitor', 'panel', 'data');
  if (existsSync(agyPulseDataDir)) return agyPulseDataDir;
  if (existsSync(panelDataDir)) return panelDataDir;
  if (existsSync(legacyDataDir)) return legacyDataDir;
  if (existsSync(cliAgyPulseDir)) return cliAgyPulseDir;
  if (existsSync(cliPanelDataDir)) return cliPanelDataDir;
  if (existsSync(antigravityRoot)) return agyPulseDataDir;
  if (
    process.env.USAGE_MONITOR_PLUGIN_DATA &&
    !process.env.USAGE_MONITOR_PLUGIN_DATA.includes('${')
  ) {
    return process.env.USAGE_MONITOR_PLUGIN_DATA;
  }
  if (existsSync(cliRoot)) return cliAgyPulseDir;
  return join(HERE, '.data');
}

export const DATA_DIR = resolveDefaultDataDir();
export const SETTINGS_FILE = join(DATA_DIR, 'settings.json');
export const CACHE_FILE = join(DATA_DIR, 'trajectory_usage_cache.json');
export const TRAJECTORY_DB_FILE = join(DATA_DIR, 'trajectory_store.sqlite');
export const CLI_STATUS_SNAPSHOT_FILE = join(DATA_DIR, 'cli-status-snapshot.json');
export const QUOTA_RESERVATION_STATE_FILE = join(DATA_DIR, 'quota_reservation_state.json');
export const ACCOUNT_QUOTA_HISTORY_FILE = join(DATA_DIR, 'account_quota_history.json');

export const PRODUCT_DATA_ROOTS = resolveProductDataRoots();
export const CONVERSATION_DIRS = PRODUCT_DATA_ROOTS.map((root) => join(root, 'conversations'));
export const BRAIN_DIRS = PRODUCT_DATA_ROOTS.map((root) => join(root, 'brain'));
export const ANNOTATION_DIRS = PRODUCT_DATA_ROOTS.map((root) => join(root, 'annotations'));
export const DAEMON_DIRS = dedupeDirCandidates([
  join(resolveGeminiBaseDir(), 'antigravity-cli', 'daemon'),
  ...PRODUCT_DATA_ROOTS.map((root) => join(root, 'daemon')),
]);
export const CONVERSATIONS_DIR = CONVERSATION_DIRS[0];
export const BRAIN_DIR = BRAIN_DIRS[0];
export const DEEP_STATS_CACHE_CANDIDATES = dedupeDirCandidates([
  join(resolveGeminiBaseDir(), 'antigravity-ide', 'brain', '.deep_stats_cache.json'),
  join(resolveGeminiBaseDir(), 'antigravity-cli', 'brain', '.deep_stats_cache.json'),
  join(resolveGeminiBaseDir(), 'antigravity', 'brain', '.deep_stats_cache.json'),
  join(resolveGeminiBaseDir(), 'antigravity-idea', 'brain', '.deep_stats_cache.json'),
  ...BRAIN_DIRS.map((dir) => join(dir, '.deep_stats_cache.json')),
]);

const rawLsAddr = String(process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
const LS_PROTOCOL = /^https:\/\//i.test(rawLsAddr) ? 'https' : 'http';
export const LS_ADDR = rawLsAddr.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
export const LS_BASE_URL = LS_ADDR ? `${LS_PROTOCOL}://${LS_ADDR}` : '';
export const CSRF_TOKEN =
  process.env.ANTIGRAVITY_CSRF_TOKEN || process.env.ANTIGRAVITY_SERVER_CSRF_TOKEN;

export const lsRuntimeEndpoint = {
  addr: LS_ADDR,
  baseUrl: LS_BASE_URL,
  csrfToken: CSRF_TOKEN || '',
  isDynamic: false,
};

export function setLsRuntimeEndpoint(nextAddr, nextCsrfToken, { isDynamic = true } = {}) {
  const raw = String(nextAddr || '').trim();
  const proto = /^https:\/\//i.test(raw) ? 'https' : 'http';
  const cleanAddr = raw.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  lsRuntimeEndpoint.addr = cleanAddr;
  lsRuntimeEndpoint.baseUrl = cleanAddr ? `${proto}://${cleanAddr}` : '';
  lsRuntimeEndpoint.csrfToken = String(nextCsrfToken || '').trim();
  lsRuntimeEndpoint.isDynamic = Boolean(cleanAddr && isDynamic);
}

/** 历史轨迹缓存 Schema 版本号，升级时触发旧缓存字段迁移校验。 */
export const CACHE_SCHEMA_VERSION = 'v10-model-identity';

export function loadJson(filePath, fallback) {
  if (!existsSync(filePath)) return fallback;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function saveJson(filePath, data) {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    if (filePath === CACHE_FILE) {
      writeTrajectoryCacheFile(filePath, data);
    } else {
      writeJsonAtomicSync(filePath, data);
    }
    return true;
  } catch (err) {
    console.error(`Failed writing ${filePath}: ${err.message}`);
    return false;
  }
}

/**
 * 读取用户设置并严格按三层优先级合并：`Core Defaults < local/profile.json < UI settings.json`。
 */
export function loadSettings() {
  const overlay = loadLocalOverlayState();
  const rawSaved = loadJson(SETTINGS_FILE, {});
  return normalizeFullSettings(rawSaved, overlay.profileLoaded ? overlay.profile : null);
}

/**
 * 返回重置基线（若存在 `local/profile.json` 则恢复到 overlay profile 基线，否则恢复 Core Defaults）。
 */
export function loadBaselineSettingsWithOverlay() {
  const overlay = loadLocalOverlayState();
  return createDefaultSettingsObject(overlay.profileLoaded ? overlay.profile : null);
}

export function roundMetric(value) {
  return Number.isFinite(value) ? +value.toFixed(1) : null;
}

const RUNTIME_CODE_VERSION_TTL_MS = 2_000;
let cachedRuntimeCodeVersion = '';
let cachedRuntimeCodeVersionExpiresAt = 0;

export function computeRuntimeCodeVersion(options = {}) {
  const nowMs = Date.now();
  if (!options?.force && cachedRuntimeCodeVersion && nowMs < cachedRuntimeCodeVersionExpiresAt) {
    return cachedRuntimeCodeVersion;
  }
  let maxMtime = 0;
  const candidates = [
    join(HERE, 'app.js'),
    join(HERE, 'styles.css'),
    join(HERE, 'main.mjs'),
    join(HERE, 'standalone.mjs'),
    join(HERE, 'bridge-daemon.mjs'),
    join(HERE, 'mcp-entry.mjs'),
    join(HERE, 'cli-statusline.mjs'),
    join(HERE, 'trajectory-metrics.mjs'),
    LOCAL_CATALOG_FILE,
  ];
  for (const subDir of ['shared', 'backend']) {
    const absDir = join(HERE, subDir);
    try {
      if (existsSync(absDir)) {
        for (const name of readdirSync(absDir)) {
          if (name.endsWith('.mjs') || name.endsWith('.js')) {
            candidates.push(join(absDir, name));
          }
        }
      }
    } catch {
      // 忽略目录列举异常
    }
  }
  for (const file of candidates) {
    try {
      const st = statSync(file, { throwIfNoEntry: false });
      if (st) {
        const mtime = Math.floor(st.mtimeMs || 0);
        if (mtime > maxMtime) maxMtime = mtime;
      }
    } catch {
      // 忽略单文件 stat 异常
    }
  }
  cachedRuntimeCodeVersion = String(maxMtime || nowMs);
  cachedRuntimeCodeVersionExpiresAt = nowMs + RUNTIME_CODE_VERSION_TTL_MS;
  return cachedRuntimeCodeVersion;
}

const isUnscopedHostTestRunner = Boolean(
  typeof process !== 'undefined' &&
    process?.env?.NODE_TEST_CONTEXT &&
    !process?.env?.USAGE_MONITOR_APP_DATA_DIR &&
    !process?.env?.ANTIGRAVITY_APP_DATA_DIR &&
    !process?.env?.ANTIGRAVITY_GEMINI_DIR
);

const localTrajectoryCacheStore = createTrajectoryCacheStore({
  cacheFilePath: isUnscopedHostTestRunner ? '' : CACHE_FILE,
  sqliteFilePath: isUnscopedHostTestRunner ? '' : TRAJECTORY_DB_FILE,
  loadJsonFn: loadJson,
  writeCacheFn: (targetPath, dataObj) => saveJson(targetPath, dataObj),
  shouldBypassThrottleFn: (allowThrottleInTest) =>
    lsRuntimeEndpoint.addr === 'test.invalid' && !allowThrottleInTest,
  registerExitHook: !isUnscopedHostTestRunner,
});

export function getLocalTrajectoryCacheStore() {
  return localTrajectoryCacheStore;
}

export function getCachedTrajectory(cascadeId) {
  return localTrajectoryCacheStore.getCachedTrajectory(cascadeId);
}

export function getCachedTrajectoryEntryByLower(cascadeId) {
  return localTrajectoryCacheStore.getCachedTrajectoryEntryByLower(cascadeId);
}

export function getHydratedTrajectory(cascadeId) {
  return localTrajectoryCacheStore.getHydratedTrajectory(cascadeId);
}

export function getHydratedTrajectoryEntryByLower(cascadeId) {
  return localTrajectoryCacheStore.getHydratedTrajectoryEntryByLower(cascadeId);
}

export function listCachedTrajectoryEntries() {
  return localTrajectoryCacheStore.listCachedTrajectoryEntries();
}

export function setCachedTrajectory(cascadeId, entry) {
  localTrajectoryCacheStore.setCachedTrajectory(cascadeId, entry);
}

export function removeCachedTrajectory(cascadeId) {
  localTrajectoryCacheStore.removeCachedTrajectory(cascadeId);
}

export function hasPendingTrajectoryCacheSave() {
  return localTrajectoryCacheStore.hasPendingTrajectoryCacheSave();
}

export function flushTrajectoryCacheNow() {
  return localTrajectoryCacheStore.flushTrajectoryCacheNow();
}

export function persistTrajectoryCacheIfNeeded(options = {}) {
  localTrajectoryCacheStore.persistTrajectoryCacheIfNeeded(options);
}

export const externalDeepStatsMemo = {
  sig: '',
  convos: new Map(),
};

export const localSummaryMemo = {
  sig: '',
  byId: new Map(),
  available: false,
  summariesObj: {},
  sideQuestionParents: {},
  byRootsKey: new Map(),
};

export const inFlightRequests = new Map();

export const quotaSummaryCache = {
  ts: 0,
  lastAttemptTs: 0,
  accountName: '',
  accountGeneration: 0,
  data: null,
  error: null,
};

/** 本地随包价格目录状态（零外联网络请求）。 */
export const cloudSyncState = {
  catalogVersion: 'bundled',
  updatedAt: null,
  fetchedAtMs: 0,
  source: 'bundled',
};

export function clearRuntimeCaches(options = {}) {
  if (!localTrajectoryCacheStore.clearCache(options)) return false;
  externalDeepStatsMemo.sig = '';
  externalDeepStatsMemo.convos.clear();
  localSummaryMemo.sig = '';
  localSummaryMemo.byId.clear();
  localSummaryMemo.available = false;
  localSummaryMemo.summariesObj = {};
  localSummaryMemo.sideQuestionParents = {};
  localSummaryMemo.byRootsKey.clear();
  quotaSummaryCache.ts = 0;
  quotaSummaryCache.lastAttemptTs = 0;
  quotaSummaryCache.accountName = '';
  quotaSummaryCache.accountGeneration += 1;
  quotaSummaryCache.data = null;
  quotaSummaryCache.error = null;
  return true;
}

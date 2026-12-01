/**
 * @fileoverview Declarative external JSON local overlay loader (`local-overlay.mjs`).
 *
 * Security & architecture invariants:
 * - Zero local JS execution: supports pure JSON files ONLY (`profile.json`, `feeds.json`, `providers.json`).
 * - Default directory is `~/.config/agy-pulse/local/` (never depends on shell env vars for Dock-launched sidecars).
 * - `AGY_PULSE_LOCAL_DIR` override is allowed ONLY for tests/dev.
 * - `AGY_PULSE_DISABLE_LOCAL_OVERLAY=1` disables all overlay loading (used by `npm test`, `dev:clean`, `--demo`).
 * - External feeds are served ONLY via internal `/api/local-feeds` and NEVER exposed on `/pulse/v1/*`.
 */

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { normalizeQuotaThresholds } from '../shared/quota-thresholds.mjs';
import {
  OVERVIEW_METRIC_KEYS,
  OVERVIEW_MODULE_KEYS,
  PANEL_DENSITY_KEYS,
  PANEL_ZOOM_STEPS,
  normalizeDensity,
  normalizeOverviewMetrics,
  normalizeOverviewModules,
  normalizePanelZoom,
  normalizeStandalonePort,
} from '../shared/settings-normalization.mjs';

export const PROFILE_ALLOWLIST_KEYS = Object.freeze([
  'overviewModules',
  'overviewMetrics',
  'panelZoom',
  'density',
  'quotaThresholds',
  'standalonePort',
  'apiAliases',
]);

const PROFILE_ALLOWLIST_SET = new Set(PROFILE_ALLOWLIST_KEYS);
const MAX_LOCAL_JSON_BYTES = 64 * 1024;
const MAX_FEED_HTTP_TIMEOUT_MS = 1000;
const MAX_FEEDS = 12;
const MAX_API_ALIASES = 8;
const SAFE_ALIAS_PREFIX_RE = /^\/[a-z0-9][a-z0-9/_-]{0,63}$/i;
const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

export function isLocalOverlayDisabled(env = process.env) {
  const flag = String(env?.AGY_PULSE_DISABLE_LOCAL_OVERLAY || '').trim().toLowerCase();
  if (flag === '1' || flag === 'true' || flag === 'yes') return true;
  const demoFlag = String(env?.AGY_PULSE_DEMO_MODE || '').trim().toLowerCase();
  if (demoFlag === '1' || demoFlag === 'true') return true;
  return false;
}

export function resolveLocalOverlayDir({ env = process.env, homeDir = homedir() } = {}) {
  const override = String(env?.AGY_PULSE_LOCAL_DIR || '').trim();
  if (override) return resolve(override);
  return join(homeDir, '.config', 'agy-pulse', 'local');
}

function readCappedRegularJsonFile(filePath, maxBytes = MAX_LOCAL_JSON_BYTES) {
  if (!filePath || !existsSync(filePath)) {
    return { exists: false, data: null, error: null };
  }
  try {
    const st = lstatSync(filePath);
    if (!st.isFile()) {
      return { exists: true, data: null, error: 'not_regular_file' };
    }
    if (st.size > maxBytes) {
      return { exists: true, data: null, error: 'file_too_large' };
    }
    const raw = readFileSync(filePath, 'utf8');
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
      return { exists: true, data: null, error: 'file_too_large' };
    }
    return { exists: true, data: JSON.parse(raw), error: null };
  } catch (err) {
    return { exists: true, data: null, error: err?.name === 'SyntaxError' ? 'invalid_json' : 'read_failed' };
  }
}

export function sanitizeApiAliases(rawAliases, warnings = []) {
  if (rawAliases === undefined) return [];
  if (!Array.isArray(rawAliases)) {
    warnings.push('profile.json: "apiAliases" must be an array of path prefixes');
    return [];
  }
  const out = [];
  const seen = new Set();
  for (const item of rawAliases) {
    if (typeof item !== 'string') {
      warnings.push('profile.json: non-string entry in "apiAliases" ignored');
      continue;
    }
    const trimmed = item.trim().replace(/\/+$/, '');
    if (
      !SAFE_ALIAS_PREFIX_RE.test(trimmed) ||
      trimmed === '/api' ||
      trimmed.startsWith('/api/') ||
      trimmed === '/pulse' ||
      trimmed.startsWith('/pulse/')
    ) {
      warnings.push(`profile.json: invalid apiAlias "${trimmed}" ignored`);
      continue;
    }
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_API_ALIASES) break;
  }
  return out;
}

export function validateProfileJson(raw) {
  const warnings = [];
  if (!isPlainObject(raw)) {
    warnings.push('profile.json: top-level value must be a JSON object');
    return { profile: {}, warnings };
  }

  const profile = {};
  for (const key of Object.keys(raw)) {
    if (!PROFILE_ALLOWLIST_SET.has(key)) {
      warnings.push(`profile.json: unknown key "${key}" ignored`);
    }
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'overviewModules')) {
    if (Array.isArray(raw.overviewModules)) {
      profile.overviewModules = normalizeOverviewModules(raw.overviewModules);
    } else {
      warnings.push('profile.json: "overviewModules" must be an array');
    }
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'overviewMetrics')) {
    if (Array.isArray(raw.overviewMetrics)) {
      const valid = raw.overviewMetrics.filter((k) => OVERVIEW_METRIC_KEYS.includes(String(k)));
      if (valid.length !== raw.overviewMetrics.length) {
        warnings.push('profile.json: unrecognized entries in "overviewMetrics" ignored');
      }
      profile.overviewMetrics = normalizeOverviewMetrics(raw.overviewMetrics);
    } else {
      warnings.push('profile.json: "overviewMetrics" must be an array');
    }
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'panelZoom')) {
    const num = Number(raw.panelZoom);
    if (!Number.isFinite(num) || num < PANEL_ZOOM_STEPS[0] - 0.01 || num > PANEL_ZOOM_STEPS[PANEL_ZOOM_STEPS.length - 1] + 0.01) {
      warnings.push(`profile.json: "panelZoom" out of range (${PANEL_ZOOM_STEPS[0]}..${PANEL_ZOOM_STEPS[PANEL_ZOOM_STEPS.length - 1]}), clamped`);
    }
    profile.panelZoom = normalizePanelZoom(raw.panelZoom);
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'density')) {
    const d = String(raw.density || '').trim().toLowerCase();
    if (!PANEL_DENSITY_KEYS.includes(d)) {
      warnings.push(`profile.json: invalid "density" ("${d}"), expected comfortable|compact`);
    }
    profile.density = normalizeDensity(raw.density);
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'quotaThresholds')) {
    if (isPlainObject(raw.quotaThresholds)) {
      profile.quotaThresholds = normalizeQuotaThresholds(raw.quotaThresholds);
    } else {
      warnings.push('profile.json: "quotaThresholds" must be an object');
    }
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'standalonePort')) {
    profile.standalonePort = normalizeStandalonePort(raw.standalonePort);
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'apiAliases')) {
    profile.apiAliases = sanitizeApiAliases(raw.apiAliases, warnings);
  }

  return { profile, warnings };
}

function sanitizeOptionalLinkUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function validateLoopbackFeedHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, error: 'missing_url' };
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'unsupported_protocol' };
    }
    if (parsed.hostname !== '127.0.0.1') {
      return { ok: false, error: 'non_loopback_host' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'credentials_disallowed' };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: 'invalid_url' };
  }
}

export function validateFeedsJson(raw) {
  const warnings = [];
  if (!Array.isArray(raw)) {
    warnings.push('feeds.json: top-level value must be a JSON array');
    return { feeds: [], warnings };
  }
  const feeds = [];
  const seenIds = new Set();
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!isPlainObject(entry)) {
      warnings.push(`feeds.json[${i}]: entry must be a JSON object`);
      continue;
    }
    const id = String(entry.id || '').trim();
    const title = String(entry.title || '').trim().slice(0, 80);
    const sourceType = String(entry.sourceType || '').trim().toLowerCase();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || seenIds.has(id)) {
      warnings.push(`feeds.json[${i}]: invalid or duplicate feed id`);
      continue;
    }
    if (!title) {
      warnings.push(`feeds.json[${i}]: missing feed title`);
      continue;
    }
    if (sourceType !== 'file' && sourceType !== 'http') {
      warnings.push(`feeds.json[${i}]: unsupported sourceType "${sourceType}"`);
      continue;
    }
    let sourcePath = '';
    let sourceUrl = '';
    if (sourceType === 'file') {
      sourcePath = String(entry.path || '').trim();
      if (!sourcePath) {
        warnings.push(`feeds.json[${i}]: file feed requires "path"`);
        continue;
      }
    } else {
      const checked = validateLoopbackFeedHttpUrl(entry.url);
      if (!checked.ok) {
        warnings.push(`feeds.json[${i}]: http feed rejected (${checked.error})`);
        continue;
      }
      sourceUrl = checked.url;
    }
    const mapRaw = isPlainObject(entry.map) ? entry.map : {};
    const timezone = typeof entry.timezone === 'string' && entry.timezone.trim() ? entry.timezone.trim() : null;
    seenIds.add(id);
    feeds.push({
      id,
      title,
      sourceType,
      path: sourcePath,
      url: sourceUrl,
      linkUrl: sanitizeOptionalLinkUrl(entry.linkUrl),
      linkLabel: typeof entry.linkLabel === 'string' ? entry.linkLabel.trim().slice(0, 40) : '',
      timezone,
      map: {
        itemsPath: typeof mapRaw.itemsPath === 'string' ? mapRaw.itemsPath.trim() : '',
        titleKey: typeof mapRaw.titleKey === 'string' ? mapRaw.titleKey.trim() : 'title',
        badgeCountPath: typeof mapRaw.badgeCountPath === 'string' ? mapRaw.badgeCountPath.trim() : '',
        datePath: typeof mapRaw.datePath === 'string' ? mapRaw.datePath.trim() : '',
      },
    });
    if (feeds.length >= MAX_FEEDS) break;
  }
  return { feeds, warnings };
}

export function validateProvidersJson(raw) {
  const warnings = [];
  const list = Array.isArray(raw) ? raw : isPlainObject(raw) && Array.isArray(raw.providers) ? raw.providers : null;
  if (!list) {
    warnings.push('providers.json: expected array or { providers: [...] }');
    return { providers: [], warnings };
  }
  const providers = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id.trim()) {
      warnings.push(`providers.json[${i}]: invalid provider definition`);
      continue;
    }
    providers.push({
      id: item.id.trim().slice(0, 64),
      kind: typeof item.kind === 'string' ? item.kind.trim().slice(0, 40) : 'custom',
      label: typeof item.label === 'string' ? item.label.trim().slice(0, 80) : item.id.trim(),
      enabled: item.enabled === true,
    });
  }
  return { providers, warnings };
}

function getByDotPath(obj, dotPath) {
  if (!dotPath || !obj || typeof obj !== 'object') return undefined;
  const segments = String(dotPath).split('.').map((s) => s.trim()).filter(Boolean);
  let cur = obj;
  for (const seg of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(seg)) return undefined;
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, seg)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

export function formatDateYmdInTimezone(date = new Date(), timezone = null) {
  try {
    const opts = {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      ...(timezone ? { timeZone: timezone } : {}),
    };
    const parts = new Intl.DateTimeFormat('en-CA', opts).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to local calendar date
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Loads all optional declarative overlay JSON configs (`profile.json`, `feeds.json`, `providers.json`).
 */
export function loadLocalOverlayState({ env = process.env, homeDir = homedir() } = {}) {
  if (isLocalOverlayDisabled(env)) {
    return {
      active: false,
      disabled: true,
      profileLoaded: false,
      profile: {},
      feeds: [],
      providers: [],
      warnings: [],
    };
  }

  const dir = resolveLocalOverlayDir({ env, homeDir });
  const warnings = [];
  let profileLoaded = false;
  let profile = {};
  let feeds = [];
  let providers = [];

  const profileRes = readCappedRegularJsonFile(join(dir, 'profile.json'));
  if (profileRes.exists) {
    if (profileRes.error) {
      warnings.push(`profile.json: ${profileRes.error}`);
    } else {
      const validated = validateProfileJson(profileRes.data);
      profile = validated.profile;
      profileLoaded = true;
      warnings.push(...validated.warnings);
    }
  }

  const feedsRes = readCappedRegularJsonFile(join(dir, 'feeds.json'));
  if (feedsRes.exists) {
    if (feedsRes.error) {
      warnings.push(`feeds.json: ${feedsRes.error}`);
    } else {
      const validated = validateFeedsJson(feedsRes.data);
      feeds = validated.feeds;
      warnings.push(...validated.warnings);
    }
  }

  const providersRes = readCappedRegularJsonFile(join(dir, 'providers.json'));
  if (providersRes.exists) {
    if (providersRes.error) {
      warnings.push(`providers.json: ${providersRes.error}`);
    } else {
      const validated = validateProvidersJson(providersRes.data);
      providers = validated.providers;
      warnings.push(...validated.warnings);
    }
  }

  const active = profileLoaded || feeds.length > 0 || providers.length > 0;
  return {
    active,
    disabled: false,
    profileLoaded,
    profile,
    feeds,
    providers,
    warnings,
  };
}

/**
 * Safe diagnostic summary (never exposes absolute filesystem paths).
 */
export function getLocalOverlayDiagnostics(opts = {}) {
  const state = loadLocalOverlayState(opts);
  return {
    active: state.active,
    disabled: state.disabled,
    profileLoaded: state.profileLoaded,
    profileKeys: Object.keys(state.profile),
    feedsCount: state.feeds.length,
    providersCount: state.providers.length,
    apiAliasesCount: Array.isArray(state.profile.apiAliases) ? state.profile.apiAliases.length : 0,
    warnings: [...state.warnings],
  };
}

async function fetchLoopbackJsonCapped(urlStr, fetchImpl = globalThis.fetch) {
  const checked = validateLoopbackFeedHttpUrl(urlStr);
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MAX_FEED_HTTP_TIMEOUT_MS);
  timer.unref?.();
  try {
    const res = await fetchImpl(checked.url, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res || !res.ok) {
      throw new Error(`http_${res?.status || 'error'}`);
    }
    const contentLen = Number(res.headers?.get?.('content-length') || 0);
    if (Number.isFinite(contentLen) && contentLen > MAX_LOCAL_JSON_BYTES) {
      throw new Error('response_too_large');
    }
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_LOCAL_JSON_BYTES) {
      throw new Error('response_too_large');
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

function projectEvaluatedFeed(feedDef, payload, nowDate) {
  const rawItems = feedDef.map.itemsPath ? getByDotPath(payload, feedDef.map.itemsPath) : payload;
  const titleKey = feedDef.map.titleKey || 'title';
  const items = [];
  if (Array.isArray(rawItems)) {
    for (const item of rawItems.slice(0, 8)) {
      if (typeof item === 'string') {
        const clean = item.trim().slice(0, 120);
        if (clean) items.push({ title: clean });
      } else if (isPlainObject(item)) {
        const titleVal = item[titleKey] ?? item.title ?? item.name;
        const clean = typeof titleVal === 'string' ? titleVal.trim().slice(0, 120) : '';
        if (clean) {
          items.push({
            title: clean,
            status: typeof item.status === 'string' ? item.status.trim().slice(0, 32) : undefined,
          });
        }
      }
    }
  }
  const rawBadge = feedDef.map.badgeCountPath
    ? getByDotPath(payload, feedDef.map.badgeCountPath)
    : items.length;
  const badgeNum = Number(rawBadge);
  const badgeCount = Number.isFinite(badgeNum) && badgeNum >= 0 ? Math.round(badgeNum) : items.length;

  const rawDate = feedDef.map.datePath ? getByDotPath(payload, feedDef.map.datePath) : null;
  const dateStr = typeof rawDate === 'string' ? rawDate.trim().slice(0, 32) : null;
  const todayYmd = formatDateYmdInTimezone(nowDate, feedDef.timezone);
  const isFreshToday = dateStr ? dateStr.slice(0, 10) === todayYmd : null;

  return {
    id: feedDef.id,
    title: feedDef.title,
    ok: true,
    items,
    badgeCount,
    date: dateStr,
    isFreshToday,
    linkUrl: feedDef.linkUrl,
    linkLabel: feedDef.linkLabel || (feedDef.linkUrl ? 'Open' : ''),
    error: null,
  };
}

/**
 * Evaluates configured local feeds for the internal UI `/api/local-feeds` endpoint.
 * NEVER expose this payload on `/pulse/v1/*`.
 */
export async function evaluateLocalFeeds({
  env = process.env,
  homeDir = homedir(),
  fetchImpl = globalThis.fetch,
  now = new Date(),
} = {}) {
  const state = loadLocalOverlayState({ env, homeDir });
  if (state.disabled || state.feeds.length === 0) {
    return {
      enabled: false,
      configured: false,
      feeds: [],
      warnings: state.warnings,
    };
  }

  const results = [];
  for (const feedDef of state.feeds) {
    try {
      let payload = null;
      if (feedDef.sourceType === 'file') {
        const resolvedPath =
          feedDef.path === '~'
            ? homeDir
            : /^~[\\/]/.test(feedDef.path)
              ? join(homeDir, feedDef.path.slice(2))
              : feedDef.path;
        const res = readCappedRegularJsonFile(resolvedPath, MAX_LOCAL_JSON_BYTES);
        if (!res.exists) throw new Error('source_missing');
        if (res.error) throw new Error(res.error);
        payload = res.data;
      } else {
        payload = await fetchLoopbackJsonCapped(feedDef.url, fetchImpl);
      }
      results.push(projectEvaluatedFeed(feedDef, payload, now));
    } catch (err) {
      results.push({
        id: feedDef.id,
        title: feedDef.title,
        ok: false,
        items: [],
        badgeCount: 0,
        date: null,
        isFreshToday: false,
        linkUrl: feedDef.linkUrl,
        linkLabel: feedDef.linkLabel || (feedDef.linkUrl ? 'Open' : ''),
        error: String(err?.message || 'feed_unavailable').slice(0, 64),
      });
    }
  }

  return {
    enabled: true,
    configured: true,
    feeds: results,
    warnings: state.warnings,
  };
}

// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview Decoupled Overview Widget Registry (`widgetRegistry.js`).
 * Maps module keys (`budget`, `metrics`, `context`, `live`) to standalone
 * widget components and provides `createDynamicWidgetHost`.
 */

import {
  OVERVIEW_MODULE_KEYS,
  mapOverviewModuleKey,
} from '../../shared/settings-normalization.mjs';
import { ContextWindowWidget } from '../components/widgets/ContextWindowWidget.js';
import { MetricMatrixWidget } from '../components/widgets/MetricMatrixWidget.js';
import { BudgetWidget } from '../features/budget/BudgetWidget.js';
import { LiveWorkersWidget } from '../features/workers/LiveWorkersWidget.js';
import { LocalFeedWidget } from '../features/feed/LocalFeedWidget.js';
import { t } from '../i18n/index.js';

export const OVERVIEW_WIDGET_KEYS = OVERVIEW_MODULE_KEYS.filter((k) => k !== 'local_feed');

export const OVERVIEW_WIDGET_REGISTRY = Object.freeze({
  budget: {
    key: 'budget',
    labelKey: 'module.quotas',
    create: ({ mode }) =>
      BudgetWidget({
        compactHover: mode === 'hover',
      }),
  },
  metrics: {
    key: 'metrics',
    labelKey: 'module.metrics',
    create: ({ mode, isVisibleFn, preview, getCtxAgentId }) =>
      MetricMatrixWidget({ mode, isVisibleFn, preview, getCtxAgentId }),
  },
  context: {
    key: 'context',
    labelKey: 'module.context',
    create: ({ mode, isVisibleFn, preview, getCtxAgentId, setCtxAgentId }) =>
      ContextWindowWidget({
        interactiveInspector: mode !== 'hover',
        isVisibleFn,
        preview,
        getCtxAgentId,
        setCtxAgentId,
      }),
  },
  live: {
    key: 'live',
    labelKey: 'module.live_tasks',
    create: ({ mode, isVisibleFn, preview, getCtxAgentId }) =>
      LiveWorkersWidget({
        interactive: mode !== 'hover',
        isVisibleFn,
        preview,
        getCtxAgentId,
      }),
  },
  local_feed: {
    key: 'local_feed',
    labelKey: 'module.local_feed',
    create: () => LocalFeedWidget({}),
  },
});

export function getOverviewModuleOptions() {
  return OVERVIEW_WIDGET_KEYS.map((key) => ({
    value: key,
    label: t(OVERVIEW_WIDGET_REGISTRY[key]?.labelKey || `module.${key}`),
  }));
}

/**
 * Create a dynamic container host that mounts, reorders, updates, and disposes
 * standalone telemetry widgets based on user-configured module keys.
 *
 * @param {{
 *   containerEl: HTMLElement,
 *   mode?: 'overview' | 'hover',
 *   isVisibleFn?: () => boolean,
 *   initialModuleKeys?: string[]
 * }} options
 */
export function createDynamicWidgetHost({
  containerEl,
  mode = 'overview',
  preview = false,
  isVisibleFn = () => true,
  initialModuleKeys = [],
  getCtxAgentId: customGetCtxAgentId = undefined,
  setCtxAgentId: customSetCtxAgentId = undefined,
}) {
  const instances = new Map();
  let currentKeys = [];
  let previewCtxAgentId = 'main';
  let latestUpdatePayload = null;

  const getCtxAgentId =
    typeof customGetCtxAgentId === 'function'
      ? customGetCtxAgentId
      : preview
        ? () => previewCtxAgentId
        : undefined;
  const setCtxAgentId =
    typeof customSetCtxAgentId === 'function'
      ? customSetCtxAgentId
      : preview
        ? (nextId) => {
            previewCtxAgentId = String(nextId || 'main');
            if (latestUpdatePayload) {
              for (const key of currentKeys) {
                instances.get(key)?.refs?.update?.(latestUpdatePayload);
              }
            }
          }
        : undefined;

  function syncModules(nextKeys) {
    const validKeys = [];
    const seen = new Set();
    for (const rawKey of Array.isArray(nextKeys) ? nextKeys : []) {
      const k = mapOverviewModuleKey(rawKey);
      if (!k || seen.has(k) || !OVERVIEW_WIDGET_REGISTRY[k]) continue;
      seen.add(k);
      validKeys.push(k);
    }

    // Remove and destroy widgets no longer present
    for (const [existingKey, inst] of [...instances.entries()]) {
      if (!seen.has(existingKey)) {
        try {
          inst.el?.remove?.();
        } catch {}
        try {
          inst.destroy?.();
        } catch {}
        instances.delete(existingKey);
      }
    }

    // Instantiate newly added widgets
    for (const key of validKeys) {
      if (!instances.has(key)) {
        const inst = OVERVIEW_WIDGET_REGISTRY[key].create({
          mode,
          preview,
          isVisibleFn,
          getCtxAgentId,
          setCtxAgentId,
        });
        instances.set(key, inst);
      }
    }

    // Reorder DOM nodes in containerEl only where needed
    const orderChanged =
      validKeys.length !== currentKeys.length ||
      validKeys.some((k, idx) => currentKeys[idx] !== k) ||
      (containerEl.children && containerEl.children.length !== validKeys.length);

    if (orderChanged) {
      for (let i = 0; i < validKeys.length; i += 1) {
        const targetEl = instances.get(validKeys[i]).el;
        const curChild = containerEl.children ? containerEl.children[i] : null;
        if (curChild !== targetEl) {
          if (curChild && typeof containerEl.insertBefore === 'function') {
            containerEl.insertBefore(targetEl, curChild);
          } else {
            containerEl.appendChild(targetEl);
          }
        }
      }
      currentKeys = [...validKeys];
    }

    return validKeys;
  }

  function update({ moduleKeys = [], data = null, minuteTick = undefined } = {}) {
    latestUpdatePayload = { data, minuteTick };
    const validKeys = syncModules(moduleKeys);
    for (const key of validKeys) {
      const inst = instances.get(key);
      inst?.refs?.update?.({ data, minuteTick });
    }
  }

  function pauseTickers() {
    for (const inst of instances.values()) {
      inst?.refs?.pauseTicker?.();
    }
  }

  function resumeTickers() {
    for (const inst of instances.values()) {
      inst?.refs?.resumeTicker?.();
    }
  }

  function getInstance(key) {
    return instances.get(key) || null;
  }

  function destroy() {
    for (const inst of instances.values()) {
      try {
        inst.el?.remove?.();
      } catch {}
      try {
        inst.destroy?.();
      } catch {}
    }
    instances.clear();
    currentKeys = [];
  }

  if (Array.isArray(initialModuleKeys) && initialModuleKeys.length > 0) {
    syncModules(initialModuleKeys);
  }

  return {
    update,
    pauseTickers,
    resumeTickers,
    getInstance,
    getActiveKeys: () => [...currentKeys],
    destroy,
  };
}

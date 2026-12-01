// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview View 1: Decoupled `LiveOverviewView.js` (实时监控视图).
 * Hosts the crisp 4-card overview (`budget`, `metrics`, `context`, `live`) plus
 * optional `local_feed`, a collapsible top Data Sources status strip, an `As of HH:MM`
 * freshness pill (zero card opacity dimming), and a one-time dismissible migration banner.
 */

import { defineComponent } from '../core/component.js';
import { h, patchAttr, patchClasses, patchText } from '../core/domPatch.js';
import { i18nStore, t } from '../i18n/index.js';
import { createDynamicWidgetHost } from '../registries/widgetRegistry.js';
import {
  DEFAULT_CLIENT_OVERVIEW_MODULES,
  fetchLocalFeeds,
  normalizeClientOverviewModules,
  saveSettingsPatch,
  telemetryStore,
} from '../store/telemetryStore.js';
import { getVisibleMonitorView, uiStore } from '../store/uiStore.js';
import { CustomScrollbar } from '../components/ui/CustomScrollbar.js';
import { LocalFeedWidget } from '../features/feed/LocalFeedWidget.js';

export { CTX_CHANNEL_DEFS } from '../components/widgets/ContextWindowWidget.js';
export {
  buildQuotaPoolItems,
  createPoolQuotaRow,
  formatQuotaSummaryFooter,
  quotaPoolRowSig,
  syncPoolQuotaRow,
} from '../components/widgets/QuotaPoolsWidget.js';

function formatAsOfClock(tsMs) {
  const num = Number(tsMs);
  if (!Number.isFinite(num) || num <= 0) return '';
  const d = new Date(num);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const LiveOverviewView = defineComponent({
  name: 'LiveOverviewView',
  setup({ onCleanup }) {
    let sourcesExpanded = false;

    const statusSummaryEl = h('span', { className: 'sources-strip-summary', text: '' });
    const asOfPillEl = h('span', { className: 'sources-asof-pill', hidden: true, text: '' });
    const sourcesDetailsEl = h('div', { className: 'sources-strip-details', hidden: true });
    const sourcesToggleBtn = h(
      'button',
      {
        type: 'button',
        className: 'sources-strip-btn',
        'aria-expanded': 'false',
        onClick: () => {
          sourcesExpanded = !sourcesExpanded;
          patchAttr(sourcesToggleBtn, 'aria-expanded', sourcesExpanded ? 'true' : 'false');
          patchAttr(sourcesDetailsEl, 'hidden', !sourcesExpanded);
          viewScrollbar.refresh();
        },
      },
      [statusSummaryEl, asOfPillEl]
    );
    const sourcesStripEl = h('div', { className: 'sources-status-strip', hidden: true }, [
      sourcesToggleBtn,
      sourcesDetailsEl,
    ]);

    const noticeTextEl = h('span', {
      className: 'layout-notice-text',
      text: t('overview.layoutPreservedNotice'),
    });
    const noticeDismissBtn = h('button', {
      type: 'button',
      className: 'btn-secondary layout-notice-dismiss',
      text: t('overview.layoutPreservedDismiss'),
      onClick: () => {
        patchAttr(layoutNoticeEl, 'hidden', true);
        void saveSettingsPatch({ layoutNoticeDismissed: true, layoutPreservedNoticeDismissed: true }).catch(() => {});
      },
    });
    const layoutNoticeEl = h('div', { className: 'layout-preserved-banner', hidden: true }, [
      noticeTextEl,
      noticeDismissBtn,
    ]);

    const widgetsHostEl = h('div', { className: 'overview-widgets-list' });
    const localFeedWidget = LocalFeedWidget({});

    const overviewInner = h('div', { className: 'overview-modules-host' }, [
      sourcesStripEl,
      layoutNoticeEl,
      widgetsHostEl,
      localFeedWidget.el,
    ]);

    const widgetHost = createDynamicWidgetHost({
      containerEl: widgetsHostEl,
      mode: 'overview',
      isVisibleFn: () => getVisibleMonitorView() === 'overview',
      initialModuleKeys: DEFAULT_CLIENT_OVERVIEW_MODULES,
    });

    const viewScrollbar = CustomScrollbar({
      contentEl: overviewInner,
      className: 'view-pane',
    });

    let latestData = null;
    let isDirty = false;
    let countdownTickTimer = null;
    let feedsFetchStarted = false;

    function stopCountdownTicker() {
      if (countdownTickTimer) {
        clearInterval(countdownTickTimer);
        countdownTickTimer = null;
      }
    }

    function ensureCountdownTicker() {
      if (getVisibleMonitorView() !== 'overview') {
        stopCountdownTicker();
        return;
      }
      if (!countdownTickTimer) {
        countdownTickTimer = setInterval(() => {
          if (getVisibleMonitorView() === 'overview' && latestData) {
            renderData(latestData);
          }
        }, 30_000);
      }
    }

    function renderSourcesStrip(data) {
      const src = data?.sources;
      if (!src) {
        patchAttr(sourcesStripEl, 'hidden', true);
        return;
      }
      patchAttr(sourcesStripEl, 'hidden', false);
      const lsOk = src.ls === 'ok' || src.ls === 'connected';
      const cliOk = src.cliSqlite === 'ok' || src.cliSqlite === 'available';
      const catDate = String(src.catalogDate || data?.cloudStatus?.catalogUpdatedAt || '').slice(0, 10) || 'bundled';
      const summary = `LS ${lsOk ? '✓' : '—'} · CLI SQLite ${cliOk ? '✓' : '—'} · ${t('overview.catalogLabel')} ${catDate}`;
      patchText(statusSummaryEl, summary);

      const asOfStr = formatAsOfClock(data?.updatedAtMs || data?.timestampMs || Date.now());
      const isDegraded = !lsOk;
      patchAttr(asOfPillEl, 'hidden', !asOfStr);
      if (asOfStr) {
        patchText(asOfPillEl, t('overview.asOfTime', { time: asOfStr }));
        patchClasses(asOfPillEl, { 'is-degraded': isDegraded });
      }
      patchText(
        sourcesDetailsEl,
        t('overview.sourcesDetail', {
          ls: lsOk ? t('overview.sourceOnline') : t('overview.sourceOffline'),
          cli: cliOk ? t('overview.sourceOnline') : t('overview.sourceOffline'),
          catalog: catDate,
        })
      );
    }

    function renderData(data) {
      if (!data) return;
      renderSourcesStrip(data);

      const showNotice = Boolean(
        data.settings?.layoutPreservedNotice && !data.settings?.layoutNoticeDismissed
      );
      patchAttr(layoutNoticeEl, 'hidden', !showNotice);
      if (showNotice) {
        patchText(noticeTextEl, t('overview.layoutPreservedNotice'));
        patchText(noticeDismissBtn, t('overview.layoutPreservedDismiss'));
      }

      const moduleKeys = normalizeClientOverviewModules(data.settings?.overviewModules);
      const minuteTick = Math.floor(Date.now() / 30000);
      widgetHost.update({
        moduleKeys,
        data,
        minuteTick,
      });

      const localFeeds = telemetryStore.getState().localFeeds;
      localFeedWidget.refs.update({ localFeeds });
      if (!feedsFetchStarted && data?.localOverlay?.active) {
        feedsFetchStarted = true;
        void fetchLocalFeeds();
      }

      ensureCountdownTicker();
      viewScrollbar.refresh();
    }

    const unsubTelemetry = telemetryStore.subscribe(
      (st) => ({ telemetry: st.telemetry, minuteTick: st.minuteTick, localFeeds: st.localFeeds }),
      ({ telemetry: data, localFeeds }) => {
        latestData = data;
        localFeedWidget.refs.update({ localFeeds });
        if (getVisibleMonitorView() !== 'overview') {
          const stillRunning =
            (Array.isArray(data?.runningConversations) && data.runningConversations.length > 0) ||
            Boolean(
              data?.activeConversation?.isRunning ||
                data?.activeConversation?.aggregated?.isRunning
            );
          if (!stillRunning) {
            widgetHost.pauseTickers();
          }
          isDirty = true;
          return;
        }
        isDirty = false;
        renderData(data);
      }
    );

    let prevCtxTarget = uiStore.getState().ctxInspectorAgentId;

    const unsubView = uiStore.subscribe(
      (st) => ({
        activeView: getVisibleMonitorView(st),
        ctxInspectorAgentId: st.ctxInspectorAgentId,
      }),
      (slice) => {
        const scopeChanged = slice.ctxInspectorAgentId !== prevCtxTarget;
        prevCtxTarget = slice.ctxInspectorAgentId;

        if (slice.activeView !== 'overview') {
          widgetHost.pauseTickers();
          stopCountdownTicker();
          if (scopeChanged) isDirty = true;
          return;
        }
        ensureCountdownTicker();
        if ((isDirty || scopeChanged) && latestData) {
          isDirty = false;
          renderData(latestData);
        } else {
          widgetHost.resumeTickers();
        }
      }
    );

    const unsubI18n = i18nStore.subscribe(
      (st) => st.locale,
      () => {
        if (getVisibleMonitorView() !== 'overview') {
          isDirty = true;
          if (!latestData) {
            widgetHost.update({
              moduleKeys: DEFAULT_CLIENT_OVERVIEW_MODULES,
              data: null,
            });
          }
          return;
        }
        if (latestData) {
          renderData(latestData);
        } else {
          widgetHost.update({
            moduleKeys: DEFAULT_CLIENT_OVERVIEW_MODULES,
            data: null,
          });
        }
      }
    );

    onCleanup(() => {
      stopCountdownTicker();
      unsubTelemetry();
      unsubView();
      unsubI18n();
      widgetHost.destroy();
      localFeedWidget.destroy();
      viewScrollbar.destroy();
    });

    return {
      el: viewScrollbar.el,
      refs: {
        viewScrollbar,
        widgetHost,
        localFeedWidget,
        sourcesStripEl,
        layoutNoticeEl,
      },
    };
  },
});

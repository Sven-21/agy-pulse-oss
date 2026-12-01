// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview Row 1 of the compact top bar:
 * Bespoke CustomSelect for session switching, SVG live status indicator,
 * and async force-refresh button.
 */

import { defineComponent } from '../../core/component.js';
import { h, patchAttr, patchClasses, patchText } from '../../core/domPatch.js';
import { i18nStore, t } from '../../i18n/index.js';
import { createSvgIcon, patchSvgIcon } from '../../icons/SvgIcon.js';
import { applyAppearanceToRoot } from '../../core/appearance.js';
import {
  PANEL_ZOOM_STEPS,
  normalizePanelZoom,
} from '../../../shared/settings-normalization.mjs';
import {
  fetchTelemetry,
  formatAgentBadgeText,
  formatConversationMeta,
  getDefaultCtxInspectorAgentId,
  resolveHostRouteMatch,
  saveSettingsPatch,
  selectConversation,
  telemetryStore,
} from '../../store/telemetryStore.js';
import { uiStore } from '../../store/uiStore.js';
import { CustomSelect } from '../ui/CustomSelect.js';

const INLINE_UUID_RE =
  /(?<![0-9a-f-])([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-f-])/gi;

function compactInlineUuids(text) {
  const str = String(text || '').trim();
  if (!str || str.length < 36) return str;
  return str.replace(INLINE_UUID_RE, '$1…');
}

function formatCompactConvStepsMeta(c) {
  if (!c) return '';
  const main = Number(c.stepCount || 0);
  const totalSubs = Number(c.subagentCount || 0);
  const swarm = Number(c.swarmCount || 0);
  const otherSubs = Math.max(0, totalSubs - swarm);
  const total = Number(c.totalStepCount ?? c.totalStepsAllAgents ?? main);
  if (swarm > 0 && otherSubs > 0) {
    return t('header.convCompactSwarmAndSubs', { swarm, subs: otherSubs, total });
  }
  if (swarm > 0) {
    return t('header.convCompactSwarm', { swarm, total });
  }
  if (totalSubs > 0) {
    return t('header.convCompactSubs', { subs: totalSubs, total });
  }
  return t('header.convMetaSteps', { count: main });
}

function resolveConvTotalSteps(c) {
  if (!c) return 0;
  const main = Number(c.stepCount || 0);
  return Number(c.totalStepCount ?? c.totalStepsAllAgents ?? main);
}

function formatConvOptionTitle(c) {
  const parts = [];
  const label = String(c?.title || c?.cascadeId?.slice?.(0, 8) || '').trim();
  if (label) {
    parts.push(c?.swarmTitle && c.swarmTitle !== c.title ? `${label} · ${c.swarmTitle}` : label);
  }
  const fullMeta = formatConversationMeta(c);
  if (fullMeta) {
    parts.push(fullMeta);
  }
  const wsPath = String(c?.workspacePath || c?.workspaceName || '').trim();
  if (wsPath) {
    parts.push(wsPath);
  }
  return parts.length > 0 ? parts.join(' · ') : '';
}

export const TopSessionHeader = defineComponent({
  name: 'TopSessionHeader',
  setup({ onCleanup }) {
    const convSelect = CustomSelect({
      className: 'session-select',
      modelValue: telemetryStore.getState().selectedConversationId,
      placeholder: t('header.followLatest'),
      searchable: true,
      searchThreshold: 6,
      searchPlaceholder: t('header.searchSessionPlaceholder'),
      options: [{ value: '', label: t('header.followLatest') }],
      onUpdateModelValue: (nextConvId) => {
        uiStore.setState({ selectedAgentScope: 'all', ctxInspectorAgentId: 'auto' });
        void selectConversation(nextConvId);
      },
    });

    const sshBadge = h('span', {
      className: 'endpoint-ssh-badge',
      hidden: true,
      text: 'SSH',
    });

    let currentPanelZoom = 1.0;

    function applyStepZoom(nextZoom) {
      const clamped = normalizePanelZoom(nextZoom);
      currentPanelZoom = clamped;
      syncZoomControls();
      const curSettings = telemetryStore.getState().telemetry?.settings || {};
      if (typeof document !== 'undefined' && document.documentElement) {
        applyAppearanceToRoot(document.documentElement, { ...curSettings, panelZoom: clamped });
      }
      void saveSettingsPatch({ panelZoom: clamped }).catch(() => {});
    }

    function stepZoomBy(delta) {
      const idx = Math.max(0, PANEL_ZOOM_STEPS.indexOf(normalizePanelZoom(currentPanelZoom)));
      const nextIdx = Math.max(0, Math.min(PANEL_ZOOM_STEPS.length - 1, idx + delta));
      applyStepZoom(PANEL_ZOOM_STEPS[nextIdx]);
    }

    const zoomOutBtn = h('button', {
      type: 'button',
      className: 'zoom-step-btn',
      'aria-label': t('header.zoomOut'),
      text: '−',
      onClick: () => stepZoomBy(-1),
    });
    const zoomResetBtn = h('button', {
      type: 'button',
      className: 'zoom-pct-btn',
      'aria-label': t('header.zoomReset'),
      text: '100%',
      onClick: () => applyStepZoom(1.0),
    });
    const zoomInBtn = h('button', {
      type: 'button',
      className: 'zoom-step-btn',
      'aria-label': t('header.zoomIn'),
      text: '+',
      onClick: () => stepZoomBy(1),
    });
    const zoomGroupEl = h('div', { className: 'header-zoom-group', role: 'group', 'aria-label': t('header.zoomAria') }, [
      zoomOutBtn,
      zoomResetBtn,
      zoomInBtn,
    ]);

    function syncZoomControls() {
      const z = normalizePanelZoom(currentPanelZoom);
      patchText(zoomResetBtn, `${Math.round(z * 100)}%`);
      patchAttr(zoomOutBtn, 'disabled', z <= PANEL_ZOOM_STEPS[0]);
      patchAttr(zoomInBtn, 'disabled', z >= PANEL_ZOOM_STEPS[PANEL_ZOOM_STEPS.length - 1]);
    }

    const statusIcon = createSvgIcon('pulse', { size: 12 });
    const statusText = h('span', { text: t('header.statusLive') });
    const statusTag = h('span', { className: 'status-tag' }, [statusIcon, statusText]);

    const refreshBtn = h(
      'button',
      {
        type: 'button',
        className: 'icon-btn',
        'aria-label': t('header.ariaRefresh'),
        onClick: () => fetchTelemetry({ force: true }),
      },
      [createSvgIcon('refresh', { size: 13 })]
    );

    const headerRowEl = h('div', { className: 'session-header' }, [
      h('div', { className: 'session-left' }, [convSelect.el]),
      h('div', { className: 'session-right' }, [sshBadge, zoomGroupEl, statusTag, refreshBtn]),
    ]);

    const headerEl = h('header', { className: 'top-session-stack' }, [headerRowEl]);

    let lastActiveCascadeId = '';
    let lastAppliedHostChildRouteId = '';
    let preChildCtxInspectorAgentId = '';

    function syncSessionScopeOnCascadeChange(telemetry, telSlice = telemetryStore.getState()) {
      const currentCascadeId = telemetry?.activeConversation?.cascadeId || '';
      if (!currentCascadeId) return;

      const selectedId = String(telSlice?.selectedConversationId || '').trim();
      const hostRouteId = String(telSlice?.hostRouteConversationId || '').trim();
      const hostRouteLower = hostRouteId.toLowerCase();
      const defaultCtxId = getDefaultCtxInspectorAgentId(telemetry?.settings);

      if (!selectedId && hostRouteLower) {
        const routeMatch = resolveHostRouteMatch(telemetry, hostRouteId);
        if (routeMatch?.isChildRoute && routeMatch.childAgent?.agentId) {
          lastActiveCascadeId = currentCascadeId;
          if (lastAppliedHostChildRouteId !== hostRouteLower) {
            const uiSt = uiStore.getState();
            if (!lastAppliedHostChildRouteId) {
              preChildCtxInspectorAgentId =
                uiSt.ctxInspectorAgentId === 'main' || uiSt.ctxInspectorAgentId === 'auto'
                  ? uiSt.ctxInspectorAgentId
                  : defaultCtxId;
            }
            lastAppliedHostChildRouteId = hostRouteLower;
            const targetAgentId = routeMatch.childAgent.agentId;
            if (
              uiSt.selectedAgentScope !== targetAgentId ||
              uiSt.ctxInspectorAgentId !== targetAgentId
            ) {
              uiStore.setState({
                selectedAgentScope: targetAgentId,
                ctxInspectorAgentId: targetAgentId,
              });
            }
          }
          return;
        }
        if (lastAppliedHostChildRouteId && !routeMatch?.isChildRoute) {
          const restoreCtxId =
            preChildCtxInspectorAgentId === 'main' || preChildCtxInspectorAgentId === 'auto'
              ? preChildCtxInspectorAgentId
              : defaultCtxId;
          lastAppliedHostChildRouteId = '';
          preChildCtxInspectorAgentId = '';
          const uiSt = uiStore.getState();
          if (uiSt.selectedAgentScope !== 'all' || uiSt.ctxInspectorAgentId !== restoreCtxId) {
            uiStore.setState({ selectedAgentScope: 'all', ctxInspectorAgentId: restoreCtxId });
          }
          lastActiveCascadeId = currentCascadeId;
          return;
        }
      } else if (lastAppliedHostChildRouteId) {
        lastAppliedHostChildRouteId = '';
        preChildCtxInspectorAgentId = '';
      }

      if (lastActiveCascadeId && currentCascadeId !== lastActiveCascadeId) {
        lastActiveCascadeId = currentCascadeId;
        preChildCtxInspectorAgentId = '';
        const uiSt = uiStore.getState();
        if (uiSt.selectedAgentScope !== 'all' || uiSt.ctxInspectorAgentId !== defaultCtxId) {
          uiStore.setState({ selectedAgentScope: 'all', ctxInspectorAgentId: defaultCtxId });
        }
      } else {
        lastActiveCascadeId = currentCascadeId;
      }
    }

    function renderHeaderState() {
      const telSt = telemetryStore.getState();
      const uiSt = uiStore.getState();
      const telemetry = telSt.telemetry;
      if (!uiSt.monitorVisible) return;

      patchAttr(refreshBtn, 'aria-label', t('header.ariaRefresh'));
      patchAttr(zoomOutBtn, 'aria-label', t('header.zoomOut'));
      patchAttr(zoomResetBtn, 'aria-label', t('header.zoomReset'));
      patchAttr(zoomInBtn, 'aria-label', t('header.zoomIn'));
      patchAttr(zoomGroupEl, 'aria-label', t('header.zoomAria'));
      if (telemetry?.settings?.panelZoom !== undefined) {
        currentPanelZoom = normalizePanelZoom(telemetry.settings.panelZoom);
      }
      syncZoomControls();

      const ep = telemetry?.endpoint;
      const isRemoteEndpoint = Boolean(ep?.isRemote);
      patchAttr(sshBadge, 'hidden', !isRemoteEndpoint);
      if (isRemoteEndpoint) {
        const epLabel = String(ep?.label || 'SSH').trim();
        patchAttr(sshBadge, 'title', epLabel && epLabel !== 'SSH' ? `SSH · ${epLabel}` : 'SSH');
      }

      const actConv = telemetry?.activeConversation;
      const convs = telemetry?.conversations || [];
      const hostRouteId = telSt.hostRouteConversationId || '';
      const routeMatch = hostRouteId ? resolveHostRouteMatch(telemetry, hostRouteId) : null;
      const hostMatchedConv = routeMatch?.rootConv || null;
      const childRouteBadge =
        routeMatch?.isChildRoute && routeMatch.childAgent
          ? formatAgentBadgeText(routeMatch.childAgent)
          : '';
      const hostBaseTitle = compactInlineUuids(
        hostMatchedConv?.title || hostRouteId.slice(0, 8)
      );
      const hostDisplayTitle = childRouteBadge
        ? `${hostBaseTitle} · ${childRouteBadge}`
        : hostBaseTitle;
      const defaultTriggerLabel = hostRouteId
        ? t('header.currentWindowNamed', {
            title: hostDisplayTitle,
          })
        : convs[0]?.title
          ? t('header.latestNamed', { title: compactInlineUuids(convs[0].title) })
          : t('header.followLatest');

      const lockedId = telSt.selectedConversationId;
      const defaultMenuLabel = hostRouteId
        ? t('header.followCurrentWindow')
        : t('header.followLatest');

      const options = [
        {
          value: '',
          label: defaultMenuLabel,
          shortLabel: defaultTriggerLabel,
          meta: t('header.autoFollowBadge'),
          dividerAfter: convs.length > 0 || Boolean(lockedId),
          ...(hostMatchedConv?.swarmTitle ? { title: hostMatchedConv.swarmTitle } : {}),
        },
        ...convs.map((c) => {
          const rawTitle = c.title || c.cascadeId.slice(0, 8);
          const cleanLabel = compactInlineUuids(rawTitle);
          const wsName = String(c?.workspaceName || '').trim();
          const optTitle = formatConvOptionTitle(c);
          return {
            value: c.cascadeId,
            label: cleanLabel,
            meta: formatCompactConvStepsMeta(c),
            dimMeta: resolveConvTotalSteps(c) === 0,
            searchText: `${rawTitle} ${wsName} ${c.workspacePath || ''} ${c.swarmTitle || ''}`,
            ...(optTitle ? { title: optTitle } : {}),
          };
        }),
      ];
      if (lockedId && !convs.some((c) => c.cascadeId === lockedId)) {
        const isLoadedLocked = actConv?.cascadeId === lockedId;
        const rawLockedTitle =
          isLoadedLocked && actConv?.title
            ? actConv.title
            : t('header.lockedSession', { id: String(lockedId).slice(0, 8) });
        const lockedLabel = compactInlineUuids(rawLockedTitle);
        const lockedWs = isLoadedLocked ? String(actConv?.workspaceName || '').trim() : '';
        const lockedMeta = isLoadedLocked ? formatCompactConvStepsMeta(actConv) : t('header.lockedMeta');
        options.splice(1, 0, {
          value: lockedId,
          label: lockedLabel,
          meta: lockedMeta,
          searchText: `${rawLockedTitle} ${lockedWs}`,
        });
      }
      convSelect.setProps({
        modelValue: telSt.selectedConversationId,
        placeholder: t('header.followLatest'),
        searchPlaceholder: t('header.searchSessionPlaceholder'),
        options,
      });

      const hasSubagents = Boolean(actConv?.hasSubagents || (actConv?.subagentCount || 0) > 0);
      const aggregated = actConv?.aggregated;

      const isSyncing = telSt.syncState === 'syncing';
      const isSynced = telSt.syncState === 'synced';
      const isError = telSt.syncState === 'error';
      const isRunning = Boolean(aggregated?.isRunning || telemetry?.activeConversation?.isRunning);
      const quotaMeta = telemetry?.quotas?.meta;
      const quotaStale = Boolean(quotaMeta?.refreshFailed || quotaMeta?.isStale);

      patchClasses(refreshBtn, { 'is-spinning': isSyncing });
      patchAttr(refreshBtn, 'disabled', isSyncing);

      if (isSyncing) {
        patchSvgIcon(statusIcon, 'refresh');
        patchText(statusText, t('header.statusSyncing'));
        patchClasses(statusTag, {
          'state-running': false,
          'state-synced': true,
          'state-warn': false,
        });
      } else if (isSynced) {
        patchSvgIcon(statusIcon, 'check');
        patchText(statusText, t('header.statusSynced'));
        patchClasses(statusTag, {
          'state-running': false,
          'state-synced': true,
          'state-warn': false,
        });
      } else if (isError) {
        patchSvgIcon(statusIcon, 'warning');
        patchText(statusText, t('header.statusRetrying'));
        patchClasses(statusTag, {
          'state-running': false,
          'state-synced': false,
          'state-warn': true,
        });
      } else if (isRunning) {
        const runningAgent = (telemetry?.activeConversation?.agents || []).find((a) => a.isRunning);
        const runSuffix =
          hasSubagents && runningAgent ? ` · ${formatAgentBadgeText(runningAgent)}` : '';
        patchSvgIcon(statusIcon, 'bolt');
        patchText(statusText, t('header.statusGenerating', { suffix: runSuffix }));
        patchClasses(statusTag, {
          'state-running': true,
          'state-synced': false,
          'state-warn': false,
        });
      } else if (quotaStale) {
        patchSvgIcon(statusIcon, 'warning');
        patchText(
          statusText,
          quotaMeta?.hasOfficialData ? t('header.statusQuotaCached') : t('header.statusQuotaOffline')
        );
        patchClasses(statusTag, {
          'state-running': false,
          'state-synced': false,
          'state-warn': true,
        });
      } else {
        patchSvgIcon(statusIcon, 'pulse');
        patchText(statusText, t('header.statusLive'));
        patchClasses(statusTag, {
          'state-running': false,
          'state-synced': false,
          'state-warn': false,
        });
      }
    }

    const unsubTelemetry = telemetryStore.subscribe(
      (st) => ({
        selectedConversationId: st.selectedConversationId,
        hostRouteConversationId: st.hostRouteConversationId,
        syncState: st.syncState,
        telemetry: st.telemetry,
      }),
      (slice) => {
        syncSessionScopeOnCascadeChange(slice.telemetry, slice);
        renderHeaderState();
      }
    );

    const unsubI18n = i18nStore.subscribe(
      (st) => st.locale,
      () => renderHeaderState()
    );
    const unsubVisibility = uiStore.subscribe(
      (st) => st.monitorVisible,
      (visible) => {
        if (visible) renderHeaderState();
      },
      { immediate: false }
    );

    onCleanup(() => {
      unsubTelemetry();
      unsubI18n();
      unsubVisibility();
      convSelect.destroy();
    });

    return {
      el: headerEl,
      refs: { convSelect, statusTag, refreshBtn, zoomOutBtn, zoomResetBtn, zoomInBtn, zoomGroupEl },
    };
  },
});

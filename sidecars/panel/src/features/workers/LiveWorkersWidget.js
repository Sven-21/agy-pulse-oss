/**
 * @fileoverview AGY Pulse v0.2 Unified Live Activity & Swarm Workers Card (`LiveWorkersWidget.js`).
 * Collapses to a single quiet status line when idle; expands cleanly when tasks or
 * Swarm subagent workers are running, surfacing inline `step_spike` (>=25 steps),
 * `stalled` (>=180s silent while running), and estimated cost pills.
 */

import { defineComponent } from '../../core/component.js';
import { h, patchAttr, patchClasses, patchText } from '../../core/domPatch.js';
import { formatUsd } from '../../core/formatters.js';
import { t } from '../../i18n/index.js';
import { createSvgIcon } from '../../icons/SvgIcon.js';
import { LiveActivityWidget } from '../../components/widgets/LiveActivityWidget.js';

const STEP_SPIKE_THRESHOLD = 25;
const STALLED_IDLE_MS = 180_000;

export function extractWorkerAlerts(data, nowMs = Date.now()) {
  const alerts = [];
  const seen = new Set();
  const runningConvs = Array.isArray(data?.runningConversations) ? data.runningConversations : [];
  const activeAgents = Array.isArray(data?.activeConversation?.agents)
    ? data.activeConversation.agents
    : [];

  const inspectWorker = (w) => {
    if (!w || typeof w !== 'object' || w.isMain) return;
    const id = String(w.cascadeId || w.agentCascadeId || w.agentId || '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);

    const stepCount = Number(w.stepCount || 0);
    const isRunning = Boolean(w.isRunning ?? w.running);
    const lastTs = Number(
      w.lastActivityMs || w.lastModifiedMs || w.lastStepAtMs || w.liveActivity?.updatedAtMs || 0
    );
    const idleMs = lastTs > 0 ? Math.max(0, nowMs - lastTs) : 0;
    const costUsd = Number(w.sessionCostUsd ?? w.costUsd ?? w.estimatedCostUsd ?? 0);
    const role = String(
      w.customRole || w.agentCustomRole || w.role || w.agentLabel || w.agentBadge || w.title || 'Worker'
    );

    const flags = [];
    if (stepCount >= STEP_SPIKE_THRESHOLD) flags.push('step_spike');
    if (isRunning && lastTs > 0 && idleMs >= STALLED_IDLE_MS) flags.push('stalled');

    if (flags.length > 0 || isRunning) {
      alerts.push({
        id,
        role,
        stepCount,
        isRunning,
        costUsd: Number.isFinite(costUsd) && costUsd > 0 ? costUsd : null,
        flags,
      });
    }
  };

  for (const agent of activeAgents) inspectWorker(agent);
  for (const rc of runningConvs) {
    if (Array.isArray(rc?.subagents)) {
      for (const sub of rc.subagents) inspectWorker(sub);
    }
  }
  return alerts;
}

export const LiveWorkersWidget = defineComponent({
  name: 'LiveWorkersWidget',
  setup({ props, onCleanup }) {
    const idleDotEl = h('span', { className: 'live-quiet-dot', 'aria-hidden': 'true' });
    const idleTextEl = h('span', { className: 'live-quiet-text', text: t('liveWorkers.idleLine') });
    const quietStripEl = h('section', { className: 'panel live-quiet-strip', 'data-widget': 'live' }, [
      idleDotEl,
      idleTextEl,
    ]);

    const alertStripEl = h('div', { className: 'live-worker-alerts', hidden: true });
    const innerActivity = LiveActivityWidget({
      interactive: props.interactive !== false,
      isVisibleFn: props.isVisibleFn,
      preview: Boolean(props.preview),
      getCtxAgentId: props.getCtxAgentId,
    });

    const activeWrapEl = h('div', { className: 'live-workers-active-wrap', hidden: true }, [
      alertStripEl,
      innerActivity.el,
    ]);

    const rootEl = h('div', { className: 'live-workers-host' }, [quietStripEl, activeWrapEl]);

    function renderAlertPills(workers) {
      while (alertStripEl.firstChild) alertStripEl.removeChild(alertStripEl.firstChild);
      const flagged = workers.filter((w) => w.flags.length > 0 || (w.isRunning && w.costUsd));
      if (flagged.length === 0) {
        patchAttr(alertStripEl, 'hidden', true);
        return;
      }
      patchAttr(alertStripEl, 'hidden', false);
      for (const w of flagged.slice(0, 6)) {
        const pills = [];
        if (w.flags.includes('step_spike')) {
          pills.push(
            h('span', {
              className: 'worker-pill is-warn',
              text: t('liveWorkers.stepSpike', { count: w.stepCount }),
            })
          );
        }
        if (w.flags.includes('stalled')) {
          pills.push(
            h('span', {
              className: 'worker-pill is-danger',
              text: t('liveWorkers.stalled'),
            })
          );
        }
        if (w.costUsd !== null) {
          pills.push(
            h('span', {
              className: 'worker-pill is-cost',
              text: formatUsd(w.costUsd),
            })
          );
        }
        alertStripEl.appendChild(
          h('div', { className: 'worker-alert-row' }, [
            createSvgIcon('pulse', { size: 11 }),
            h('span', { className: 'worker-alert-role', text: w.role }),
            ...pills,
          ])
        );
      }
    }

    function update({ data = null, minuteTick = undefined } = {}) {
      const runningConvs = Array.isArray(data?.runningConversations) ? data.runningConversations : [];
      const activeRunning = Boolean(
        data?.activeConversation?.isRunning || data?.activeConversation?.aggregated?.isRunning
      );
      const workers = extractWorkerAlerts(data);
      const hasActivity = runningConvs.length > 0 || activeRunning || workers.length > 0;

      patchAttr(quietStripEl, 'hidden', hasActivity);
      patchAttr(activeWrapEl, 'hidden', !hasActivity);
      patchClasses(rootEl, { 'is-idle': !hasActivity, 'is-active': hasActivity });

      if (!hasActivity) {
        patchText(idleTextEl, t('liveWorkers.idleLine'));
        innerActivity.refs.pauseTicker?.();
        return;
      }

      renderAlertPills(workers);
      innerActivity.refs.update({ data, minuteTick });
    }

    onCleanup(() => {
      innerActivity.destroy();
    });

    return {
      el: rootEl,
      refs: {
        update,
        quietStripEl,
        activeWrapEl,
        alertStripEl,
        innerActivity,
        pauseTicker: () => innerActivity.refs.pauseTicker?.(),
        resumeTicker: () => innerActivity.refs.resumeTicker?.(),
      },
    };
  },
});

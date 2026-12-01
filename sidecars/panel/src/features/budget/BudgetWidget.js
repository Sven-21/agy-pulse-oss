/**
 * @fileoverview AGY Pulse v0.2 Hero Budget & Quota Card (`BudgetWidget.js`).
 * Shows tightest remaining % (26px tabular mono), 1-sentence burn-rate forecast,
 * compact 1-row-per-pool remaining bars with unified threshold tones, and an
 * expandable details drawer preserving full QuotaPoolsWidget cycle/reservation/rate telemetry.
 */

import { defineComponent } from '../../core/component.js';
import { h, patchAttr, patchClasses, patchStyleVar, patchText } from '../../core/domPatch.js';
import { formatCountdown } from '../../core/formatters.js';
import { getEffectiveLocale, t } from '../../i18n/index.js';
import { createSvgIcon } from '../../icons/SvgIcon.js';
import {
  normalizeQuotaThresholds,
  resolveQuotaToneClass,
  resolveTightestQuotaWindow,
} from '../../../shared/quota-thresholds.mjs';
import { QuotaPoolsWidget } from '../../components/widgets/QuotaPoolsWidget.js';

function formatTierShortBadge(account) {
  const tier = String(account?.tierBadge || account?.tier || '').trim();
  if (!tier) return '';
  if (/ultra.*20x|20x/i.test(tier)) return 'Ultra 20x';
  if (/ultra.*5x|5x|ultra-lite/i.test(tier)) return 'Ultra 5x';
  if (/ultra/i.test(tier)) return 'Ultra';
  if (/pro/i.test(tier)) return 'Pro';
  if (/free/i.test(tier)) return 'Free';
  return tier.slice(0, 18);
}

function createCompactPoolRow() {
  const nameEl = h('span', { className: 'budget-pool-name', text: '' });
  const pctEl = h('span', { className: 'budget-pool-pct', text: '—' });
  const resetEl = h('span', { className: 'budget-pool-reset', text: '' });
  const fillEl = h('div', { className: 'budget-pool-bar-fill' });
  const trackEl = h('div', { className: 'budget-pool-bar-track' }, [fillEl]);
  const el = h('div', { className: 'budget-pool-row' }, [
    h('div', { className: 'budget-pool-row-head' }, [nameEl, h('span', { className: 'budget-pool-meta' }, [resetEl, pctEl])]),
    trackEl,
  ]);
  return { el, nameEl, pctEl, resetEl, fillEl };
}

export const BudgetWidget = defineComponent({
  name: 'BudgetWidget',
  setup({ props, onCleanup }) {
    let detailsExpanded = false;
    let latestData = null;

    const titleEl = h('span', { text: t('budget.title') });
    const tierBadgeEl = h('span', { className: 'budget-tier-badge', hidden: true, text: '' });
    const expandBtnText = h('span', { text: t('budget.detailsShow') });
    const expandBtn = h(
      'button',
      {
        type: 'button',
        className: 'budget-expand-btn',
        'aria-expanded': 'false',
        onClick: () => {
          detailsExpanded = !detailsExpanded;
          syncExpandState();
        },
      },
      [expandBtnText]
    );

    const heroPctEl = h('div', { className: 'budget-hero-pct', text: '—' });
    const heroLabelEl = h('span', { className: 'budget-hero-label', text: t('budget.tightestLabel') });
    const heroResetEl = h('span', { className: 'budget-hero-reset', text: '' });
    const forecastEl = h('p', { className: 'budget-forecast-line', text: t('budget.forecastCollecting') });

    const heroBlock = h('div', { className: 'budget-hero-block' }, [
      h('div', { className: 'budget-hero-main' }, [
        heroPctEl,
        h('div', { className: 'budget-hero-meta' }, [heroLabelEl, heroResetEl]),
      ]),
      forecastEl,
    ]);

    const compactListEl = h('div', { className: 'budget-compact-list' });
    const rowPool = [];

    const detailsQuotaWidget = QuotaPoolsWidget({ compactHover: Boolean(props.compactHover) });
    const detailsWrapEl = h('div', { className: 'budget-details-drawer', hidden: true }, [
      detailsQuotaWidget.el,
    ]);

    const rootEl = h('section', { className: 'panel budget-card', 'data-widget': 'budget' }, [
      h('div', { className: 'panel-header' }, [
        h('span', { className: 'panel-title' }, [
          createSvgIcon('bolt', { size: 13 }),
          titleEl,
          tierBadgeEl,
        ]),
        expandBtn,
      ]),
      heroBlock,
      compactListEl,
      detailsWrapEl,
    ]);

    function syncExpandState() {
      patchAttr(detailsWrapEl, 'hidden', !detailsExpanded);
      patchAttr(expandBtn, 'aria-expanded', detailsExpanded ? 'true' : 'false');
      patchText(expandBtnText, detailsExpanded ? t('budget.detailsHide') : t('budget.detailsShow'));
      if (detailsExpanded && latestData) {
        detailsQuotaWidget.refs.update({ data: latestData });
      }
    }

    function update({ data = null, minuteTick = undefined } = {}) {
      latestData = data;
      patchText(titleEl, t('budget.title'));
      patchText(expandBtnText, detailsExpanded ? t('budget.detailsHide') : t('budget.detailsShow'));

      const tierStr = formatTierShortBadge(data?.account);
      patchAttr(tierBadgeEl, 'hidden', !tierStr);
      if (tierStr) patchText(tierBadgeEl, tierStr);

      const thresholds = normalizeQuotaThresholds(data?.settings?.quotaThresholds);
      const pools = Array.isArray(data?.quotas?.pools) ? data.quotas.pools : [];
      const tightest = resolveTightestQuotaWindow(pools, thresholds);
      const isEn = getEffectiveLocale() === 'en-US';

      if (tightest && Number.isFinite(tightest.remainingPct)) {
        const rounded = Math.round(tightest.remainingPct);
        const tone = resolveQuotaToneClass(tightest.remainingPct, thresholds);
        patchText(heroPctEl, `${rounded}%`);
        patchClasses(heroPctEl, {
          'tone-ok': tone === 'ok',
          'tone-warn': tone === 'warn',
          'tone-danger': tone === 'danger',
        });
        patchText(
          heroLabelEl,
          `${tightest.poolLabel || tightest.poolKey || ''} · ${tightest.windowKind === 'weekly' ? t('budget.windowWeekly') : t('budget.window5h')}`
        );
        const resetCountdown = tightest.resetTime ? formatCountdown(tightest.resetTime) : '';
        patchText(
          heroResetEl,
          resetCountdown ? t('budget.resetsIn', { time: resetCountdown }) : ''
        );
      } else {
        patchText(heroPctEl, '—');
        patchClasses(heroPctEl, { 'tone-ok': false, 'tone-warn': false, 'tone-danger': false });
        patchText(heroLabelEl, t('budget.tightestLabel'));
        patchText(heroResetEl, '');
      }

      const forecast = data?.quotas?.forecast || null;
      if (forecast) {
        const msg = isEn
          ? forecast.en || forecast.messageEn
          : forecast.zh || forecast.messageZh;
        patchText(forecastEl, msg || t('budget.forecastCollecting'));
        patchClasses(forecastEl, {
          'is-warn': forecast.status === 'depletes_before_reset',
          'is-ok': forecast.status === 'safe_until_reset',
        });
      } else {
        patchText(forecastEl, t('budget.forecastCollecting'));
        patchClasses(forecastEl, { 'is-warn': false, 'is-ok': false });
      }

      // Sync compact 1-row-per-pool remaining bars
      while (rowPool.length < pools.length) {
        const row = createCompactPoolRow();
        rowPool.push(row);
        compactListEl.appendChild(row.el);
      }
      for (let i = 0; i < rowPool.length; i += 1) {
        const row = rowPool[i];
        const pool = pools[i];
        if (!pool) {
          patchAttr(row.el, 'hidden', true);
          continue;
        }
        patchAttr(row.el, 'hidden', false);
        const rem = Number.isFinite(Number(pool.remainingPct))
          ? Math.max(0, Math.min(100, Number(pool.remainingPct)))
          : Number.isFinite(Number(pool.weeklyRemainingPct))
            ? Math.max(0, Math.min(100, Number(pool.weeklyRemainingPct)))
            : null;
        const tone = rem === null ? 'neutral' : resolveQuotaToneClass(rem, thresholds);
        patchText(row.nameEl, String(pool.poolLabel || pool.poolKey || 'Pool'));
        patchText(row.pctEl, rem === null ? '—' : `${Math.round(rem)}%`);
        const cd = pool.resetTime ? formatCountdown(pool.resetTime) : '';
        patchText(row.resetEl, cd ? `↻ ${cd}` : '');
        patchStyleVar(row.fillEl, '--bar-pct', rem === null ? '0%' : `${rem}%`);
        patchClasses(row.fillEl, {
          'tone-ok': tone === 'ok',
          'tone-warn': tone === 'warn',
          'tone-danger': tone === 'danger',
        });
        patchClasses(row.pctEl, {
          'tone-ok': tone === 'ok',
          'tone-warn': tone === 'warn',
          'tone-danger': tone === 'danger',
        });
      }

      if (detailsExpanded) {
        detailsQuotaWidget.refs.update({ data, minuteTick });
      }
    }

    onCleanup(() => {
      detailsQuotaWidget.destroy();
    });

    return {
      el: rootEl,
      refs: {
        update,
        expandBtn,
        heroPctEl,
        forecastEl,
        detailsWrapEl,
        detailsQuotaWidget,
        setExpanded: (v) => {
          detailsExpanded = Boolean(v);
          syncExpandState();
        },
        isExpanded: () => detailsExpanded,
      },
    };
  },
});

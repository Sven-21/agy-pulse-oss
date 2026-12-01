/**
 * @fileoverview Preferences Tab 3: `SettingsDataTab.js` ("Data" / "数据").
 * Consolidates Weekly Budget Mode & Limits, Local Trajectory Cache Rebuild,
 * Portable JSON Settings Backup/Import, and Quota Reservation tracking/log export.
 */

import { defineComponent } from '../../core/component.js';
import { h, patchAttr, patchText } from '../../core/domPatch.js';
import { createSvgIcon } from '../../icons/SvgIcon.js';
import { setI18nLanguage, t } from '../../i18n/index.js';
import {
  buildExportableSettingsJson,
  parseImportedSettingsJson,
} from '../../core/settingsBackup.js';
import {
  copyTextWithFeedback,
  exportTextFileWithFeedback,
} from '../../core/fileExportClient.js';
import { normalizeWeeklyLimitMode } from '../../../shared/settings-normalization.mjs';
import {
  fetchQuotaReservationLog,
  normalizeClientExperimentalQuotaReservation,
  rebuildTrajectoryCache,
  saveSettingsPatch,
} from '../../store/telemetryStore.js';
import { CustomNumberInput } from '../../components/ui/CustomNumberInput.js';
import { SegmentedControl } from '../../components/ui/SegmentedControl.js';
import { ToggleSwitch } from '../../components/ui/ToggleSwitch.js';

function getWeeklyModeOptions() {
  return [
    { value: 'auto', label: t('settings.data.weeklyAuto') },
    { value: 'custom_tokens', label: t('settings.data.weeklyTokens') },
    { value: 'custom_cost', label: t('settings.data.weeklyCost') },
  ];
}

function formatQuotaReservationLogForClipboard(snapshot) {
  const safe = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const buckets = Array.isArray(safe.buckets) ? safe.buckets : [];
  const events = Array.isArray(safe.events) ? safe.events : [];
  const bucketLines = buckets.map((b) => `    ${JSON.stringify(b)}`).join(',\n');
  const eventLines = events.map((e) => `    ${JSON.stringify(e)}`).join(',\n');
  return [
    '{',
    `  "generatedAt": ${JSON.stringify(safe.generatedAt || new Date().toISOString())},`,
    `  "count": ${events.length},`,
    `  "buckets": [${bucketLines ? `\n${bucketLines}\n  ` : ''}],`,
    `  "events": [${eventLines ? `\n${eventLines}\n  ` : ''}]`,
    '}',
  ].join('\n');
}

export const SettingsDataTab = defineComponent({
  name: 'SettingsDataTab',
  setup({ onCleanup }) {
    let latestSettings = null;
    let draftWeeklyMode = 'auto';
    let draftWeeklyTokensM = 50;
    let draftWeeklyCostUsd = 50;
    let draftExperimentalQuotaReservation = true;
    let statusTimer = null;
    let isRebuilding = false;
    let isImportingSettings = false;
    let isExportingReserveLog = false;

    const statusMsg = h('span', { className: 'text-muted settings-panel-status', text: '' });

    function showFeedback(text, autoClearMs = 2400) {
      if (statusTimer) {
        clearTimeout(statusTimer);
        statusTimer = null;
      }
      patchText(statusMsg, text);
      if (text && autoClearMs > 0) {
        statusTimer = setTimeout(() => {
          statusTimer = null;
          patchText(statusMsg, '');
        }, autoClearMs);
      }
    }

    // --- Card 1: Weekly Budget Mode & Limits ---
    const budgetTitleEl = h('span', { text: t('settings.data.budgetTitle') });
    const weeklyModeLabelEl = h('span', { className: 'form-label', text: t('settings.data.weeklyMode') });
    const weeklyTokensLabelEl = h('span', { className: 'form-label', text: t('settings.data.weeklyTokenLimit') });
    const weeklyCostLabelEl = h('span', { className: 'form-label', text: t('settings.data.weeklyCostLimit') });

    const weeklyModeSwitch = SegmentedControl({
      ariaLabel: t('settings.data.weeklyMode'),
      modelValue: draftWeeklyMode,
      options: getWeeklyModeOptions(),
      onUpdateModelValue: async (val) => {
        draftWeeklyMode = normalizeWeeklyLimitMode(val);
        syncWeeklyRows();
        showFeedback(t('settings.saving'), 0);
        try {
          await saveSettingsPatch({ weeklyLimitMode: draftWeeklyMode });
          showFeedback(t('settings.saved'), 1500);
        } catch {
          if (latestSettings) renderSettings(latestSettings);
          showFeedback(t('settings.saveFailed'), 2500);
        }
      },
    });

    const weeklyTokensInput = CustomNumberInput({
      modelValue: draftWeeklyTokensM,
      min: 1,
      max: 10000,
      step: 5,
      ariaLabel: t('settings.data.weeklyTokenLimit'),
      onUpdateModelValue: async (val) => {
        const m = Math.max(1, Number(val) || 50);
        draftWeeklyTokensM = m;
        showFeedback(t('settings.saving'), 0);
        try {
          await saveSettingsPatch({ weeklyTokenBudget: Math.round(m * 1_000_000) });
          showFeedback(t('settings.saved'), 1500);
        } catch {
          showFeedback(t('settings.saveFailed'), 2500);
        }
      },
    });

    const weeklyCostInput = CustomNumberInput({
      modelValue: draftWeeklyCostUsd,
      min: 1,
      max: 10000,
      step: 5,
      ariaLabel: t('settings.data.weeklyCostLimit'),
      onUpdateModelValue: async (val) => {
        const usd = Math.max(1, Number(val) || 50);
        draftWeeklyCostUsd = usd;
        showFeedback(t('settings.saving'), 0);
        try {
          await saveSettingsPatch({ weeklyCostBudget: usd });
          showFeedback(t('settings.saved'), 1500);
        } catch {
          showFeedback(t('settings.saveFailed'), 2500);
        }
      },
    });

    const weeklyTokensRow = h('div', { className: 'settings-inline-row', hidden: true }, [
      weeklyTokensLabelEl,
      h('span', { className: 'settings-number-wrap' }, [
        weeklyTokensInput.el,
        h('span', { className: 'settings-number-unit', text: 'M' }),
      ]),
    ]);
    const weeklyCostRow = h('div', { className: 'settings-inline-row', hidden: true }, [
      weeklyCostLabelEl,
      h('span', { className: 'settings-number-wrap' }, [
        weeklyCostInput.el,
        h('span', { className: 'settings-number-unit', text: 'USD' }),
      ]),
    ]);

    function syncWeeklyRows() {
      weeklyModeSwitch.setProps({ modelValue: draftWeeklyMode, options: getWeeklyModeOptions() });
      patchAttr(weeklyTokensRow, 'hidden', draftWeeklyMode !== 'custom_tokens');
      patchAttr(weeklyCostRow, 'hidden', draftWeeklyMode !== 'custom_cost');
    }

    const budgetPanel = h('section', { className: 'panel' }, [
      h('div', { className: 'panel-header' }, [
        h('span', { className: 'panel-title' }, [createSvgIcon('bolt', { size: 13 }), budgetTitleEl]),
        statusMsg,
      ]),
      h('div', { className: 'form-row' }, [weeklyModeLabelEl, weeklyModeSwitch.el]),
      weeklyTokensRow,
      weeklyCostRow,
    ]);

    // --- Card 2: Cache & Backup ---
    const maintTitleEl = h('span', { text: t('settings.oth.maintTitle') });
    const cacheLabelEl = h('span', { className: 'settings-action-title', text: t('settings.oth.cacheLabel') });
    const cacheDescEl = h('span', { className: 'settings-action-desc', text: t('settings.oth.cacheDesc') });
    const rebuildBtnText = h('span', { text: t('settings.oth.rebuildBtn') });
    const rebuildCacheBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn-secondary',
        onClick: async () => {
          if (isRebuilding) return;
          isRebuilding = true;
          patchAttr(rebuildCacheBtn, 'disabled', true);
          patchText(rebuildBtnText, t('settings.oth.rebuildingBtn'));
          showFeedback(t('settings.oth.rebuildingBtn'), 0);
          try {
            const res = await rebuildTrajectoryCache();
            showFeedback(res?.ok !== false ? t('settings.oth.rebuildDone') : t('settings.oth.rebuildFailed'), 2800);
          } catch {
            showFeedback(t('settings.oth.rebuildFailed'), 3000);
          } finally {
            isRebuilding = false;
            patchAttr(rebuildCacheBtn, 'disabled', false);
            patchText(rebuildBtnText, t('settings.oth.rebuildBtn'));
          }
        },
      },
      [createSvgIcon('refresh', { size: 12 }), rebuildBtnText]
    );

    const backupLabelEl = h('span', { className: 'settings-action-title', text: t('settings.oth.backupLabel') });
    const backupDescEl = h('span', { className: 'settings-action-desc', text: t('settings.oth.backupDesc') });
    const exportJsonBtnText = h('span', { text: t('settings.oth.exportJsonBtn') });
    const importJsonBtnText = h('span', { text: t('settings.oth.importJsonBtn') });

    async function applyImportedSettingsText(rawText) {
      const parsed = parseImportedSettingsJson(rawText);
      if (!parsed.ok) {
        showFeedback(t('settings.oth.importInvalid'), 3200);
        return false;
      }
      isImportingSettings = true;
      patchAttr(importJsonBtn, 'disabled', true);
      showFeedback(t('settings.saving'), 0);
      try {
        await saveSettingsPatch(parsed.patch);
        if (parsed.patch.language) setI18nLanguage(parsed.patch.language);
        showFeedback(t('settings.oth.importDone', { count: parsed.appliedCount }), 2800);
        return true;
      } catch {
        showFeedback(t('settings.saveFailed'), 2800);
        return false;
      } finally {
        isImportingSettings = false;
        patchAttr(importJsonBtn, 'disabled', false);
      }
    }

    const importFileInput = h('input', {
      type: 'file',
      accept: '.json,application/json',
      className: 'settings-hidden-file-input',
      hidden: true,
    });
    importFileInput.addEventListener?.('change', async () => {
      const file = importFileInput.files?.[0];
      importFileInput.value = '';
      if (!file || isImportingSettings) return;
      try {
        const text = typeof file.text === 'function' ? await file.text() : String(file.content || '');
        await applyImportedSettingsText(text);
      } catch {
        showFeedback(t('settings.oth.importInvalid'), 3200);
      }
    });

    const exportJsonBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn-secondary',
        onClick: async () => {
          const json = buildExportableSettingsJson(latestSettings || {});
          const res = await exportTextFileWithFeedback(
            'agy-pulse-settings.json',
            json,
            'application/json;charset=utf-8'
          );
          if (res?.ok) {
            showFeedback(
              res.filePath ? `${t('settings.oth.exportDone')} · ${res.filePath}` : t('settings.oth.exportDone'),
              3500
            );
          }
        },
      },
      [createSvgIcon('download', { size: 12 }), exportJsonBtnText]
    );

    const importJsonBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn-secondary',
        onClick: () => {
          if (!isImportingSettings) importFileInput.click?.();
        },
      },
      [createSvgIcon('upload', { size: 12 }), importJsonBtnText]
    );

    const dataMaintPanel = h('section', { className: 'panel' }, [
      h('div', { className: 'panel-header' }, [
        h('span', { className: 'panel-title' }, [createSvgIcon('refresh', { size: 13 }), maintTitleEl]),
      ]),
      h('div', { className: 'settings-action-block' }, [
        h('div', { className: 'settings-action-info' }, [cacheLabelEl, cacheDescEl]),
        rebuildCacheBtn,
      ]),
      h('div', { className: 'settings-action-block' }, [
        h('div', { className: 'settings-action-info' }, [backupLabelEl, backupDescEl]),
        h('div', { className: 'settings-backup-actions' }, [exportJsonBtn, importJsonBtn, importFileInput]),
      ]),
    ]);

    // --- Card 3: Quota Reservation Tracking ---
    const expTitleEl = h('span', { text: t('settings.oth.expTitle') });
    const quotaReserveLabelEl = h('span', { className: 'settings-action-title', text: t('settings.oth.quotaReserveLabel') });
    const quotaReserveDescEl = h('span', { className: 'settings-action-desc', text: t('settings.oth.quotaReserveDesc') });
    const quotaReserveLogLabelEl = h('span', { className: 'settings-action-title', text: t('settings.oth.quotaReserveLogLabel') });
    const quotaReserveLogDescEl = h('span', { className: 'settings-action-desc', text: t('settings.oth.quotaReserveLogDesc') });
    const exportReserveLogBtnText = h('span', { text: t('settings.oth.exportReserveLogBtn') });

    const quotaReserveToggle = ToggleSwitch({
      modelValue: 'on',
      ariaLabelKey: 'settings.oth.quotaReserveLabel',
      preset: 'enable',
      onUpdateModelValue: async (val) => {
        const nextEnabled = val === 'on';
        draftExperimentalQuotaReservation = nextEnabled;
        quotaReserveToggle.setProps({ modelValue: nextEnabled ? 'on' : 'off' });
        showFeedback(t('settings.saving'), 0);
        try {
          await saveSettingsPatch({ experimentalQuotaReservation: nextEnabled });
          showFeedback(t('settings.saved'), 1500);
        } catch {
          if (latestSettings) renderSettings(latestSettings);
          showFeedback(t('settings.saveFailed'), 2500);
        }
      },
    });

    const exportReserveLogBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn-secondary',
        onClick: async () => {
          if (isExportingReserveLog) return;
          isExportingReserveLog = true;
          patchAttr(exportReserveLogBtn, 'disabled', true);
          try {
            const snapshot = await fetchQuotaReservationLog();
            const text = formatQuotaReservationLogForClipboard(snapshot);
            const count = Array.isArray(snapshot?.events) ? snapshot.events.length : 0;
            const msg = count > 0
              ? t('settings.oth.exportReserveLogCopied', { count })
              : t('settings.oth.exportReserveLogEmpty');
            const ok = await copyTextWithFeedback(text, msg);
            showFeedback(ok ? msg : t('settings.oth.exportReserveLogFailed'), 2800);
          } catch {
            showFeedback(t('settings.oth.exportReserveLogFailed'), 2800);
          } finally {
            isExportingReserveLog = false;
            patchAttr(exportReserveLogBtn, 'disabled', false);
          }
        },
      },
      [createSvgIcon('copy', { size: 12 }), exportReserveLogBtnText]
    );

    const expBadgeEl = h('span', { className: 'settings-experimental-badge', text: t('settings.oth.expBadge') });
    const reservationPanel = h('section', { className: 'panel' }, [
      h('div', { className: 'panel-header' }, [
        h('span', { className: 'panel-title' }, [createSvgIcon('pulse', { size: 13 }), expTitleEl]),
        expBadgeEl,
      ]),
      h('div', { className: 'settings-action-block' }, [
        h('div', { className: 'settings-action-info' }, [quotaReserveLabelEl, quotaReserveDescEl]),
        quotaReserveToggle.el,
      ]),
      h('div', { className: 'settings-action-block' }, [
        h('div', { className: 'settings-action-info' }, [quotaReserveLogLabelEl, quotaReserveLogDescEl]),
        exportReserveLogBtn,
      ]),
    ]);

    const rootEl = h('div', { className: 'settings-tab-stack' }, [
      budgetPanel,
      dataMaintPanel,
      reservationPanel,
    ]);

    function renderSettings(settings) {
      if (!settings) return;
      latestSettings = settings;
      draftWeeklyMode = normalizeWeeklyLimitMode(settings.weeklyLimitMode);
      draftWeeklyTokensM = Math.max(1, Math.round(Number(settings.weeklyTokenBudget || 50_000_000) / 1_000_000));
      draftWeeklyCostUsd = Math.max(1, Number(settings.weeklyCostBudget || 50));
      draftExperimentalQuotaReservation = normalizeClientExperimentalQuotaReservation(
        settings.experimentalQuotaReservation
      );
      weeklyTokensInput.setProps({ modelValue: draftWeeklyTokensM });
      weeklyCostInput.setProps({ modelValue: draftWeeklyCostUsd });
      quotaReserveToggle.setProps({ modelValue: draftExperimentalQuotaReservation ? 'on' : 'off' });
      syncWeeklyRows();
    }

    function refreshLabels() {
      patchText(budgetTitleEl, t('settings.data.budgetTitle'));
      patchText(weeklyModeLabelEl, t('settings.data.weeklyMode'));
      patchText(weeklyTokensLabelEl, t('settings.data.weeklyTokenLimit'));
      patchText(weeklyCostLabelEl, t('settings.data.weeklyCostLimit'));
      patchText(maintTitleEl, t('settings.oth.maintTitle'));
      patchText(cacheLabelEl, t('settings.oth.cacheLabel'));
      patchText(cacheDescEl, t('settings.oth.cacheDesc'));
      if (!isRebuilding) patchText(rebuildBtnText, t('settings.oth.rebuildBtn'));
      patchText(backupLabelEl, t('settings.oth.backupLabel'));
      patchText(backupDescEl, t('settings.oth.backupDesc'));
      patchText(exportJsonBtnText, t('settings.oth.exportJsonBtn'));
      patchText(importJsonBtnText, t('settings.oth.importJsonBtn'));
      patchText(expTitleEl, t('settings.oth.expTitle'));
      patchText(expBadgeEl, t('settings.oth.expBadge'));
      patchText(quotaReserveLabelEl, t('settings.oth.quotaReserveLabel'));
      patchText(quotaReserveDescEl, t('settings.oth.quotaReserveDesc'));
      patchText(quotaReserveLogLabelEl, t('settings.oth.quotaReserveLogLabel'));
      patchText(quotaReserveLogDescEl, t('settings.oth.quotaReserveLogDesc'));
      patchText(exportReserveLogBtnText, t('settings.oth.exportReserveLogBtn'));
      syncWeeklyRows();
    }

    onCleanup(() => {
      if (statusTimer) clearTimeout(statusTimer);
      weeklyModeSwitch.destroy();
      weeklyTokensInput.destroy();
      weeklyCostInput.destroy();
      quotaReserveToggle.destroy();
    });

    return {
      el: rootEl,
      refs: {
        weeklyModeSwitch,
        weeklyTokensInput,
        weeklyCostInput,
        quotaReserveToggle,
        exportReserveLogBtn,
        rebuildCacheBtn,
        exportJsonBtn,
        importJsonBtn,
        importFileInput,
        applyImportedSettingsText,
        renderSettings,
        refreshLabels,
      },
    };
  },
});

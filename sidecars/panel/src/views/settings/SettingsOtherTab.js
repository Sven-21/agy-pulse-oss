// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview Preferences Tab 4: `SettingsOtherTab.js` ("Advanced" / "高级").
 * Houses collapsible disclosure panels for Model Identifier Formatting,
 * Standalone Port, Local Overlay Diagnostics, Read-Only CLI `--print` hint,
 * Bundled Catalog/Version info, and Two-Step Factory Reset.
 */

import { defineComponent } from '../../core/component.js';
import { h, patchAttr, patchClasses, patchText } from '../../core/domPatch.js';
import { createSvgIcon } from '../../icons/SvgIcon.js';
import { setI18nLanguage, t } from '../../i18n/index.js';
import {
  buildExportableSettingsJson,
  parseImportedSettingsJson,
} from '../../core/settingsBackup.js';
import {
  fetchOverlayDiagnostics,
  normalizeClientModelDisplayMode,
  normalizeClientOrchestratorIdMode,
  resetAllSettings,
  saveSettingsPatch,
} from '../../store/telemetryStore.js';
import { CollapsibleSection } from '../../components/settings/CollapsibleSection.js';
import { CustomNumberInput } from '../../components/ui/CustomNumberInput.js';
import { CustomSelect } from '../../components/ui/CustomSelect.js';

function getStepModelDisplayOptions() {
  return [
    { value: 'short', label: t('settings.oth.modelShort') },
    { value: 'upstream', label: t('settings.oth.modelUpstream') },
    { value: 'upstream_compact', label: t('settings.oth.modelUpstreamCompact') },
  ];
}

function getOrchestratorIdDisplayOptions() {
  return [
    { value: 'compact', label: t('settings.oth.orchCompact') },
    { value: 'full', label: t('settings.oth.orchFull') },
  ];
}

export const SettingsOtherTab = defineComponent({
  name: 'SettingsOtherTab',
  setup({ onCleanup }) {
    let draftModelDisplayMode = 'short';
    let draftOrchestratorIdMode = 'compact';
    let draftStandalonePort = 0;
    let latestSettings = null;
    let latestCloudStatus = null;
    let resetConfirmTimer = null;
    let resetConfirmArmed = false;
    let isResetting = false;

    // --- Section 1: Model Identifiers & Standalone Port (collapsed by default) ---
    const modelFormatLabelEl = h('span', { className: 'form-label', text: t('settings.oth.modelFormat') });
    const orchFormatLabelEl = h('span', { className: 'form-label', text: t('settings.oth.orchFormat') });
    const standalonePortLabelEl = h('span', { className: 'form-label', text: t('settings.adv.standalonePort') });

    const stepModelSelect = CustomSelect({
      modelValue: 'short',
      icon: 'table',
      options: getStepModelDisplayOptions(),
      onUpdateModelValue: async (val) => {
        const nextMode = normalizeClientModelDisplayMode(val);
        draftModelDisplayMode = nextMode;
        stepModelSelect.setValue(nextMode);
        modelSection.refs.showStatus(t('settings.saving'), 0);
        try {
          await saveSettingsPatch({ modelDisplayMode: nextMode, showUpstreamModel: nextMode !== 'short' });
          modelSection.refs.showStatus(t('settings.saved'), 1500);
        } catch {
          if (latestSettings) renderSettings(latestSettings);
          modelSection.refs.showStatus(t('settings.saveFailed'), 2500);
        }
      },
    });

    const orchestratorIdSelect = CustomSelect({
      modelValue: 'compact',
      icon: 'layers',
      options: getOrchestratorIdDisplayOptions(),
      onUpdateModelValue: async (val) => {
        const nextMode = normalizeClientOrchestratorIdMode(val);
        draftOrchestratorIdMode = nextMode;
        orchestratorIdSelect.setValue(nextMode);
        modelSection.refs.showStatus(t('settings.saving'), 0);
        try {
          await saveSettingsPatch({ orchestratorIdMode: nextMode });
          modelSection.refs.showStatus(t('settings.saved'), 1500);
        } catch {
          if (latestSettings) renderSettings(latestSettings);
          modelSection.refs.showStatus(t('settings.saveFailed'), 2500);
        }
      },
    });

    const standalonePortInput = CustomNumberInput({
      modelValue: draftStandalonePort,
      min: 0,
      max: 65535,
      step: 1,
      ariaLabel: t('settings.adv.standalonePort'),
      onUpdateModelValue: async (val) => {
        const num = Number(val);
        draftStandalonePort = Number.isInteger(num) && num >= 1024 && num <= 65535 ? num : 0;
        modelSection.refs.showStatus(t('settings.saving'), 0);
        try {
          await saveSettingsPatch({ standalonePort: draftStandalonePort });
          modelSection.refs.showStatus(t('settings.saved'), 1500);
        } catch {
          modelSection.refs.showStatus(t('settings.saveFailed'), 2500);
        }
      },
    });

    const modelSection = CollapsibleSection({
      collapsible: true,
      defaultOpen: false,
      icon: 'sliders',
      title: t('settings.oth.modelTitle'),
      children: [
        h('div', { className: 'form-row' }, [modelFormatLabelEl, stepModelSelect.el]),
        h('div', { className: 'form-row' }, [orchFormatLabelEl, orchestratorIdSelect.el]),
        h('div', { className: 'settings-inline-row' }, [standalonePortLabelEl, standalonePortInput.el]),
      ],
    });

    // --- Section 2: Local Overlay Diagnostics & CLI --print Hint (collapsed by default) ---
    const overlayDiagTextEl = h('p', {
      className: 'settings-hint-text',
      text: t('settings.adv.overlayInactive'),
    });
    const cliPrintHintEl = h('code', {
      className: 'settings-hint-text',
      text: 'node sidecars/panel/cli-statusline.mjs --print',
    });
    const refreshDiagBtn = h('button', {
      type: 'button',
      className: 'btn-secondary',
      text: t('settings.adv.checkOverlayBtn'),
      onClick: async () => {
        const diag = await fetchOverlayDiagnostics();
        renderOverlayDiag(diag);
      },
    });

    const overlaySection = CollapsibleSection({
      collapsible: true,
      defaultOpen: false,
      icon: 'layers',
      title: t('settings.adv.overlayTitle'),
      children: [
        overlayDiagTextEl,
        h('div', { className: 'form-row' }, [
          h('span', { className: 'form-label', text: t('settings.adv.cliHintLabel') }),
          cliPrintHintEl,
        ]),
        refreshDiagBtn,
      ],
    });

    // --- Section 3: Version, Bundled Catalog & Two-Step Reset (collapsed by default) ---
    const versionInfoEl = h('p', {
      className: 'settings-hint-text',
      text: 'AGY Pulse v0.2.0 · GPL-3.0 · Local-only (zero outbound calls)',
    });
    const resetLabelEl = h('span', { className: 'settings-action-title', text: t('settings.oth.resetLabel') });
    const resetDescEl = h('span', { className: 'settings-action-desc', text: t('settings.oth.resetDesc') });
    const resetBtnText = h('span', { text: t('settings.oth.resetAllBtn') });

    function disarmResetConfirm() {
      resetConfirmArmed = false;
      if (resetConfirmTimer) {
        clearTimeout(resetConfirmTimer);
        resetConfirmTimer = null;
      }
      patchClasses(resetAllBtn, { 'btn-danger-confirm': false });
      if (!isResetting) patchText(resetBtnText, t('settings.oth.resetAllBtn'));
    }

    const resetAllBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn-secondary',
        onClick: async () => {
          if (isResetting) return;
          if (!resetConfirmArmed) {
            resetConfirmArmed = true;
            patchClasses(resetAllBtn, { 'btn-danger-confirm': true });
            patchText(resetBtnText, t('settings.oth.resetConfirmBtn'));
            if (resetConfirmTimer) clearTimeout(resetConfirmTimer);
            resetConfirmTimer = setTimeout(disarmResetConfirm, 3000);
            return;
          }
          disarmResetConfirm();
          isResetting = true;
          patchAttr(resetAllBtn, 'disabled', true);
          patchText(resetBtnText, t('settings.oth.resettingBtn'));
          aboutSection.refs.showStatus(t('settings.oth.resettingBtn'), 0);
          try {
            const res = await resetAllSettings();
            setI18nLanguage(res?.settings?.language || 'auto');
            aboutSection.refs.showStatus(t('settings.oth.resetAllDone'), 2800);
          } catch {
            aboutSection.refs.showStatus(t('settings.saveFailed'), 2800);
          } finally {
            isResetting = false;
            patchAttr(resetAllBtn, 'disabled', false);
            patchText(resetBtnText, t('settings.oth.resetAllBtn'));
          }
        },
      },
      [resetBtnText]
    );

    const aboutSection = CollapsibleSection({
      collapsible: true,
      defaultOpen: false,
      icon: 'bolt',
      title: t('settings.adv.aboutTitle'),
      children: [
        versionInfoEl,
        h('div', { className: 'settings-action-block' }, [
          h('div', { className: 'settings-action-info' }, [resetLabelEl, resetDescEl]),
          resetAllBtn,
        ]),
      ],
    });

    const rootEl = h('div', { className: 'settings-tab-stack' }, [
      modelSection.el,
      overlaySection.el,
      aboutSection.el,
    ]);

    function renderOverlayDiag(diag) {
      if (!diag || !diag.active) {
        patchText(overlayDiagTextEl, t('settings.adv.overlayInactive'));
        return;
      }
      const warnCount = Array.isArray(diag.warnings) ? diag.warnings.length : 0;
      patchText(
        overlayDiagTextEl,
        t('settings.adv.overlayActive', {
          feeds: Number(diag.feedCount || 0),
          warnings: warnCount,
        })
      );
    }

    function renderSettings(settings, localOverlay = null, cloudStatus = null) {
      if (localOverlay) renderOverlayDiag(localOverlay);
      if (cloudStatus) {
        latestCloudStatus = cloudStatus;
        const ver = cloudStatus.currentPluginVersion || '0.2.0';
        const count = cloudStatus.modelCount || 0;
        const dateStr = cloudStatus.catalogUpdatedAt ? String(cloudStatus.catalogUpdatedAt).slice(0, 10) : 'bundled';
        patchText(versionInfoEl, `AGY Pulse v${ver} · ${count} models (${dateStr}) · GPL-3.0`);
      }
      if (!settings) return;
      latestSettings = settings;
      draftModelDisplayMode = normalizeClientModelDisplayMode(settings.modelDisplayMode, settings.showUpstreamModel);
      draftOrchestratorIdMode = normalizeClientOrchestratorIdMode(settings.orchestratorIdMode);
      draftStandalonePort = Number(settings.standalonePort || 0);

      stepModelSelect.setProps({ modelValue: draftModelDisplayMode, options: getStepModelDisplayOptions() });
      orchestratorIdSelect.setProps({ modelValue: draftOrchestratorIdMode, options: getOrchestratorIdDisplayOptions() });
      standalonePortInput.setProps({ modelValue: draftStandalonePort });
    }

    // Back-compat helper for direct settings JSON import tests
    async function applyImportedSettingsText(rawText) {
      const parsed = parseImportedSettingsJson(rawText);
      if (!parsed.ok) return false;
      await saveSettingsPatch(parsed.patch);
      if (parsed.patch.language) setI18nLanguage(parsed.patch.language);
      return true;
    }

    function refreshLabels() {
      modelSection.refs.setTitle(t('settings.oth.modelTitle'));
      overlaySection.refs.setTitle(t('settings.adv.overlayTitle'));
      aboutSection.refs.setTitle(t('settings.adv.aboutTitle'));
      patchText(modelFormatLabelEl, t('settings.oth.modelFormat'));
      patchText(orchFormatLabelEl, t('settings.oth.orchFormat'));
      patchText(standalonePortLabelEl, t('settings.adv.standalonePort'));
      patchText(refreshDiagBtn, t('settings.adv.checkOverlayBtn'));
      patchText(resetLabelEl, t('settings.oth.resetLabel'));
      patchText(resetDescEl, t('settings.oth.resetDesc'));
      if (!isResetting) {
        patchText(resetBtnText, resetConfirmArmed ? t('settings.oth.resetConfirmBtn') : t('settings.oth.resetAllBtn'));
      }
      stepModelSelect.setProps({ modelValue: draftModelDisplayMode, options: getStepModelDisplayOptions() });
      orchestratorIdSelect.setProps({ modelValue: draftOrchestratorIdMode, options: getOrchestratorIdDisplayOptions() });
    }

    onCleanup(() => {
      if (resetConfirmTimer) clearTimeout(resetConfirmTimer);
      stepModelSelect.destroy();
      orchestratorIdSelect.destroy();
      standalonePortInput.destroy();
      modelSection.destroy();
      overlaySection.destroy();
      aboutSection.destroy();
    });

    return {
      el: rootEl,
      refs: {
        stepModelSelect,
        orchestratorIdSelect,
        standalonePortInput,
        modelSection,
        overlaySection,
        aboutSection,
        resetAllBtn,
        applyImportedSettingsText,
        buildExportableSettingsJson,
        renderSettings,
        refreshLabels,
      },
    };
  },
});

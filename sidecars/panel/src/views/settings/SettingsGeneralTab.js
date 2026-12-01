// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview Preferences Tab 1: `SettingsGeneralTab.js` ("General" / "常规").
 * Manages UI Language, Theme Accent, 7-step Panel Zoom (`panelZoom`),
 * Density (`comfortable` | `compact`), and Quota Thresholds (`warnPct`, `dangerPct`).
 */

import { defineComponent } from '../../core/component.js';
import {
  applyAppearanceToRoot,
  normalizeClientThemeAccent,
} from '../../core/appearance.js';
import { h, patchText } from '../../core/domPatch.js';
import { createSvgIcon } from '../../icons/SvgIcon.js';
import { normalizeI18nLanguage, setI18nLanguage, t } from '../../i18n/index.js';
import {
  DEFAULT_QUOTA_THRESHOLDS,
  normalizeQuotaThresholds,
} from '../../../shared/quota-thresholds.mjs';
import {
  PANEL_ZOOM_STEPS,
  normalizeDensity,
  normalizePanelZoom,
} from '../../../shared/settings-normalization.mjs';
import {
  saveSettingsPatch,
} from '../../store/telemetryStore.js';
import { ThemeColorPicker } from '../../components/settings/ThemeColorPicker.js';
import { CustomNumberInput } from '../../components/ui/CustomNumberInput.js';
import { SegmentedControl } from '../../components/ui/SegmentedControl.js';

function getLanguageOptions() {
  return [
    { value: 'auto', label: t('settings.gen.langAuto') },
    { value: 'zh-CN', label: t('settings.gen.langZh') },
    { value: 'en-US', label: t('settings.gen.langEn') },
  ];
}

function getDensityOptions() {
  return [
    { value: 'comfortable', label: t('settings.gen.densityComfortable') },
    { value: 'compact', label: t('settings.gen.densityCompact') },
  ];
}

function getZoomOptions() {
  return PANEL_ZOOM_STEPS.map((z) => ({
    value: String(z),
    label: `${Math.round(z * 100)}%`,
  }));
}

export const SettingsGeneralTab = defineComponent({
  name: 'SettingsGeneralTab',
  setup({ props, onCleanup }) {
    let draftLanguage = 'auto';
    let draftThemeAccent = 'host';
    let draftPanelZoom = 1.0;
    let draftDensity = 'comfortable';
    let draftThresholds = { ...DEFAULT_QUOTA_THRESHOLDS };
    let latestSettings = null;
    let appearanceTimer = null;
    let appearanceSaveSeq = 0;

    const appearanceStatusText = h('span', {
      className: 'text-muted',
      style: 'font-size: var(--fs-md);',
      text: '',
    });

    function showAppearanceFeedback(text, autoClearMs = 1500) {
      if (appearanceTimer) {
        clearTimeout(appearanceTimer);
        appearanceTimer = null;
      }
      patchText(appearanceStatusText, text);
      if (text && autoClearMs > 0) {
        appearanceTimer = setTimeout(() => {
          appearanceTimer = null;
          patchText(appearanceStatusText, '');
        }, autoClearMs);
      }
    }

    async function persistGeneralPatch(patch) {
      const saveToken = ++appearanceSaveSeq;
      showAppearanceFeedback(t('settings.saving'), 0);
      try {
        await saveSettingsPatch(patch);
        if (saveToken === appearanceSaveSeq) {
          showAppearanceFeedback(t('settings.saved'), 1500);
        }
        props.onLayoutChange?.();
      } catch {
        if (latestSettings) renderSettings(latestSettings);
        if (saveToken === appearanceSaveSeq) {
          showAppearanceFeedback(t('settings.saveFailed'), 2500);
        }
      }
    }

    const appearanceTitleEl = h('span', { text: t('settings.gen.appearanceTitle') });
    const langLabelEl = h('span', { className: 'form-label', text: t('settings.gen.language') });
    const accentLabelEl = h('span', { className: 'form-label', text: t('settings.gen.themeAccent') });
    const zoomLabelEl = h('span', { className: 'form-label', text: t('settings.gen.panelZoom') });
    const densityLabelEl = h('span', { className: 'form-label', text: t('settings.gen.density') });

    const languageSwitch = SegmentedControl({
      ariaLabel: t('settings.gen.language'),
      modelValue: draftLanguage,
      options: getLanguageOptions(),
      onUpdateModelValue: async (val) => {
        const nextLang = normalizeI18nLanguage(val);
        draftLanguage = nextLang;
        setI18nLanguage(nextLang);
        languageSwitch.setValue(nextLang);
        await persistGeneralPatch({ language: nextLang });
      },
    });

    const themeColorPicker = ThemeColorPicker({
      modelValue: draftThemeAccent,
      onUpdateModelValue: async (val) => {
        const nextAccent = normalizeClientThemeAccent(val);
        draftThemeAccent = nextAccent;
        themeColorPicker.refs.setValue(nextAccent);
        await persistGeneralPatch({ themeAccent: nextAccent });
      },
    });

    const panelZoomSwitch = SegmentedControl({
      ariaLabel: t('settings.gen.panelZoom'),
      modelValue: String(draftPanelZoom),
      options: getZoomOptions(),
      onUpdateModelValue: async (val) => {
        const nextZoom = normalizePanelZoom(Number(val));
        draftPanelZoom = nextZoom;
        panelZoomSwitch.setValue(String(nextZoom));
        if (typeof document !== 'undefined' && document.documentElement) {
          applyAppearanceToRoot(document.documentElement, { ...(latestSettings || {}), panelZoom: nextZoom });
        }
        await persistGeneralPatch({ panelZoom: nextZoom });
      },
    });

    const densitySwitch = SegmentedControl({
      ariaLabel: t('settings.gen.density'),
      modelValue: draftDensity,
      options: getDensityOptions(),
      onUpdateModelValue: async (val) => {
        const nextDensity = normalizeDensity(val);
        draftDensity = nextDensity;
        densitySwitch.setValue(nextDensity);
        if (typeof document !== 'undefined' && document.documentElement) {
          applyAppearanceToRoot(document.documentElement, { ...(latestSettings || {}), density: nextDensity });
        }
        await persistGeneralPatch({ density: nextDensity });
      },
    });

    const appearancePanel = h('section', { className: 'panel' }, [
      h('div', { className: 'panel-header' }, [
        h('span', { className: 'panel-title' }, [
          createSvgIcon('sliders', { size: 13 }),
          appearanceTitleEl,
        ]),
        appearanceStatusText,
      ]),
      h('div', { className: 'form-row' }, [langLabelEl, languageSwitch.el]),
      h('div', { className: 'form-row' }, [accentLabelEl, themeColorPicker.el]),
      h('div', { className: 'form-row' }, [zoomLabelEl, panelZoomSwitch.el]),
      h('div', { className: 'form-row' }, [densityLabelEl, densitySwitch.el]),
    ]);

    // --- Card 2: Quota Thresholds ---
    const thresholdsTitleEl = h('span', { text: t('settings.gen.thresholdsTitle') });
    const warnLabelEl = h('span', { className: 'form-label', text: t('settings.gen.warnPct') });
    const dangerLabelEl = h('span', { className: 'form-label', text: t('settings.gen.dangerPct') });

    const warnInput = CustomNumberInput({
      modelValue: draftThresholds.warnPct,
      min: 5,
      max: 80,
      step: 5,
      ariaLabel: t('settings.gen.warnPct'),
      onUpdateModelValue: async (val) => {
        draftThresholds = normalizeQuotaThresholds({ ...draftThresholds, warnPct: Number(val) });
        warnInput.setProps({ modelValue: draftThresholds.warnPct });
        dangerInput.setProps({ modelValue: draftThresholds.dangerPct });
        await persistGeneralPatch({ quotaThresholds: draftThresholds });
      },
    });

    const dangerInput = CustomNumberInput({
      modelValue: draftThresholds.dangerPct,
      min: 1,
      max: 50,
      step: 5,
      ariaLabel: t('settings.gen.dangerPct'),
      onUpdateModelValue: async (val) => {
        draftThresholds = normalizeQuotaThresholds({ ...draftThresholds, dangerPct: Number(val) });
        warnInput.setProps({ modelValue: draftThresholds.warnPct });
        dangerInput.setProps({ modelValue: draftThresholds.dangerPct });
        await persistGeneralPatch({ quotaThresholds: draftThresholds });
      },
    });

    const thresholdsPanel = h('section', { className: 'panel' }, [
      h('div', { className: 'panel-header' }, [
        h('span', { className: 'panel-title' }, [
          createSvgIcon('bolt', { size: 13 }),
          thresholdsTitleEl,
        ]),
      ]),
      h('div', { className: 'settings-inline-row' }, [
        warnLabelEl,
        h('span', { className: 'settings-number-wrap' }, [
          warnInput.el,
          h('span', { className: 'settings-number-unit', text: '%' }),
        ]),
      ]),
      h('div', { className: 'settings-inline-row' }, [
        dangerLabelEl,
        h('span', { className: 'settings-number-wrap' }, [
          dangerInput.el,
          h('span', { className: 'settings-number-unit', text: '%' }),
        ]),
      ]),
    ]);

    const rootEl = h('div', { className: 'settings-tab-stack' }, [
      appearancePanel,
      thresholdsPanel,
    ]);

    function renderSettings(settings) {
      if (!settings) return;
      latestSettings = settings;
      draftLanguage = normalizeI18nLanguage(settings.language);
      draftThemeAccent = normalizeClientThemeAccent(settings.themeAccent);
      draftPanelZoom = normalizePanelZoom(settings.panelZoom);
      draftDensity = normalizeDensity(settings.density);
      draftThresholds = normalizeQuotaThresholds(settings.quotaThresholds);

      languageSwitch.setProps({ modelValue: draftLanguage, options: getLanguageOptions() });
      themeColorPicker.refs.setValue(draftThemeAccent);
      panelZoomSwitch.setProps({ modelValue: String(draftPanelZoom), options: getZoomOptions() });
      densitySwitch.setProps({ modelValue: draftDensity, options: getDensityOptions() });
      warnInput.setProps({ modelValue: draftThresholds.warnPct });
      dangerInput.setProps({ modelValue: draftThresholds.dangerPct });
    }

    function refreshLabels() {
      patchText(appearanceTitleEl, t('settings.gen.appearanceTitle'));
      patchText(langLabelEl, t('settings.gen.language'));
      patchText(accentLabelEl, t('settings.gen.themeAccent'));
      patchText(zoomLabelEl, t('settings.gen.panelZoom'));
      patchText(densityLabelEl, t('settings.gen.density'));
      patchText(thresholdsTitleEl, t('settings.gen.thresholdsTitle'));
      patchText(warnLabelEl, t('settings.gen.warnPct'));
      patchText(dangerLabelEl, t('settings.gen.dangerPct'));
      languageSwitch.setProps({ modelValue: draftLanguage, options: getLanguageOptions() });
      themeColorPicker.refs.refreshLabels();
      densitySwitch.setProps({ modelValue: draftDensity, options: getDensityOptions() });
    }

    onCleanup(() => {
      if (appearanceTimer) clearTimeout(appearanceTimer);
      languageSwitch.destroy();
      themeColorPicker.destroy();
      panelZoomSwitch.destroy();
      densitySwitch.destroy();
      warnInput.destroy();
      dangerInput.destroy();
    });

    return {
      el: rootEl,
      refs: {
        languageSwitch,
        themeColorPicker,
        panelZoomSwitch,
        densitySwitch,
        warnInput,
        dangerInput,
        renderSettings,
        refreshLabels,
      },
    };
  },
});

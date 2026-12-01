// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview View 4: Streamlined 2-level Preferences ("General" / "Layout" / "Data" / "Advanced").
 * Eliminates the legacy 3rd-level structure sub-navigation bar for crisp 2-level ergonomics.
 */

import { defineComponent } from '../core/component.js';
import { h, patchAttr } from '../core/domPatch.js';
import { i18nStore, t } from '../i18n/index.js';
import { telemetryStore } from '../store/telemetryStore.js';
import { getVisibleMonitorView, uiStore } from '../store/uiStore.js';
import { CustomScrollbar } from '../components/ui/CustomScrollbar.js';
import { SegmentedControl } from '../components/ui/SegmentedControl.js';
import { SettingsDataTab } from './settings/SettingsDataTab.js';
import { SettingsGeneralTab } from './settings/SettingsGeneralTab.js';
import { SettingsOtherTab } from './settings/SettingsOtherTab.js';
import { SettingsStructureTab } from './settings/SettingsStructureTab.js';

export const SHOW_ACCOUNT_TAB = false;

function normalizeSettingsTab(raw) {
  const k = String(raw || '').trim();
  if (k === 'layout' || k === 'structure') return 'layout';
  if (k === 'data') return 'data';
  if (k === 'advanced' || k === 'other') return 'advanced';
  return 'general';
}

function getSettingsSubTabOptions() {
  return [
    { value: 'general', label: t('settings.subTab.general') },
    { value: 'layout', label: t('settings.subTab.layout') },
    { value: 'data', label: t('settings.subTab.data') },
    { value: 'advanced', label: t('settings.subTab.advanced') },
  ];
}

export const SettingsView = defineComponent({
  name: 'SettingsView',
  setup({ onCleanup }) {
    const initialSubTab = normalizeSettingsTab(uiStore.getState().settingsSubTab);

    const subNavSwitch = SegmentedControl({
      ariaLabel: t('settings.subTab.aria'),
      modelValue: initialSubTab,
      options: getSettingsSubTabOptions(),
      onUpdateModelValue: (nextSubTab) => {
        uiStore.setState({ settingsSubTab: normalizeSettingsTab(nextSubTab) }, { sync: true });
      },
    });

    const subNavBar = h('div', { className: 'settings-subnav-bar' }, [subNavSwitch.el]);

    let viewScrollbar = null;
    const refreshScroll = () => {
      if (viewScrollbar) {
        viewScrollbar.refresh();
      }
    };

    const generalTab = SettingsGeneralTab({ onLayoutChange: refreshScroll });
    const layoutTab = SettingsStructureTab({ onLayoutChange: refreshScroll });
    const dataTab = SettingsDataTab({ onLayoutChange: refreshScroll });
    const advancedTab = SettingsOtherTab({ onLayoutChange: refreshScroll });

    function applyActiveSubTab(subTab) {
      const target = normalizeSettingsTab(subTab);
      subNavSwitch.setValue(target);
      patchAttr(generalTab.el, 'hidden', target !== 'general');
      patchAttr(layoutTab.el, 'hidden', target !== 'layout');
      patchAttr(dataTab.el, 'hidden', target !== 'data');
      patchAttr(advancedTab.el, 'hidden', target !== 'advanced');
      refreshScroll();
    }

    const contentContainer = h('div', {}, [
      generalTab.el,
      layoutTab.el,
      dataTab.el,
      advancedTab.el,
    ]);
    viewScrollbar = CustomScrollbar({
      contentEl: contentContainer,
      className: 'view-pane',
    });

    applyActiveSubTab(initialSubTab);

    const rootEl = h('div', { className: 'settings-view-root' }, [
      subNavBar,
      viewScrollbar.el,
    ]);

    function syncActiveTab() {
      const ui = uiStore.getState();
      if (getVisibleMonitorView(ui) !== 'settings') return;
      const target = normalizeSettingsTab(ui.settingsSubTab);
      const telemetry = telemetryStore.getState().telemetry;
      const settings = telemetry?.settings;
      if (target === 'layout') {
        if (settings) layoutTab.refs.renderSettings(settings);
      } else if (target === 'data') {
        if (settings) dataTab.refs.renderSettings(settings);
      } else if (target === 'advanced') {
        if (settings) {
          advancedTab.refs.renderSettings(settings, telemetry?.localOverlay, telemetry?.cloudStatus);
        }
      } else {
        if (settings) generalTab.refs.renderSettings(settings);
      }
      refreshScroll();
    }

    const unsubTelemetry = telemetryStore.subscribe(
      (st) => ({
        settings: st.telemetry?.settings,
        cloudStatus: st.telemetry?.cloudStatus,
        localOverlay: st.telemetry?.localOverlay,
      }),
      syncActiveTab
    );

    const unsubUi = uiStore.subscribe(
      (st) => ({
        activeView: getVisibleMonitorView(st),
        settingsSubTab: st.settingsSubTab,
      }),
      (slice) => {
        applyActiveSubTab(slice.settingsSubTab);
        syncActiveTab();
      }
    );

    const unsubI18n = i18nStore.subscribe(
      (st) => st.locale,
      () => {
        subNavSwitch.setProps({
          modelValue: normalizeSettingsTab(uiStore.getState().settingsSubTab),
          options: getSettingsSubTabOptions(),
        });
        generalTab.refs.refreshLabels();
        layoutTab.refs.refreshLabels();
        dataTab.refs.refreshLabels();
        advancedTab.refs.refreshLabels();
        refreshScroll();
      }
    );

    onCleanup(() => {
      unsubTelemetry();
      unsubUi();
      unsubI18n();
      subNavSwitch.destroy();
      generalTab.destroy();
      layoutTab.destroy();
      dataTab.destroy();
      advancedTab.destroy();
      viewScrollbar.destroy();
    });

    return {
      el: rootEl,
      refs: {
        subNavSwitch,
        generalTab,
        layoutTab,
        structureTab: layoutTab,
        dataTab,
        advancedTab,
        otherTab: advancedTab,
        viewScrollbar,
        stepModelSelect: advancedTab.refs.stepModelSelect,
        orchestratorIdSelect: advancedTab.refs.orchestratorIdSelect,
      },
    };
  },
});

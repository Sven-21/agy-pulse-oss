import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createMockDom } from './mock-dom.mjs';
import { I18N_MESSAGES_EN_US } from '../src/i18n/en-US.js';
import { I18N_MESSAGES_ZH_CN } from '../src/i18n/zh-CN.js';
import { applyAppearanceToRoot } from '../src/core/appearance.js';
import { PANEL_ZOOM_STEPS, normalizePanelZoom } from '../shared/settings-normalization.mjs';
import { BudgetWidget } from '../src/features/budget/BudgetWidget.js';
import { LiveWorkersWidget } from '../src/features/workers/LiveWorkersWidget.js';
import { LocalFeedWidget } from '../src/features/feed/LocalFeedWidget.js';
import { SettingsView } from '../src/views/SettingsView.js';
import { uiStore } from '../src/store/uiStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PANEL_ROOT = path.resolve(__dirname, '..');

function withMockDom(fn) {
  const { document } = createMockDom();
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  globalThis.document = document;
  globalThis.window = {
    innerWidth: 420,
    innerHeight: 720,
    addEventListener() {},
    removeEventListener() {},
    location: { origin: 'http://127.0.0.1:8787', href: 'http://127.0.0.1:8787/' },
  };
  try {
    return fn(document);
  } finally {
    globalThis.document = origDoc;
    globalThis.window = origWin;
  }
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

test('P2 WCAG AA contrast tokens, 5-stop typography scale, density, and @container rules', () => {
  // Light palette pairs
  assert.ok(contrastRatio('#111827', '#ffffff') >= 15.0, 'Light primary text on card >= 4.5:1');
  assert.ok(contrastRatio('#111827', '#f5f7fa') >= 14.0, 'Light primary text on canvas >= 4.5:1');
  assert.ok(contrastRatio('#475569', '#ffffff') >= 7.0, 'Light secondary text on card >= 4.5:1');
  assert.ok(contrastRatio('#475569', '#f5f7fa') >= 6.5, 'Light secondary text on canvas >= 4.5:1');

  // Dark palette pairs
  assert.ok(contrastRatio('#f1f5f9', '#1c2028') >= 13.0, 'Dark primary text on card >= 4.5:1');
  assert.ok(contrastRatio('#f1f5f9', '#13161b') >= 15.0, 'Dark primary text on canvas >= 4.5:1');
  assert.ok(contrastRatio('#94a3b8', '#1c2028') >= 5.5, 'Dark secondary text on card >= 4.5:1');
  assert.ok(contrastRatio('#94a3b8', '#13161b') >= 6.5, 'Dark secondary text on canvas >= 4.5:1');

  const tokensCss = fs.readFileSync(path.join(PANEL_ROOT, 'src/styles/tokens.css'), 'utf8');
  assert.match(tokensCss, /#f5f7fa/i);
  assert.match(tokensCss, /#111827/i);
  assert.match(tokensCss, /#13161b/i);
  assert.match(tokensCss, /#f1f5f9/i);
  assert.match(tokensCss, /--fs-micro:\s*calc\(11\.5px/i);
  assert.doesNotMatch(tokensCss, /--fs-[a-z-]+:\s*calc\((10\.5|11)px/i);
  assert.match(tokensCss, /\[data-density=['"]compact['"]\]/);
  assert.match(tokensCss, /@container\s*\(max-width:\s*360px\)/);
  assert.match(tokensCss, /@container\s*\(max-width:\s*280px\)/);
  assert.doesNotMatch(tokensCss, /\bzoom:\s*var\(--ui-panel-zoom\)/);
});

test('P2 7-step panelZoom and density apply clean root CSS vars & data attributes', () => {
  assert.deepEqual(PANEL_ZOOM_STEPS, [0.85, 0.925, 1, 1.075, 1.15, 1.225, 1.3]);
  assert.equal(normalizePanelZoom(1.16), 1.15);
  assert.equal(normalizePanelZoom(0.5), 0.85);
  assert.equal(normalizePanelZoom(2.0), 1.3);

  withMockDom((document) => {
    const root = document.documentElement;
    applyAppearanceToRoot(root, { panelZoom: 1.15, density: 'compact' });
    assert.equal(root.style.getPropertyValue('--ui-panel-zoom'), '1.15');
    assert.equal(root.getAttribute('data-density'), 'compact');
    assert.equal(root.getAttribute('data-modern-ui'), 'true');

    applyAppearanceToRoot(root, { panelZoom: 1, density: 'comfortable' });
    assert.equal(root.style.getPropertyValue('--ui-panel-zoom'), '1');
    assert.equal(root.getAttribute('data-density'), 'comfortable');
  });
});

test('P2 BudgetWidget renders hero tightest %, forecast sentence, pool bars, and toggles details drawer', () => {
  withMockDom((document) => {
    const widget = BudgetWidget({});
    document.body.appendChild(widget.el);

    const sampleData = {
      settings: { quotaThresholds: { warnPct: 30, dangerPct: 10 } },
      account: { tier: 'ultra-5x', tierBadge: 'Ultra 5x' },
      quotas: {
        forecast: {
          status: 'depletes_before_reset',
          poolKey: 'claude',
          poolLabel: 'Claude',
          windowKind: '5h',
          remainingPct: 18,
          resetTime: new Date(Date.now() + 90 * 60_000).toISOString(),
          messageEn: 'Depletes in ~1.2h (30m before reset)',
          messageZh: '约 1.2 小时后见底，比重置早 30 分钟',
        },
        pools: [
          {
            poolKey: 'claude',
            poolLabel: 'Claude',
            remainingPct: 18,
            usedPct: 82,
            resetTime: new Date(Date.now() + 90 * 60_000).toISOString(),
            weeklyRemainingPct: 62,
            weeklyUsedPct: 38,
          },
          {
            poolKey: 'gemini_pro',
            poolLabel: 'Gemini Pro',
            remainingPct: 74,
            usedPct: 26,
            resetTime: new Date(Date.now() + 180 * 60_000).toISOString(),
            weeklyRemainingPct: 80,
            weeklyUsedPct: 20,
          },
        ],
      },
    };

    widget.refs.update({ data: sampleData, minuteTick: 1 });

    const text = widget.el.textContent || '';
    assert.match(text, /18%/);
    assert.match(text, /Claude/);
    assert.match(text, /Gemini Pro/);
    assert.match(text, /Ultra 5x/);

    // Details drawer starts hidden and expands on button click
    const expandBtn = widget.refs.expandBtn;
    const drawer = widget.refs.detailsWrapEl;
    assert.ok(expandBtn, 'expand button exists');
    assert.ok(drawer, 'details drawer exists');
    assert.equal(drawer.hasAttribute('hidden'), true);

    expandBtn.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {} });
    assert.equal(drawer.hasAttribute('hidden'), false);

    widget.destroy();
  });
});

test('P2 LiveWorkersWidget collapses to quiet idle strip and expands with step_spike/stalled/cost badges', () => {
  withMockDom((document) => {
    const widget = LiveWorkersWidget({ interactive: true });
    document.body.appendChild(widget.el);
    try {
      // Idle state -> quiet strip visible
      widget.refs.update({
        data: {
          runningConversations: [],
          activeConversation: { agents: [] },
        },
      });
      const quietStrip = widget.refs.quietStripEl;
      const activeWrap = widget.refs.activeWrapEl;
      assert.equal(quietStrip.hasAttribute('hidden'), false, 'idle quiet strip should be visible');
      assert.equal(activeWrap.hasAttribute('hidden'), true, 'active wrapper should be hidden when idle');

      // Active worker with step_spike (>= 25 steps) and stalled (>= 180s silent)
      const now = Date.now();
      widget.refs.update({
        data: {
          runningConversations: [
            {
              cascadeId: 'conv-1',
              title: 'Main Session',
              isRunning: true,
              stepCount: 8,
              subagents: [
                {
                  cascadeId: 'sub-spike',
                  role: 'Swarm Reviewer',
                  isRunning: true,
                  stepCount: 31,
                  lastActivityMs: now - 220_000,
                  sessionCostUsd: 0.42,
                },
              ],
            },
          ],
          activeConversation: { cascadeId: 'conv-1', agents: [] },
        },
      });

      assert.equal(quietStrip.hasAttribute('hidden'), true, 'quiet strip hidden when active');
      assert.equal(activeWrap.hasAttribute('hidden'), false, 'active wrap visible when workers running');
      const alertText = widget.refs.alertStripEl.textContent || '';
      assert.match(alertText, /31/);
      assert.match(alertText, /\$0\.42/);
      assert.match(alertText, /Stalled|疑似卡顿/);
    } finally {
      widget.destroy();
    }
  });
});

test('P2 LocalFeedWidget hides when unconfigured and renders safe feeds when configured', () => {
  withMockDom((document) => {
    const widget = LocalFeedWidget({});
    document.body.appendChild(widget.el);

    widget.refs.update({ localFeeds: { enabled: false, feeds: [] } });
    assert.equal(widget.el.hasAttribute('hidden'), true, 'hidden when no feeds configured');

    widget.refs.update({
      localFeeds: {
        enabled: true,
        feeds: [
          {
            id: 'safe-feed',
            title: 'Team Updates',
            ok: true,
            isFreshToday: true,
            badgeCount: 3,
            linkUrl: 'https://example.org/updates',
            linkLabel: 'Open',
            items: [{ title: 'Release checklist complete', status: 'ok' }],
          },
          {
            id: 'unsafe-link-feed',
            title: 'Local File',
            ok: true,
            isFreshToday: false,
            linkUrl: 'javascript:alert(1)',
            items: [{ title: 'Blocked script link', status: 'ok' }],
          },
        ],
      },
    });

    assert.equal(widget.el.hasAttribute('hidden'), false, 'visible when feeds exist');
    const links = widget.el.querySelectorAll('a');
    assert.equal(links.length, 1, 'only safe http/https link rendered');
    assert.equal(links[0].getAttribute('href'), 'https://example.org/updates');
    assert.match(widget.el.textContent || '', /Release checklist complete/);

    widget.destroy();
  });
});

test('P2 SettingsView has 2-level 4-tab nav and streamlined <200 settings.* i18n keys with EN/ZH parity', () => {
  const enKeys = Object.keys(I18N_MESSAGES_EN_US).sort();
  const zhKeys = Object.keys(I18N_MESSAGES_ZH_CN).sort();
  assert.deepEqual(enKeys, zhKeys, 'en-US and zh-CN must have identical key sets');

  const settingsKeys = enKeys.filter((k) => k.startsWith('settings.'));
  assert.ok(
    settingsKeys.length < 200,
    `Expected < 200 settings.* i18n keys, got ${settingsKeys.length}`
  );

  for (const [k, v] of Object.entries(I18N_MESSAGES_EN_US)) {
    assert.doesNotMatch(String(v), /remote-debugging-port/i, `en-US key ${k} must not reference CDP`);
  }
  for (const [k, v] of Object.entries(I18N_MESSAGES_ZH_CN)) {
    assert.doesNotMatch(String(v), /remote-debugging-port/i, `zh-CN key ${k} must not reference CDP`);
  }

  withMockDom((document) => {
    uiStore.setState({ activeView: 'settings', settingsSubTab: 'general' });
    const view = SettingsView({});
    document.body.appendChild(view.el);

    const subTabButtons = view.el.querySelectorAll('.settings-subnav-bar button');
    assert.equal(subTabButtons.length, 4, 'Settings has exactly 4 top-level sub-tabs');
    assert.equal(view.el.querySelector('.settings-thirdnav-bar'), null, 'No 3rd-level nav bar');

    view.destroy();
  });
});

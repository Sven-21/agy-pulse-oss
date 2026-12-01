/**
 * @fileoverview Optional Declarative Local Feed Strip (`LocalFeedWidget.js`).
 * Renders ONLY when `~/.config/agy-pulse/local/feeds.json` is configured and
 * `/api/local-feeds` returns enabled feeds. Displays a clean single-line status
 * strip per feed with freshness dot, top summary item, badge count, and optional safe link.
 */

import { defineComponent } from '../../core/component.js';
import { h, patchAttr, patchClasses } from '../../core/domPatch.js';
import { t } from '../../i18n/index.js';
import { createSvgIcon } from '../../icons/SvgIcon.js';

function isSafeHttpUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const LocalFeedWidget = defineComponent({
  name: 'LocalFeedWidget',
  setup() {
    const listEl = h('div', { className: 'local-feed-list' });
    const rootEl = h(
      'section',
      { className: 'panel local-feed-card', 'data-widget': 'local_feed', hidden: true },
      [listEl]
    );

    let lastSig = '';

    function update({ localFeeds = null } = {}) {
      const enabled = Boolean(localFeeds?.enabled);
      const feeds = Array.isArray(localFeeds?.feeds) ? localFeeds.feeds : [];
      if (!enabled || feeds.length === 0) {
        patchAttr(rootEl, 'hidden', true);
        lastSig = '';
        return;
      }

      patchAttr(rootEl, 'hidden', false);
      const sig = JSON.stringify(feeds);
      if (sig === lastSig) return;
      lastSig = sig;

      while (listEl.firstChild) listEl.removeChild(listEl.firstChild);

      for (const feed of feeds) {
        const dotEl = h('span', { className: 'local-feed-dot', 'aria-hidden': 'true' });
        patchClasses(dotEl, {
          'is-fresh': Boolean(feed.ok && feed.isFreshToday),
          'is-stale': Boolean(feed.ok && !feed.isFreshToday),
          'is-error': !feed.ok,
        });

        const topItem = Array.isArray(feed.items) && feed.items.length > 0 ? feed.items[0] : null;
        const summaryText = !feed.ok
          ? t('localFeed.unavailable')
          : typeof topItem === 'string'
            ? topItem
            : topItem?.title || t('localFeed.empty');

        const children = [
          dotEl,
          h('span', { className: 'local-feed-title', text: String(feed.title || feed.id || 'Feed') }),
          h('span', { className: 'local-feed-summary', text: String(summaryText) }),
        ];

        if (Number(feed.badgeCount) > 0) {
          children.push(
            h('span', { className: 'local-feed-badge', text: String(feed.badgeCount) })
          );
        }

        if (isSafeHttpUrl(feed.linkUrl)) {
          children.push(
            h(
              'a',
              {
                className: 'local-feed-link',
                href: feed.linkUrl,
                target: '_blank',
                rel: 'noopener noreferrer',
              },
              [h('span', { text: feed.linkLabel || t('localFeed.open') }), createSvgIcon('chevron-right', { size: 11 })]
            )
          );
        }

        listEl.appendChild(h('div', { className: 'local-feed-row' }, children));
      }
    }

    return {
      el: rootEl,
      refs: {
        update,
        listEl,
      },
    };
  },
});

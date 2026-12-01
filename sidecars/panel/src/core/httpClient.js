// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview Async HTTP client with AbortController cancellation for stale
 * polling requests and concurrent GET deduplication across Sidecar Webview
 * (`window.sidecar.fetch`) and Standalone Web (`window.fetch`).
 */

import { LOCAL_ENDPOINT_ID } from '../../shared/window-bridge-protocol.mjs';

const inFlightGets = new Map();
const activeControllers = new Map();

export function abortSidecarApiKey(abortKey) {
  if (!abortKey) return;
  const prev = activeControllers.get(abortKey);
  if (prev) {
    activeControllers.delete(abortKey);
    prev.abort();
  }
}

export function isWindowOverlayMode() {
  return false;
}

export async function callSidecarApi(path, { method = 'GET', body, abortKey = '' } = {}) {
  const upperMethod = method.toUpperCase();
  const dedupKey = upperMethod === 'GET' && !abortKey ? `${LOCAL_ENDPOINT_ID}::${path}` : '';

  if (dedupKey && inFlightGets.has(dedupKey)) {
    return inFlightGets.get(dedupKey);
  }

  let signal;
  let requestController = null;
  if (abortKey && typeof AbortController !== 'undefined') {
    const prev = activeControllers.get(abortKey);
    if (prev) {
      prev.abort();
    }
    requestController = new AbortController();
    activeControllers.set(abortKey, requestController);
    signal = requestController.signal;
  }

  const execHttpOnce = async () => {
    let targetPath = path;
    if (
      upperMethod === 'GET' &&
      typeof window !== 'undefined' &&
      typeof window.location?.search === 'string' &&
      (targetPath.startsWith('/api/telemetry') || targetPath.startsWith('/api/local-feeds'))
    ) {
      const pageParams = new URLSearchParams(window.location.search);
      if (pageParams.get('demo') === '1' && !targetPath.includes('demo=')) {
        const sep = targetPath.includes('?') ? '&' : '?';
        targetPath = `${targetPath}${sep}demo=1`;
        const demoFeed = pageParams.get('demoFeed');
        if (demoFeed !== null) {
          targetPath += `&demoFeed=${encodeURIComponent(demoFeed)}`;
        }
      }
    }
    const sidecar = typeof window !== 'undefined' ? window.sidecar : null;
    const fetchFn = sidecar?.fetch
      ? sidecar.fetch.bind(sidecar)
      : typeof window !== 'undefined' && typeof window.fetch === 'function'
        ? window.fetch.bind(window)
        : globalThis.fetch.bind(globalThis);
    const headers = { 'Content-Type': 'application/json' };
    const res = await fetchFn(targetPath, {
      method: upperMethod,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    if (signal?.aborted) {
      const abortErr = new Error('Request aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const data = await res.json().catch(() => ({}));
    if (signal?.aborted) {
      const abortErr = new Error('Request aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    if (!res.ok) {
      const httpErr = new Error(data.error || `HTTP ${res.status}`);
      httpErr.httpStatus = res.status;
      httpErr.retryable = Boolean(data?.retryable);
      throw httpErr;
    }
    return data;
  };

  const runRequest = async () => {
    try {
      return await execHttpOnce();
    } catch (fetchErr) {
      if (signal?.aborted || fetchErr?.name === 'AbortError') {
        throw fetchErr;
      }
      if (upperMethod === 'GET') {
        await new Promise((r) => setTimeout(r, 180));
        if (!signal?.aborted) {
          return execHttpOnce();
        }
      }
      throw fetchErr;
    }
  };

  const promise = runRequest().finally(() => {
    if (dedupKey) {
      inFlightGets.delete(dedupKey);
    }
    if (abortKey && requestController && activeControllers.get(abortKey) === requestController) {
      activeControllers.delete(abortKey);
    }
  });

  if (dedupKey) {
    inFlightGets.set(dedupKey, promise);
  }
  return promise;
}

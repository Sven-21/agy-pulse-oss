// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview Hot-reloadable backend Worker runtime (`sidecar-worker.mjs`) for `main.mjs`.
 *
 * Isolates ESM backend modules inside a dedicated V8 Worker isolate so file updates can
 * reload cleanly without exiting the parent `SidecarApp` process.
 */

import { parentPort } from 'node:worker_threads';
import {
  bootLocalMonitorRuntime,
  bootBundleVersion,
  dispatchBridgeApiRequest,
} from './api-actions.mjs';
import { computeRuntimeCodeVersion } from './config.mjs';
import { flushAccountQuotaHistoryNow } from './account-quota-history.mjs';
import { flushAllEndpointCachesNow } from './endpoint-registry.mjs';

let shuttingDown = false;
let reloadRequested = false;

function requestWorkerReload() {
  if (shuttingDown || reloadRequested) return;
  reloadRequested = true;
  try {
    parentPort?.postMessage({ type: 'reload_request' });
  } catch {
    // Ignore postMessage errors if parent is already closing
  }
}

const runtimeController = bootLocalMonitorRuntime({
  allowDynamicLs: true,
});

const driftWatchTimer = setInterval(() => {
  if (shuttingDown || reloadRequested) return;
  try {
    const diskVersion = String(computeRuntimeCodeVersion() || '');
    if (bootBundleVersion && diskVersion && diskVersion !== String(bootBundleVersion)) {
      requestWorkerReload();
    }
  } catch {
    // Ignore transient file stat errors
  }
}, 3000);
driftWatchTimer.unref?.();

async function gracefulStop() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(driftWatchTimer);
  try {
    flushAccountQuotaHistoryNow();
    flushAllEndpointCachesNow();
  } catch {
    // Ignore cache flush errors
  }
  try {
    await runtimeController?.stop?.();
  } catch {
    // Ignore shutdown errors
  }
}

parentPort?.on('message', async (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'shutdown') {
    await gracefulStop();
    try {
      parentPort?.postMessage({ type: 'shutdown_ack', id: msg.id });
    } catch {
      // Ignore closed channel
    }
    return;
  }

  if (msg.type === 'api') {
    const reqId = msg.id;
    try {
      const out = await dispatchBridgeApiRequest(
        String(msg.pathname || ''),
        String(msg.method || 'GET'),
        msg.data,
        {
          remoteAddress: msg.remoteAddress || '127.0.0.1',
          query: msg.query || {},
        }
      );
      parentPort?.postMessage({
        type: 'api_result',
        id: reqId,
        ok: true,
        response: {
          status: out?.status || 200,
          contentType: out?.contentType || 'application/json',
          headers: out?.headers || { 'Cache-Control': 'no-store' },
          body: typeof out?.body === 'string' ? out.body : JSON.stringify(out?.body ?? {}),
        },
      });
    } catch (err) {
      parentPort?.postMessage({
        type: 'api_result',
        id: reqId,
        ok: false,
        error: err?.message || 'Worker API execution failed',
      });
    }
  }
});

parentPort?.postMessage({ type: 'ready', bundleVersion: bootBundleVersion });

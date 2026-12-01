// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview AGY Pulse 面板 Sidecar HTTP 服务入口 (`main.mjs`)。
 *
 * 职责边界：
 * - 提供前端静态资产路由（`/`、`/app.js`、`/styles.css`）；
 * - 提供严格同端口 Loopback 受保护的内部 `/api/*` 与只读 `/pulse/v1/*` 路由；
 * - 在真实宿主环境中通过 `node:worker_threads` 托管 `./backend/sidecar-worker.mjs`。
 */

import { Worker } from 'node:worker_threads';
import { Response, SidecarApp } from 'sidecar_sdk';
import {
  BRIDGE_API_ROUTE_DEFS,
  PULSE_API_ROUTE_DEFS,
} from './shared/window-bridge-protocol.mjs';
import { isLocalHostRequest, readLocalAsync } from './backend/http-helpers.mjs';

const app = new SidecarApp();

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

const isTestHarnessEnv =
  String(process?.env?.ANTIGRAVITY_LS_ADDRESS || '').trim() === 'test.invalid' ||
  typeof Worker !== 'function';

let activeWorker = null;
let workerSwapPromise = null;
let rpcSeq = 0;
const pendingWorkerRpcs = new Map();

function createBackendWorkerInstance() {
  const workerUrl = new URL('./backend/sidecar-worker.mjs', import.meta.url);
  const worker = new Worker(workerUrl);

  worker.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'reload_request') {
      if (worker === activeWorker) {
        void reloadBackendWorker();
      }
      return;
    }
    if (msg.type === 'api_result' || msg.type === 'shutdown_ack') {
      const pending = pendingWorkerRpcs.get(msg.id);
      if (!pending) return;
      pendingWorkerRpcs.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.type === 'shutdown_ack' || msg.ok) {
        pending.resolve(msg.response ?? true);
      } else {
        pending.reject(new Error(msg.error || 'Backend worker error'));
      }
    }
  });

  worker.on('exit', () => {
    for (const [id, entry] of pendingWorkerRpcs.entries()) {
      if (entry.worker === worker) {
        pendingWorkerRpcs.delete(id);
        clearTimeout(entry.timer);
        entry.reject(new Error('Backend worker exited during request'));
      }
    }
    if (activeWorker === worker) {
      activeWorker = null;
      if (!workerSwapPromise) {
        setTimeout(() => {
          if (!activeWorker && !workerSwapPromise) {
            activeWorker = createBackendWorkerInstance();
          }
        }, 120).unref?.();
      }
    }
  });

  worker.on('error', () => {
    // 交由 exit 回调统一回收并拉起新实例
  });

  return worker;
}

function sendWorkerMessage(worker, payload, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const id = ++rpcSeq;
    const timer = setTimeout(() => {
      pendingWorkerRpcs.delete(id);
      reject(new Error('Backend worker request timeout'));
    }, timeoutMs);
    timer.unref?.();
    pendingWorkerRpcs.set(id, { worker, timer, resolve, reject });
    try {
      worker.postMessage({ ...payload, id });
    } catch (err) {
      pendingWorkerRpcs.delete(id);
      clearTimeout(timer);
      reject(err);
    }
  });
}

async function stopWorkerGracefully(worker) {
  if (!worker) return;
  try {
    await sendWorkerMessage(worker, { type: 'shutdown' }, 1200);
  } catch {
    // 超时或通道已关闭时直接强制终止旧 Isolate
  }
  try {
    await worker.terminate();
  } catch {
    // 忽略重复终止异常
  }
}

function reloadBackendWorker() {
  if (workerSwapPromise) return workerSwapPromise;
  workerSwapPromise = (async () => {
    const prev = activeWorker;
    activeWorker = null;
    await stopWorkerGracefully(prev);
    activeWorker = createBackendWorkerInstance();
    return activeWorker;
  })().finally(() => {
    workerSwapPromise = null;
  });
  return workerSwapPromise;
}

async function ensureActiveWorker() {
  if (workerSwapPromise) {
    return workerSwapPromise;
  }
  if (!activeWorker) {
    activeWorker = createBackendWorkerInstance();
  }
  return activeWorker;
}

let testHarnessApiModulePromise = null;

function getTestHarnessApiModule() {
  testHarnessApiModulePromise ||= import('./backend/api-actions.mjs');
  return testHarnessApiModulePromise;
}

async function forwardApiCall(pathname, method, data, extra = {}) {
  if (isTestHarnessEnv) {
    if (typeof dispatchBridgeApiRequest === 'function') {
      return dispatchBridgeApiRequest(pathname, method, data, extra);
    }
    const mod = await getTestHarnessApiModule();
    return mod.dispatchBridgeApiRequest(pathname, method, data, extra);
  }
  const upperMethod = String(method || 'GET').toUpperCase();
  try {
    const worker = await ensureActiveWorker();
    return await sendWorkerMessage(worker, {
      type: 'api',
      pathname,
      method: upperMethod,
      data,
      remoteAddress: extra.remoteAddress || '127.0.0.1',
      query: extra.query || {},
    });
  } catch (err) {
    if (upperMethod === 'GET') {
      const retryWorker = await ensureActiveWorker();
      return sendWorkerMessage(retryWorker, {
        type: 'api',
        pathname,
        method: upperMethod,
        data,
        remoteAddress: extra.remoteAddress || '127.0.0.1',
        query: extra.query || {},
      });
    }
    throw err;
  }
}

async function handleProtectedApi(pathname, method, data, req) {
  if (!isLocalHostRequest(req)) {
    return new Response(JSON.stringify({ error: 'Forbidden host or origin' }), {
      status: 403,
      contentType: 'application/json',
    });
  }
  const remoteAddress = req?.socket?.remoteAddress || '127.0.0.1';
  const query = data && typeof data === 'object' && method === 'GET' ? data : {};
  const out = await forwardApiCall(pathname, method, data, { remoteAddress, query });
  return new Response(out.body, {
    status: out.status,
    contentType: out.contentType,
    headers: out.headers,
  });
}

// ---------------------------------------------------------------------------
// 静态页面与前端资产路由
// ---------------------------------------------------------------------------

app.page(
  '/',
  async () =>
    new Response(await readLocalAsync('index.html'), {
      contentType: 'text/html; charset=utf-8',
      headers: NO_STORE_HEADERS,
    })
);

app.page(
  '/app.js',
  async () =>
    new Response(await readLocalAsync('app.js'), {
      contentType: 'application/javascript; charset=utf-8',
      headers: NO_STORE_HEADERS,
    })
);

app.page(
  '/styles.css',
  async () =>
    new Response(await readLocalAsync('styles.css'), {
      contentType: 'text/css; charset=utf-8',
      headers: NO_STORE_HEADERS,
    })
);

// ---------------------------------------------------------------------------
// 内部 UI 业务数据路由
// ---------------------------------------------------------------------------

for (const route of BRIDGE_API_ROUTE_DEFS) {
  app.api(
    route.path,
    (data, req) =>
      handleProtectedApi(
        route.path,
        route.method,
        route.method === 'GET' && route.action !== 'telemetry' ? undefined : data,
        req
      ),
    route.method
  );
}

// ---------------------------------------------------------------------------
// 严格只读回环 API (/pulse/v1/*)
// ---------------------------------------------------------------------------

for (const route of PULSE_API_ROUTE_DEFS) {
  app.api(
    route.path,
    (data, req) => handleProtectedApi(route.path, 'GET', data, req),
    'GET'
  );
  app.api(
    route.path,
    (data, req) => handleProtectedApi(route.path, 'POST', data, req),
    'POST'
  );
}

app.run();
if (isTestHarnessEnv) {
  if (typeof bootLocalMonitorRuntime === 'function') {
    bootLocalMonitorRuntime({ allowDynamicLs: false });
  } else {
    void getTestHarnessApiModule().then((mod) =>
      mod.bootLocalMonitorRuntime({ allowDynamicLs: false })
    );
  }
} else {
  let processStopping = false;
  async function handleProcessExitSignal(exitCode = 0) {
    if (processStopping) return;
    processStopping = true;
    const forceTimer = setTimeout(() => process.exit(exitCode), 1800);
    forceTimer.unref?.();
    try {
      if (activeWorker) {
        const w = activeWorker;
        activeWorker = null;
        await stopWorkerGracefully(w);
      }
    } finally {
      clearTimeout(forceTimer);
      process.exit(exitCode);
    }
  }
  process.once('SIGTERM', () => {
    void handleProcessExitSignal(0);
  });
  process.once('SIGINT', () => {
    void handleProcessExitSignal(0);
  });
  void ensureActiveWorker();
}

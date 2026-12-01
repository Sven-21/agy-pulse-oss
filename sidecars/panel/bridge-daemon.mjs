// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
/**
 * @fileoverview AGY Pulse 轻量后台守护进程 (`bridge-daemon.mjs`)。
 *
 * 由 `mcp-entry.mjs` 托管拉起（零 CDP 注入、零 DevTools 端口扫描、零宿主修改），仅负责：
 * 1. 动态探测本机运行中的 `agy` / `language_server` 端点；
 * 2. 当配置了 `USAGE_MONITOR_STANDALONE_PORT` 或 `settings.json` / `local/profile.json` 中的 `standalonePort`（`1024..65535`）时，
 *    自动在后台托管独立 Web 监控与只读 `/pulse/v1/*` 端口；
 * 3. 收到父进程 `SHUTDOWN_DISPOSE` 指令或终止信号时，平滑关闭监听端口并退出。
 */

import { isDirectExecution } from './shared/entrypoint-utils.mjs';

export async function startBridgeDaemon() {
  const [
    { bootBundleVersion, bootLocalMonitorRuntime, setStandalonePortListener },
    { computeRuntimeCodeVersion, loadSettings, normalizeStandalonePort },
    { createStandaloneWebServer, parseStandaloneCliArgs },
  ] = await Promise.all([
    import('./backend/api-actions.mjs'),
    import('./backend/config.mjs'),
    import('./backend/standalone-server.mjs'),
  ]);

  let shuttingDown = false;
  let stdinBuf = '';
  let standaloneController = null;
  let activeStandalonePort = 0;
  let reconcileChain = Promise.resolve();

  const envArgs = parseStandaloneCliArgs([], process.env, { defaultPort: 0 });
  const envPinnedPort = envArgs.portExplicit ? normalizeStandalonePort(envArgs.port) : null;

  const triggerRestart = () => {
    void shutdown({ exitCode: 0 });
  };

  const runtimeController = bootLocalMonitorRuntime({
    allowDynamicLs: true,
  });

  const driftWatchTimer = setInterval(() => {
    if (shuttingDown) return;
    try {
      const diskVersion = String(computeRuntimeCodeVersion() || '');
      if (bootBundleVersion && diskVersion && diskVersion !== String(bootBundleVersion)) {
        triggerRestart();
      }
    } catch {
      // 忽略文件覆盖期间瞬态 stat 异常
    }
  }, 3000);
  driftWatchTimer.unref?.();

  function resolveDesiredStandalonePort(settingsOverride = null) {
    if (envPinnedPort !== null) {
      return envPinnedPort;
    }
    const settings = settingsOverride || loadSettings();
    return normalizeStandalonePort(settings?.standalonePort);
  }

  function scheduleStandaloneReconcile(targetPort) {
    reconcileChain = reconcileChain
      .then(async () => {
        if (shuttingDown) return;
        const nextPort = normalizeStandalonePort(targetPort);
        if (nextPort === activeStandalonePort && standaloneController) {
          return;
        }
        if (standaloneController) {
          const prev = standaloneController;
          standaloneController = null;
          activeStandalonePort = 0;
          await prev.stop().catch(() => {});
        }
        if (nextPort <= 0 || shuttingDown) {
          return;
        }
        try {
          const srv = createStandaloneWebServer({
            host: envArgs.host,
            port: nextPort,
            token: envArgs.token,
            skipStartupDiscovery: true,
          });
          const status = await srv.start();
          standaloneController = srv;
          activeStandalonePort = nextPort;
          console.error(`[agy-pulse] Auto-hosted standalone Web UI at ${status.url}`);
        } catch (err) {
          if (err?.code === 'EADDRINUSE') {
            console.error(
              `[agy-pulse] Standalone port ${nextPort} already in use; keeping existing listener.`
            );
          } else {
            console.error(`[agy-pulse] Auto-hosted standalone server skipped: ${err.message}`);
          }
        }
      })
      .catch(() => {});
  }

  setStandalonePortListener((updatedPort) => {
    if (envPinnedPort === null) {
      scheduleStandaloneReconcile(updatedPort);
    }
  });
  scheduleStandaloneReconcile(resolveDesiredStandalonePort());

  async function shutdown({ exitCode = 0 } = {}) {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(driftWatchTimer);
    setStandalonePortListener(null);
    const forceTimer = setTimeout(() => {
      process.exit(exitCode);
    }, 1500);
    forceTimer.unref?.();
    try {
      await Promise.allSettled([
        runtimeController?.stop?.(),
        standaloneController?.stop?.(),
      ]);
    } catch {
      // 忽略退出清理异常
    } finally {
      clearTimeout(forceTimer);
      process.exit(exitCode);
    }
  }

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    stdinBuf += String(chunk || '');
    if (stdinBuf.includes('SHUTDOWN_DISPOSE')) {
      void shutdown({ exitCode: 0 });
    } else if (stdinBuf.length > 4096) {
      stdinBuf = stdinBuf.slice(-1024);
    }
  });

  process.stdin.on('end', () => {
    void shutdown({ exitCode: 0 });
  });
  process.stdin.on('close', () => {
    void shutdown({ exitCode: 0 });
  });
  process.on('SIGTERM', () => {
    void shutdown({ exitCode: 0 });
  });
  process.on('SIGINT', () => {
    void shutdown({ exitCode: 0 });
  });

  process.stdin.resume();
  return runtimeController;
}

if (isDirectExecution(import.meta.url)) {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.includes('--standalone') || cliArgs.includes('--help') || cliArgs.includes('-h')) {
    void import('./standalone.mjs').then(({ runStandaloneCli }) => runStandaloneCli(cliArgs));
  } else {
    void startBridgeDaemon();
  }
}

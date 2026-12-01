// Modified by AGY Pulse contributors (2026) — derived from yuhuan-dev/antigravity-usage-monitor (GPL-3.0)
export const WINDOW_BRIDGE_ENDPOINT_KEY = 'endpointId';
export const WINDOW_BRIDGE_ENDPOINT_HEADER = 'X-Usage-Monitor-Endpoint';
export const LOCAL_ENDPOINT_ID = 'local';

export const BRIDGE_API_ROUTE_DEFS = Object.freeze([
  Object.freeze({ path: '/api/telemetry', method: 'GET', action: 'telemetry' }),
  Object.freeze({ path: '/api/settings', method: 'POST', action: 'settings' }),
  Object.freeze({ path: '/api/settings/reset', method: 'POST', action: 'settings_reset' }),
  Object.freeze({ path: '/api/cache/rebuild', method: 'POST', action: 'cache_rebuild' }),
  Object.freeze({ path: '/api/export-file', method: 'POST', action: 'export_file' }),
  Object.freeze({ path: '/api/reveal-file', method: 'POST', action: 'reveal_file' }),
  Object.freeze({
    path: '/api/quota-reservation/log',
    method: 'GET',
    action: 'quota_reservation_log',
  }),
  Object.freeze({ path: '/api/local-feeds', method: 'GET', action: 'local_feeds' }),
  Object.freeze({
    path: '/api/overlay-diagnostics',
    method: 'GET',
    action: 'overlay_diagnostics',
  }),
]);

export const PULSE_API_ROUTE_DEFS = Object.freeze([
  Object.freeze({ path: '/pulse/v1/health', method: 'GET', resource: 'health' }),
  Object.freeze({ path: '/pulse/v1/quota', method: 'GET', resource: 'quota' }),
  Object.freeze({ path: '/pulse/v1/sessions', method: 'GET', resource: 'sessions' }),
  Object.freeze({ path: '/pulse/v1/workers', method: 'GET', resource: 'workers' }),
]);

export const BRIDGE_API_PATHS = Object.freeze(BRIDGE_API_ROUTE_DEFS.map((r) => r.path));

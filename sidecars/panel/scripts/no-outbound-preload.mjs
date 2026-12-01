/**
 * @fileoverview Zero-outbound network preload guard (`no-outbound-preload.mjs`).
 *
 * Loaded via `NODE_OPTIONS=--import=<file>` during `audit:oss` Gate 8 to prove
 * that AGY Pulse makes ZERO outbound network connections outside loopback
 * (`127.0.0.1`, `::1`, `localhost`, `test.invalid`, or Unix domain sockets).
 */

import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const ALLOWED_HOSTS = new Set([
  '',
  '127.0.0.1',
  '::1',
  '0:0:0:0:0:0:0:1',
  'localhost',
  'test.invalid',
]);

function normalizeHost(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
}

function isAllowedHost(raw) {
  const h = normalizeHost(raw);
  if (ALLOWED_HOSTS.has(h)) return true;
  if (/^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(h)) {
    return true;
  }
  return false;
}

function assertAllowedHost(host, context) {
  if (!isAllowedHost(host)) {
    const err = new Error(
      `[no-outbound-guard] Blocked outbound ${context} to non-loopback host "${host}"`
    );
    err.code = 'ERR_OUTBOUND_BLOCKED';
    throw err;
  }
}

const origSocketConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function patchedSocketConnect(...args) {
  const first = args[0];
  if (typeof first === 'string' && !/^\d+$/.test(first)) {
    // Unix domain socket / named pipe path — local IPC only
    return origSocketConnect.apply(this, args);
  }
  if (Array.isArray(first) && first[0] && typeof first[0] === 'object') {
    const opts = first[0];
    if (!opts.path && opts.host) {
      assertAllowedHost(opts.host, 'net.Socket.connect');
    }
  } else if (first && typeof first === 'object') {
    if (!first.path && first.host) {
      assertAllowedHost(first.host, 'net.Socket.connect');
    }
  } else if (typeof args[1] === 'string') {
    assertAllowedHost(args[1], 'net.Socket.connect');
  }
  return origSocketConnect.apply(this, args);
};

function wrapHttpRequest(origFn, protoName) {
  return function patchedRequest(input, options, cb) {
    let host = '';
    if (typeof input === 'string' || input instanceof URL) {
      const u = input instanceof URL ? input : new URL(input);
      host = u.hostname;
    } else if (input && typeof input === 'object') {
      if (!input.socketPath) {
        host = input.hostname || input.host || '';
        const colonIdx = host.lastIndexOf(':');
        if (colonIdx > 0 && !host.startsWith('[')) {
          host = host.slice(0, colonIdx);
        }
      }
    }
    if (host) {
      assertAllowedHost(host, `${protoName}.request`);
    }
    return origFn.call(this, input, options, cb);
  };
}

http.request = wrapHttpRequest(http.request, 'http');
https.request = wrapHttpRequest(https.request, 'https');

if (typeof globalThis.fetch === 'function') {
  const origFetch = globalThis.fetch;
  globalThis.fetch = function patchedFetch(input, init) {
    const rawUrl = typeof input === 'string' ? input : input?.url || '';
    if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
      const u = new URL(rawUrl);
      assertAllowedHost(u.hostname, 'fetch');
    }
    return origFetch.call(this, input, init);
  };
}

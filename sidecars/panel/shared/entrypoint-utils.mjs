/**
 * @fileoverview Symlink-safe entrypoint detection for CLI/MCP/daemon Node ESM scripts.
 */

import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Normalizes a filesystem path through `realpathSync()` with fallback to `resolve()`.
 *
 * @param {string} rawPath
 * @returns {string}
 */
export function resolveCanonicalPath(rawPath) {
  if (!rawPath) return '';
  const abs = resolve(String(rawPath));
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

/**
 * Returns true when `importMetaUrl` matches `argv1` even if either path traverses symlinks.
 *
 * @param {string} importMetaUrl
 * @param {string} [argv1=process.argv[1]]
 * @returns {boolean}
 */
export function isDirectExecution(importMetaUrl, argv1 = process.argv[1]) {
  if (!argv1 || !importMetaUrl) return false;
  try {
    const invoked = resolveCanonicalPath(argv1);
    const current = resolveCanonicalPath(fileURLToPath(importMetaUrl));
    return Boolean(invoked && current && invoked === current);
  } catch {
    return false;
  }
}

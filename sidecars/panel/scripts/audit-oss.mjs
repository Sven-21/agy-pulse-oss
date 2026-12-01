#!/usr/bin/env node
/**
 * @fileoverview 8-Gate Open-Source Compliance, Security & Privacy Audit (`audit-oss.mjs`).
 *
 * Gates:
 *   1. Generic personal/secret leak scan across tracked files, bundles, and git diff since upstream/v1.5.5
 *   2. Optional external private blocklist via `--blocklist <file>` (never committed)
 *   3. Security redline scan (0 hits for CloudCode proxy, app.asar, CDP debug port, CLI settings writes)
 *   4. Live `/pulse/v1/*` strict read-only loopback contract check (405 Allow: GET, 0 CORS, allowlist)
 *   5. GPL-3.0 §5 audit (LICENSE byte-identical to upstream/v1.5.5, NOTICE SHA/date, modified headers)
 *   6. Bilingual README structural parity (`<!-- section:id -->` markers & code-block count/language parity)
 *   7. Reproducible bundle check (`npm run build && git diff --exit-code sidecars/panel/app.js sidecars/panel/styles.css`)
 *   8. Zero outbound network proof (clean empty-HOME test execution with `no-outbound-preload.mjs`)
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PANEL_ROOT = resolve(__dirname, '..');
const REPO_ROOT = resolve(PANEL_ROOT, '..', '..');
const UPSTREAM_TAG = 'upstream/v1.5.5';
const UPSTREAM_SHA = '710b09275f26a0028addcdf9b04194035e01eea2';

function parseArgs(argv) {
  let blocklistPath = '';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--blocklist' && i + 1 < argv.length) {
      blocklistPath = resolve(argv[i + 1]);
      i += 1;
    } else if (argv[i].startsWith('--blocklist=')) {
      blocklistPath = resolve(argv[i].slice('--blocklist='.length));
    }
  }
  return { blocklistPath };
}

function git(args, { allowFail = false, maxBuffer = 64 * 1024 * 1024 } = {}) {
  try {
    return execFileSync('git', args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      maxBuffer,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    if (allowFail) return null;
    throw err;
  }
}

function getTrackedFiles() {
  const raw = git(['ls-files']);
  return raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isBinaryPath(rel) {
  return /\.(?:png|jpg|jpeg|gif|webp|ico|zip|gz|db|sqlite|woff2?|ttf|eot|pdf)$/i.test(rel);
}

const ALLOWED_EMAIL_DOMAINS = new Set([
  'users.noreply.github.com',
  'example.com',
  'example.org',
  'example.net',
  'test.invalid',
  'localhost',
]);

// Placeholder / generic usernames or docs patterns permitted in docs & tests
const HOME_PATH_PLACEHOLDER_RE =
  /(?:\/(?:Users|home)\/(?:<[^>]+>|your[-_]?name|username|user|alice|bob|demo|example|antigravity|runner|ci|node)\b|C:\\Users\\(?:<[^>]+>|your[-_]?name|username|user|alice|bob|demo|example)\b)/i;

const GENERIC_LEAK_RULES = [
  {
    name: 'Personal macOS/Linux home path',
    re: /(?<![a-zA-Z0-9._-])\/(?:Users|home)\/[a-zA-Z0-9._-]{2,}\b/g,
    filter: (match, rel) => {
      if (HOME_PATH_PLACEHOLDER_RE.test(match)) return false;
      if (rel.includes('/test/') || rel.endsWith('audit-oss.mjs') || rel === 'CLOUD_HANDOFF_PLAN.md') {
        return false;
      }
      return true;
    },
  },
  {
    name: 'Personal Windows home path',
    re: /C:\\Users\\[a-zA-Z0-9._-]{2,}\b/g,
    filter: (match, rel) => {
      if (HOME_PATH_PLACEHOLDER_RE.test(match)) return false;
      if (rel.includes('/test/') || rel.endsWith('audit-oss.mjs') || rel === 'CLOUD_HANDOFF_PLAN.md') {
        return false;
      }
      return true;
    },
  },
  {
    name: 'Personal email address',
    re: /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g,
    filter: (match, rel) => {
      const lower = match.toLowerCase();
      const domain = lower.split('@')[1] || '';
      if (ALLOWED_EMAIL_DOMAINS.has(domain)) return false;
      // Ignore upstream test fixture emails & package/URL patterns inside tests or upstream history
      if (rel.includes('/test/') || rel === 'LICENSE' || rel === 'NOTICE' || rel === 'CHANGELOG.md') {
        return false;
      }
      if (lower.startsWith('noreply@') || lower.startsWith('security@')) return false;
      if (domain === 'gmail.com' && (lower.startsWith('demo') || lower.startsWith('user'))) return false;
      return true;
    },
  },
  {
    name: 'Hardcoded private RFC1918 IP:port',
    re: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}):\d{2,5}\b/g,
    filter: (_match, rel) => !rel.includes('/test/') && !rel.endsWith('audit-oss.mjs'),
  },
  {
    name: 'High-entropy credential/token pattern',
    re: /(?:ghp_[A-Za-z0-9]{30,}|gho_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9]{24,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/g,
    filter: (_match, rel) => !rel.endsWith('audit-oss.mjs'),
  },
];

function runGate1LeakScan(trackedFiles) {
  const failures = [];
  for (const rel of trackedFiles) {
    if (isBinaryPath(rel)) continue;
    const abs = join(REPO_ROOT, rel);
    if (!existsSync(abs)) continue;
    const content = readFileSync(abs, 'utf8');
    for (const rule of GENERIC_LEAK_RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(content)) !== null) {
        if (rule.filter(m[0], rel)) {
          failures.push(`${rel}: ${rule.name} -> "${m[0]}"`);
          break;
        }
      }
    }
  }

  // Also scan commit diffs & commit author/committer emails since upstream/v1.5.5
  const hasUpstreamTag = git(['rev-parse', '--verify', UPSTREAM_TAG], { allowFail: true });
  if (hasUpstreamTag) {
    const authors = git(['log', `${UPSTREAM_TAG}..HEAD`, '--format=%H %ae %ce']);
    for (const line of authors.split(/\r?\n/).filter(Boolean)) {
      const [sha, ae, ce] = line.split(/\s+/);
      for (const email of [ae, ce]) {
        const domain = String(email || '').toLowerCase().split('@')[1] || '';
        if (email && !ALLOWED_EMAIL_DOMAINS.has(domain)) {
          failures.push(`git commit ${sha.slice(0, 7)}: non-noreply email "${email}"`);
        }
      }
    }

    const addedLines = git(['log', '-p', `${UPSTREAM_TAG}..HEAD`, '--', '.', ':!sidecars/panel/test', ':!sidecars/panel/scripts/audit-oss.mjs', ':!CLOUD_HANDOFF_PLAN.md']);
    for (const line of addedLines.split(/\r?\n/)) {
      if (!line.startsWith('+') || line.startsWith('+++')) continue;
      const body = line.slice(1);
      for (const rule of GENERIC_LEAK_RULES) {
        if (rule.name === 'Personal email address') continue; // checked per-file & author above
        rule.re.lastIndex = 0;
        let m;
        while ((m = rule.re.exec(body)) !== null) {
          if (rule.filter(m[0], 'git-log')) {
            failures.push(`git log added line: ${rule.name} -> "${m[0]}"`);
            break;
          }
        }
      }
    }
  }

  return failures;
}

function runGate2Blocklist(trackedFiles, blocklistPath) {
  if (!blocklistPath) {
    return { skipped: true, failures: [] };
  }
  if (!existsSync(blocklistPath)) {
    return { skipped: false, failures: [`Blocklist file not found: ${blocklistPath}`] };
  }
  const terms = readFileSync(blocklistPath, 'utf8')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#'));

  const failures = [];
  for (const rel of trackedFiles) {
    if (isBinaryPath(rel)) continue;
    const abs = join(REPO_ROOT, rel);
    if (!existsSync(abs)) continue;
    const content = readFileSync(abs, 'utf8');
    for (const term of terms) {
      if (content.toLowerCase().includes(term.toLowerCase())) {
        failures.push(`${rel}: matched private blocklist entry`);
      }
    }
  }
  return { skipped: false, failures };
}

function runGate3SecurityRedlines(trackedFiles) {
  const runtimeFiles = trackedFiles.filter((rel) =>
    /^sidecars\/panel\/(?:(?:main|standalone|bridge-daemon|cli-statusline|mcp-entry)\.mjs|app\.js|styles\.css|(?:backend|shared|src)\/)/.test(
      rel
    )
  );

  const forbidden = [
    { label: 'SetCloudCodeURL', re: /\bSetCloudCodeURL\b/ },
    { label: 'cloudcode-proxy', re: /cloudcode-proxy/i },
    { label: 'app.asar mutation', re: /app\.asar/i },
    { label: 'remote-debugging-port', re: /remote-debugging-port/i },
    {
      label: 'Direct write to antigravity-cli/settings.json',
      re: /(?:writeFileSync|writeFile|saveJson)\s*\([^)]*antigravity-cli[^)]*settings\.json/i,
    },
  ];

  const failures = [];
  for (const rel of runtimeFiles) {
    const content = readFileSync(join(REPO_ROOT, rel), 'utf8');
    for (const rule of forbidden) {
      if (rule.re.test(content)) {
        failures.push(`${rel}: forbidden security pattern "${rule.label}"`);
      }
    }
  }
  return failures;
}

async function runGate4PulseApiContract() {
  const failures = [];
  const { createStandaloneWebServer } = await import(
    pathToFileURL(join(PANEL_ROOT, 'backend', 'standalone-server.mjs')).href
  );
  const { getDemoTelemetry } = await import(
    pathToFileURL(join(PANEL_ROOT, 'backend', 'demo-fixtures.mjs')).href
  );
  const {
    PULSE_HEALTH_KEYS,
    PULSE_QUOTA_KEYS,
    PULSE_SESSIONS_KEYS,
    PULSE_WORKERS_KEYS,
  } = await import(pathToFileURL(join(PANEL_ROOT, 'backend', 'pulse-api.mjs')).href);

  const srv = createStandaloneWebServer({
    host: '127.0.0.1',
    port: 0,
    demoMode: true,
    skipStartupDiscovery: true,
    getDemoTelemetry,
  });
  const status = await srv.start();
  try {
    const endpoints = [
      { path: '/pulse/v1/health', allowKeys: PULSE_HEALTH_KEYS },
      { path: '/pulse/v1/quota', allowKeys: PULSE_QUOTA_KEYS },
      { path: '/pulse/v1/sessions', allowKeys: PULSE_SESSIONS_KEYS },
      { path: '/pulse/v1/workers', allowKeys: PULSE_WORKERS_KEYS },
    ];

    for (const ep of endpoints) {
      const res = await fetch(`${status.url}${ep.path}`);
      if (res.status !== 200) {
        failures.push(`GET ${ep.path} returned ${res.status}`);
        continue;
      }
      for (const h of res.headers.keys()) {
        if (/^access-control-/i.test(h)) {
          failures.push(`GET ${ep.path} emitted forbidden CORS header "${h}"`);
        }
      }
      const text = await res.text();
      if (text.includes('Daily Focus') || text.includes('Demo turn #')) {
        failures.push(`GET ${ep.path} leaked prompt text or local feed content`);
      }
      const data = JSON.parse(text);
      const allowSet = new Set(ep.allowKeys);
      for (const k of ep.allowKeys) {
        if (!(k in data)) {
          failures.push(`GET ${ep.path} missing required allowlisted key "${k}"`);
        }
      }
      for (const k of Object.keys(data)) {
        if (!allowSet.has(k)) {
          failures.push(`GET ${ep.path} returned unexpected non-allowlisted key "${k}"`);
        }
      }

      const postRes = await fetch(`${status.url}${ep.path}`, { method: 'POST' });
      if (postRes.status !== 405 || postRes.headers.get('allow') !== 'GET') {
        failures.push(
          `POST ${ep.path} expected 405 + Allow: GET, got ${postRes.status} (Allow: ${postRes.headers.get('allow')})`
        );
      }
    }
  } finally {
    await srv.stop();
  }
  return failures;
}

function runGate5GplCompliance() {
  const failures = [];
  const hasUpstreamTag = git(['rev-parse', '--verify', UPSTREAM_TAG], { allowFail: true });
  if (!hasUpstreamTag) {
    failures.push(`Required upstream anchor tag "${UPSTREAM_TAG}" not found`);
    return failures;
  }

  // 1. LICENSE byte-identical to upstream/v1.5.5
  const curLicense = readFileSync(join(REPO_ROOT, 'LICENSE'));
  const upLicense = execFileSync('git', ['show', `${UPSTREAM_TAG}:LICENSE`], { cwd: REPO_ROOT });
  if (!curLicense.equals(upLicense)) {
    failures.push('LICENSE differs from upstream/v1.5.5 (must remain verbatim GPL-3.0)');
  }

  // 2. NOTICE contains upstream SHA, repository credit, and date
  const noticePath = join(REPO_ROOT, 'NOTICE');
  if (!existsSync(noticePath)) {
    failures.push('Missing root NOTICE file');
  } else {
    const notice = readFileSync(noticePath, 'utf8');
    if (!notice.includes(UPSTREAM_SHA)) {
      failures.push(`NOTICE missing upstream commit SHA ${UPSTREAM_SHA}`);
    }
    if (!notice.includes('yuhuan-dev/antigravity-usage-monitor')) {
      failures.push('NOTICE missing upstream repository credit');
    }
    if (!/2026/.test(notice)) {
      failures.push('NOTICE missing modification year/date');
    }
  }

  // 3. Every modified .js/.mjs/.css source file since upstream/v1.5.5 carries modification notice header
  const modifiedRaw = git(['diff', '--name-only', '--diff-filter=M', `${UPSTREAM_TAG}..HEAD`]);
  const modifiedSrc = modifiedRaw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(
      (f) =>
        /\.(?:js|mjs|css)$/.test(f) &&
        !f.includes('/test/') &&
        f !== 'sidecars/panel/app.js' &&
        f !== 'sidecars/panel/styles.css'
    );

  for (const rel of modifiedSrc) {
    const abs = join(REPO_ROOT, rel);
    if (!existsSync(abs)) continue;
    const headLines = readFileSync(abs, 'utf8').split(/\r?\n/).slice(0, 3).join('\n');
    if (!/Modified by AGY Pulse/i.test(headLines)) {
      failures.push(`${rel}: missing GPL-3.0 §5(a) modification notice header`);
    }
  }
  return failures;
}

function extractReadmeStructure(content) {
  const sections = [];
  const sectionRe = /<!--\s*section:([a-z0-9_-]+)\s*-->/gi;
  let m;
  while ((m = sectionRe.exec(content)) !== null) {
    sections.push(m[1]);
  }
  const codeBlocks = [];
  const lines = content.split(/\r?\n/);
  let inFence = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      if (!inFence) {
        inFence = true;
        codeBlocks.push(trimmed.slice(3).trim().toLowerCase());
      } else {
        inFence = false;
      }
    }
  }
  return { sections, codeBlocks };
}

function runGate6ReadmeParity() {
  const failures = [];
  const enPath = join(REPO_ROOT, 'README.md');
  const zhPath = join(REPO_ROOT, 'README.zh-CN.md');
  if (!existsSync(enPath) || !existsSync(zhPath)) {
    return ['Missing README.md or README.zh-CN.md'];
  }
  const en = extractReadmeStructure(readFileSync(enPath, 'utf8'));
  const zh = extractReadmeStructure(readFileSync(zhPath, 'utf8'));
  if (en.sections.length < 5) {
    failures.push(`README.md must declare >= 5 <!-- section:id --> parity markers (found ${en.sections.length})`);
  }
  if (JSON.stringify(en.sections) !== JSON.stringify(zh.sections)) {
    failures.push(
      `README section marker mismatch: EN=${JSON.stringify(en.sections)} vs ZH=${JSON.stringify(zh.sections)}`
    );
  }
  if (JSON.stringify(en.codeBlocks) !== JSON.stringify(zh.codeBlocks)) {
    failures.push(
      `README code-block count/language mismatch: EN=${JSON.stringify(en.codeBlocks)} vs ZH=${JSON.stringify(zh.codeBlocks)}`
    );
  }
  return failures;
}

function runGate7ReproducibleBundle() {
  const failures = [];
  const buildRes = spawnSync(process.execPath, [join(PANEL_ROOT, 'scripts', 'build-bundle.mjs')], {
    cwd: PANEL_ROOT,
    encoding: 'utf8',
  });
  if (buildRes.status !== 0) {
    failures.push(`build-bundle.mjs failed: ${buildRes.stderr || buildRes.stdout}`);
    return failures;
  }
  const diffRes = spawnSync(
    'git',
    ['diff', '--exit-code', 'sidecars/panel/app.js', 'sidecars/panel/styles.css'],
    { cwd: REPO_ROOT, encoding: 'utf8' }
  );
  if (diffRes.status !== 0) {
    failures.push('Compiled bundle sidecars/panel/app.js or styles.css is out of sync with src/ (run npm run build)');
  }
  return failures;
}

function runGate8ZeroOutboundProof() {
  const failures = [];
  const preloadUrl = pathToFileURL(join(PANEL_ROOT, 'scripts', 'no-outbound-preload.mjs')).href;
  const tempHome = mkdtempSync(join(tmpdir(), 'agy-pulse-zero-outbound-'));
  try {
    const existingOpts = String(process.env.NODE_OPTIONS || '').trim();
    const nodeOpts = `${existingOpts ? `${existingOpts} ` : ''}--import=${preloadUrl}`;
    const res = spawnSync(
      process.execPath,
      [
        '--test',
        'test/phase0-foundation.test.mjs',
        'test/phase1-hardening-and-api.test.mjs',
        'test/phase2-clarity-and-ux.test.mjs',
        'test/phase3-innovations.test.mjs',
        'test/standalone-and-discovery.test.mjs',
        'test/account-quota-history.test.mjs',
      ],
      {
        cwd: PANEL_ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: tempHome,
          USERPROFILE: tempHome,
          XDG_CONFIG_HOME: join(tempHome, '.config'),
          AGY_PULSE_DISABLE_LOCAL_OVERLAY: '1',
          NODE_OPTIONS: nodeOpts,
        },
      }
    );
    if (res.status !== 0) {
      failures.push(`Zero-outbound test run failed (exit ${res.status}):\n${(res.stderr || res.stdout).slice(-1200)}`);
    }
  } finally {
    try {
      rmSync(tempHome, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
  return failures;
}

async function main() {
  const { blocklistPath } = parseArgs(process.argv.slice(2));
  const trackedFiles = getTrackedFiles();
  let totalFailures = 0;

  const reportGate = (num, title, failures, { skipped = false } = {}) => {
    if (skipped) {
      console.log(`[SKIP] Gate ${num}: ${title} (no --blocklist provided)`);
      return;
    }
    if (failures.length === 0) {
      console.log(`[PASS] Gate ${num}: ${title}`);
    } else {
      totalFailures += failures.length;
      console.error(`[FAIL] Gate ${num}: ${title}`);
      for (const f of failures) {
        console.error(`  - ${f}`);
      }
    }
  };

  reportGate(1, 'Generic personal/secret leak scan (files + bundles + git log)', runGate1LeakScan(trackedFiles));
  const g2 = runGate2Blocklist(trackedFiles, blocklistPath);
  reportGate(2, 'Optional external private blocklist scan', g2.failures, { skipped: g2.skipped });
  reportGate(3, 'Security redlines (0 CloudCode/CDP/asar/CLI-write hits)', runGate3SecurityRedlines(trackedFiles));
  reportGate(4, 'Live /pulse/v1/* strict read-only loopback contract', await runGate4PulseApiContract());
  reportGate(5, 'GPL-3.0 §5 compliance (LICENSE, NOTICE, modified headers)', runGate5GplCompliance());
  reportGate(6, 'Bilingual README structural & code-block parity', runGate6ReadmeParity());
  reportGate(7, 'Reproducible bundle check (app.js & styles.css)', runGate7ReproducibleBundle());
  reportGate(8, 'Zero outbound network proof (clean HOME + net guard)', runGate8ZeroOutboundProof());

  if (totalFailures > 0) {
    console.error(`\n[audit:oss] FAILED with ${totalFailures} violation(s).`);
    process.exit(1);
  }
  console.log('\n[audit:oss] ALL 8 GATES PASSED.');
}

main().catch((err) => {
  console.error('[audit:oss] Fatal error:', err);
  process.exit(1);
});

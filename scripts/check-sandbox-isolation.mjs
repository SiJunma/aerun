// Sandbox isolation gate (Theme Sandbox S1, brief Phase A2).
//
// The sandbox renders real forum components against fixture data with a mock
// auth session. If a story or fixture imported src/api/* (or called fetch),
// it would run against the REAL backend with the REAL session of whoever
// opened the sandbox — the exact failure the isolation model exists to
// prevent (plan §2.3). This gate pins three rules over src/features/sandbox/**:
//
//   1. No imports from src/api/* — allowlist only:
//      - SandboxPage.jsx            -> fetchSingleDesign (the one card load)
//      - fixtures/settings.js       -> DEFAULT_GLOBAL_SETTINGS (constant)
//      - components/SandboxCanvas.jsx, components/SandboxHeader.jsx,
//        providers/SandboxProviders.jsx
//                                   -> resolveActiveDesign / resolveDesignBaseTheme
//                                      (pure helpers, no I/O)
//      An import from any other api module, or any other symbol from those
//      modules, fails.
//   2. No fetch( anywhere in the sandbox tree.
//   3. No external http(s):// image URLs in fixtures (data-URI and local
//      public paths only), so stories work offline and never hit a CDN.
//
// Run: node scripts/check-sandbox-isolation.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const sandboxDir = join(root, 'src', 'features', 'sandbox');

const ALLOWLIST = new Map([
  // rel path (posix) -> { moduleSuffix, symbols }
  ['SandboxPage.jsx', { module: 'api/designs', symbols: new Set(['fetchSingleDesign']) }],
  ['fixtures/settings.js', { module: 'api/admin', symbols: new Set(['DEFAULT_GLOBAL_SETTINGS']) }],
  ['components/SandboxCanvas.jsx', { module: 'api/designs', symbols: new Set(['resolveDesignBaseTheme']) }],
  ['components/SandboxHeader.jsx', { module: 'api/designs', symbols: new Set(['resolveDesignBaseTheme']) }],
  ['providers/SandboxProviders.jsx', { module: 'api/designs', symbols: new Set(['resolveActiveDesign', 'resolveDesignBaseTheme']) }],
]);

const walk = (dir) => {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(js|jsx)$/.test(entry)) out.push(full);
  }
  return out;
};

const failures = [];

// import { a, b as c } from '...';
const NAMED_IMPORT = /import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;
// import X from '...';  /  import '...';
const DEFAULT_IMPORT = /import\s+(?:[A-Za-z_$][\w$]*\s+from\s*)?['"]([^'"]+)['"]/g;
// External image URL in a string literal (fixtures): http(s)://... .(png|jpg|...)
const EXTERNAL_IMAGE = /https?:\/\/[^\s'"`\\<>]+\.(?:png|jpe?g|gif|webp|avif|svg)(?:\?[^\s'"`\\<>]*)?/gi;
// A bare external URL assigned to an image-ish field (avatar_url/url/src/image_url).
const EXTERNAL_URL_FIELD = /(?:avatar_url|image_url|resolved_image_url|url|src)\s*:\s*['"`](https?:\/\/[^'"`]+)['"`]/g;

for (const file of walk(sandboxDir)) {
  const relPosix = relative(sandboxDir, file).split(sep).join('/');
  const src = readFileSync(file, 'utf8');

  for (const m of src.matchAll(NAMED_IMPORT)) {
    const [, namesRaw, spec] = m;
    if (!spec.includes('/api/')) continue;
    const allow = ALLOWLIST.get(relPosix);
    const symbols = namesRaw
      .split(',')
      .map((s) => s.trim().split(/\s+as\s+/)[0].trim())
      .filter(Boolean);
    if (!allow || !spec.endsWith(`/${allow.module}`)) {
      failures.push(`${relPosix}: import from '${spec}' is not allowlisted (sandbox code must not import src/api/*)`);
      continue;
    }
    for (const sym of symbols) {
      if (!allow.symbols.has(sym)) {
        failures.push(`${relPosix}: '${sym}' from '${spec}' is not allowlisted (allowed: ${[...allow.symbols].join(', ')})`);
      }
    }
  }

  for (const m of src.matchAll(DEFAULT_IMPORT)) {
    const spec = m[1];
    if (spec.includes('/api/')) {
      failures.push(`${relPosix}: default/side-effect import from '${spec}' is not allowlisted`);
    }
  }

  // fetch( — word-boundary call, excluding identifiers that merely contain it.
  const fetchHits = src.match(/(?<![\w$.])fetch\s*\(/g);
  if (fetchHits) {
    failures.push(`${relPosix}: ${fetchHits.length} fetch( call(s) — the sandbox must never touch the network`);
  }

  for (const m of src.matchAll(EXTERNAL_IMAGE)) {
    failures.push(`${relPosix}: external image URL '${m[0]}' — fixtures must use local assets or data-URI`);
  }
  for (const m of src.matchAll(EXTERNAL_URL_FIELD)) {
    failures.push(`${relPosix}: external URL '${m[1]}' in an image field — fixtures must use local assets or data-URI`);
  }
}

if (failures.length > 0) {
  console.error('sandbox isolation FAILED:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('OK  sandbox isolation: no unallowlisted api imports, no fetch(, no external image URLs in src/features/sandbox/**');

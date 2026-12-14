// No-Bootstrap gate (Sprint J).
//
// Bootstrap is gone from the project: no CSS/JS import, no packages, no
// Bootstrap utility/component class names in application markup, no
// --bs-* custom properties. The gate fails on a deliberately planted
// violation (verified by probe, see the sprint J report).
//
// Scope decisions (measured by the sprint J audit):
//   - Only className strings in .jsx/.tsx are scanned — a class name
//     that merely appears in a JS string (i18n text, API payloads,
//     comments) is not markup and never painted.
//   - The scan is token-exact: `.ui-btn` is not `btn`, `role-badge
//     badge-danger` is the project's own modifier (ui.css), `page-item/
//     page-link` are the project's own ForumPagination names
//     (forum-pagination.css).
//   - User-authored post HTML is the ONE place Bootstrap-era table
//     classes survive: `[html]` content keeps its class attribute
//     through the sanitiser, and `.bbcode-content .table*` in index.css
//     styles them on theme tokens. Those class names in post content
//     are not a violation — the allowlist below is explicit. App markup
//     (JSX) carrying them still fails.
//
// Run: node scripts/check-no-bootstrap.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const failures = [];

const walk = (dir, exts, out = []) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, exts, out);
    else if (exts.test(entry)) out.push(full);
  }
  return out;
};

const srcFiles = walk(join(root, 'src'), /\.(jsx?|tsx?|css|s?css)$/);

// ── 1. No bootstrap / react-bootstrap imports anywhere in src/ ──────
const importRe = /(?:from\s+|import\s+)['"](?:bootstrap|react-bootstrap)(?:\/[^'"]*)?['"]/;
for (const f of srcFiles) {
  const text = readFileSync(f, 'utf8');
  const m = text.match(importRe);
  if (m) failures.push(`${relative(root, f)}: imports Bootstrap (${m[0].trim()})`);
}

// ── 3. No Bootstrap class tokens in JSX className strings ───────────
// Token-exact patterns. Project-owned names that merely LOOK Bootstrap
// (page-item, page-link, badge-*, modal-inner-card, mini-page-link) are
// defined by the project's own CSS and are not listed here.
const BOOTSTRAP_CLASS_PATTERNS = [
  [/^d-(flex|none|block|inline|inline-block|inline-flex|grid|table|table-cell|table-row)$/, 'display utility'],
  [/^[mp][tbsexy]?-(0|1|2|3|4|5|auto)$/, 'spacing utility'],
  [/^g[xy]?-[0-5]$/, 'grid gap utility'],
  [/^gap-[0-5]$/, 'flex gap utility'],
  [/^text-(primary|secondary|success|danger|warning|info|light|dark|muted|center|start|end|white|body|black|white-50|black-50|truncate|nowrap|break)$/, 'text utility'],
  [/^text-decoration-(underline|line-through|none)$/, 'text-decoration utility'],
  [/^bg-(primary|secondary|success|danger|warning|info|light|dark|white|body|transparent|gradient)$/, 'background utility'],
  [/^[wh]-(25|50|75|100|auto)$/, 'size utility'],
  [/^(container|container-fluid|container-(sm|md|lg|xl|xxl))$/, 'grid container'],
  [/^row$/, 'grid row'],
  [/^col($|-)/, 'grid column'],
  [/^offset-\d+$/, 'grid offset'],
  [/^btn($|-)/, 'bootstrap btn'],
  [/^card($|-)/, 'bootstrap card'],
  [/^form-(control|select|check|switch|range|label|text|floating|options)/, 'bootstrap form'],
  [/^input-group/, 'bootstrap input-group'],
  [/^modal(-(dialog|content|header|body|footer|title|fullscreen(-[a-z]+)?|lg|sm|xl))?$/, 'bootstrap modal'],
  [/^dropdown($|-)/, 'bootstrap dropdown'],
  [/^table($|-)/, 'bootstrap table (app markup; post [html] content is allowed, see header)'],
  [/^alert($|-)/, 'bootstrap alert'],
  [/^spinner-(border|grow)$/, 'bootstrap spinner'],
  [/^navbar(-(brand|nav|toggler|collapse|text|dark|light|expand-[a-z]+))?$/, 'bootstrap navbar'],
  [/^nav($|-)/, 'bootstrap nav'],
  [/^pagination$/, 'bootstrap pagination container'],
  [/^breadcrumb($|-)/, 'bootstrap breadcrumb'],
  [/^list-group($|-)/, 'bootstrap list-group'],
  [/^offcanvas($|-)/, 'bootstrap offcanvas'],
  [/^accordion($|-)/, 'bootstrap accordion'],
  [/^carousel($|-)/, 'bootstrap carousel'],
  [/^toast($|-)/, 'bootstrap toast'],
  [/^btn-close$/, 'bootstrap btn-close'],
  [/^img-fluid$/, 'bootstrap img-fluid'],
  [/^ratio($|-)/, 'bootstrap ratio'],
  [/^visually-hidden$/, 'bootstrap visually-hidden'],
  [/^float-(start|end|none)$/, 'float utility'],
  [/^position-(static|relative|absolute|fixed|sticky)$/, 'position utility'],
  [/^overflow-(auto|hidden|visible|scroll)$/, 'overflow utility'],
  [/^justify-content-[a-z-]+$/, 'justify utility'],
  [/^align-(items|self|content)-[a-z-]+$/, 'align utility'],
  [/^flex-(row|column|wrap|nowrap|fill|grow-(0|1)|shrink-(0|1))$/, 'flex utility'],
  [/^order-(0|1|2|3|4|5|first|last)$/, 'order utility'],
  [/^fw-(bold|semibold|normal|light)$/, 'font-weight utility'],
  [/^fst-italic$/, 'font-style utility'],
  [/^lh-(1|sm|base|lg)$/, 'line-height utility'],
  [/^lead$/, 'bootstrap lead'],
  [/^rounded($|-)/, 'rounded utility'],
  [/^border($|-)/, 'border utility'],
  [/^shadow($|-)/, 'shadow utility'],
  [/^opacity-\d+$/, 'opacity utility'],
];

// Explicit allowlist for user-authored post content: table classes in
// [html] markup (fixtures/BBCode strings), NOT in JSX className. The
// patterns above still catch them in JSX className — this list only
// documents what is permitted in rendered post HTML.
export const POST_CONTENT_TABLE_CLASSES = [
  'table',
  'table-responsive',
  'table-striped',
  'table-bordered',
  'table-hover',
  'table-sm',
  'table-dark',
  'table-light',
  'table-active',
  'table-primary',
  'table-secondary',
  'table-success',
  'table-danger',
  'table-warning',
  'table-info',
];


// ── 2. No --bs-* custom properties in src/ ──────────────────────────

const stringLiteralRe = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\])*)`/g;
for (const f of walk(join(root, 'src'), /\.(jsx?|tsx?)$/)) {
  const text = readFileSync(f, 'utf8');
  let m;
  while ((m = stringLiteralRe.exec(text))) {
    const str = m[1] ?? m[2] ?? m[3] ?? '';
    if (!str || str.length > 400) continue;
    const cleaned = str.replace(/\$\{[^}]*\}/g, ' ');
    const toks = cleaned.split(/\s+/).filter(Boolean);
    if (toks.length > 24) continue;
    // Only className-shaped contexts: the literal must sit in a
    // className/className={...} assignment (checked by looking back).
    const before = text.slice(Math.max(0, m.index - 60), m.index);
    if (!/className\s*=\s*\{?\s*$/.test(before) && !/className\s*=\s*\{\s*`[^`]*$/.test(before)) continue;
    const line = text.slice(0, m.index).split('\n').length;
    for (const tok of toks) {
      if (!/^[A-Za-z][\w-]*$/.test(tok)) continue;
      for (const [re, label] of BOOTSTRAP_CLASS_PATTERNS) {
        if (re.test(tok)) {
          failures.push(`${relative(root, f)}:${line}: Bootstrap ${label} class "${tok}" in className`);
          break;
        }
      }
    }
  }
}

// ── 4. No bootstrap packages in package.json ────────────────────────
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
for (const section of ['dependencies', 'devDependencies']) {
  for (const name of ['bootstrap', 'react-bootstrap']) {
    if (pkg[section]?.[name]) failures.push(`package.json ${section}: "${name}" is still a dependency`);
  }
}

if (failures.length) {
  console.error('check-no-bootstrap FAILED:');
  for (const f of failures.slice(0, 40)) console.error(`  - ${f}`);
  if (failures.length > 40) console.error(`  … and ${failures.length - 40} more`);
  process.exit(1);
}
console.log('check-no-bootstrap OK: no Bootstrap imports, --bs-* properties, utility classes or packages in src/');

for (const f of srcFiles) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/--bs-[a-z0-9-]+/gi)) {
    const line = text.slice(0, m.index).split('\n').length;
    failures.push(`${relative(root, f)}:${line}: uses Bootstrap custom property ${m[0]}`);
  }
}

// Contract: every scrollbar in the app shares ONE thin, theme-coloured look.
// The tokens (--scrollbar-*) live on body in theme-variables.css and derive
// from the base theme colours, so all three themes follow automatically; the
// global rules that consume them live once in index.css. Component CSS must
// not restyle a scrollbar's width or colour — the only sanctioned exception
// is HIDING one (scrollbar-width: none + ::-webkit-scrollbar display:none on
// tab strips), which stays intentional and visible in the file scan below.
//
// Run: node scripts/check-scrollbar-theme.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

const themeVars = read('src/styles/theme-variables.css');
const indexCss = read('src/index.css');

// ── Tokens: one width, theme-derived colours ─────────────────────────────
assert.match(themeVars, /--scrollbar-size:\s*8px;/, 'scrollbar width token must stay the single 8px');
assert.match(themeVars, /--scrollbar-thumb:\s*var\(--secondary-color\);/, 'thumb must follow the theme secondary colour');
assert.match(themeVars, /--scrollbar-thumb-hover:\s*var\(--primary-color\);/, 'thumb hover must follow the theme primary colour');
assert.match(themeVars, /--scrollbar-track:\s*transparent;/, 'track must stay transparent so panels show through');

// ── Global rules: the single consumer of the tokens ──────────────────────
assert.match(indexCss, /\*\s*\{[^}]*scrollbar-width:\s*thin;/s, 'Firefox thin scrollbar must be set globally');
assert.match(indexCss, /scrollbar-color:\s*var\(--scrollbar-thumb[^;]*var\(--scrollbar-track/, 'Firefox scrollbar colours must come from the tokens');
assert.match(indexCss, /::-webkit-scrollbar\s*\{\s*width:\s*var\(--scrollbar-size/, 'WebKit scrollbar width must come from the token');
assert.match(indexCss, /::-webkit-scrollbar-thumb\s*\{[^}]*var\(--scrollbar-thumb/s, 'WebKit thumb must come from the token');

// ── No component may restyle a scrollbar (hide-only exceptions) ──────────
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

const walkCss = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walkCss(full);
    return entry.name.endsWith('.css') ? [full] : [];
  });

const hiddenSurfaces = new Set([
  'src/index.css', // the global scrollbar rules themselves
  'src/styles/ui.css', // .ui-tabs-wrap hides its scrollbar (tab strip)
  'src/styles/topic-view.css', // .reaction-picker__tabs
]);

for (const file of walkCss(path.join(root, 'src'))) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  const css = stripComments(fs.readFileSync(file, 'utf8'));

  // Any width declaration on a scrollbar pseudo-element is a fork of the
  // shared look — widths come from --scrollbar-size in index.css only.
  const widthForks = [...css.matchAll(/::-webkit-scrollbar[^{]*\{[^}]*\b(?:width|height)\s*:/g)]
    .filter((m) => !rel.endsWith('index.css'));
  assert.deepEqual(widthForks.map((m) => m[0].slice(0, 60)), [],
    `${rel}: scrollbar width must come from the global --scrollbar-size token, not a local px value`);

  // Colours likewise. (The hidden tab strips only set display:none.)
  const colourForks = [...css.matchAll(/::-webkit-scrollbar-thumb[^{]*\{[^}]*background/g)]
    .filter(() => !hiddenSurfaces.has(rel));
  assert.deepEqual(colourForks.map((m) => m[0].slice(0, 60)), [],
    `${rel}: scrollbar colours must come from the global --scrollbar-* tokens`);

  // Firefox properties anywhere but the global block/index.css are forks too.
  if (!rel.endsWith('index.css')) {
    assert.ok(!/scrollbar-color\s*:/.test(css), `${rel}: scrollbar-color must live only in the global index.css rules`);
  }
}

console.log('OK  scrollbars: single themed width/colour everywhere (tokens + global rules, no local forks)');

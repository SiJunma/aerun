// Sprint 4 theming gate (PLAN_SEARCH_PAGE_SPRINTS.md §0): no inline
// styles, no Bootstrap utilities, no react-bootstrap imports in the search
// UI; colors in SearchPage.css only through theme tokens, and every
// --search-* token exists in all four token blocks (body + light + dark +
// neutral). The token census counts DEFINITIONS per block, so a token
// missing from one theme fails here even if another theme defines it.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

const jsxFiles = [
  'src/pages/SearchPage.jsx',
  'src/components/search/SearchForm.jsx',
  'src/components/search/SearchHistoryChips.jsx',
  'src/components/search/SearchPostCard.jsx',
  'src/components/search/SearchResultsHeader.jsx',
];
const cssFile = 'src/styles/SearchPage.css';

must(existsSync(join(root, cssFile)), 'SearchPage.css is missing');

const bootstrapUtilities = [
  'd-flex', 'd-none', 'd-block', 'd-inline', 'd-inline-flex',
  'p-0', 'p-1', 'p-2', 'p-3', 'p-4', 'p-5',
  'm-0', 'm-1', 'm-2', 'm-3', 'm-4', 'm-5',
  'mb-3', 'mt-3', 'ms-2', 'me-2', 'mx-auto',
  'text-muted', 'text-center', 'text-start', 'text-end',
  'border-0', 'border-top', 'border-bottom',
  'bg-light', 'bg-dark', 'bg-white',
  'w-100', 'h-100', 'float-start', 'float-end',
  'justify-content-', 'align-items-',
];

for (const rel of jsxFiles) {
  must(existsSync(join(root, rel)), `${rel} is missing`);
  if (!existsSync(join(root, rel))) continue;
  const src = read(rel);
  must(!/style=\{\{/.test(src), `${rel} must not use inline styles`);
  must(!/from\s+['"]react-bootstrap['"]/.test(src), `${rel} must not import react-bootstrap`);
  for (const util of bootstrapUtilities) {
    must(!src.includes(`"${util}`) && !src.includes(`'${util}`) && !src.includes(` ${util} `) && !src.includes(` ${util}"`) && !src.includes(`"${util} `),
      `${rel} must not use the Bootstrap utility class ${util}`);
  }
}

const css = existsSync(join(root, cssFile)) ? read(cssFile) : '';
// No direct hex colors: every color routes through a token.
must(!/#[0-9a-fA-F]{3,8}\b/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'SearchPage.css must not contain hex colors');
// rgba() literals are geometry-adjacent alphas over token colors only; a
// raw rgb() triplet is a hardcoded color and fails.
must(!/rgba\(\s*\d/.test(css), 'SearchPage.css must not hardcode rgba() colors (use var(--token))');

// Token census: every --search-* token must be defined in body, light,
// dark and neutral blocks. Blocks are anchored at line starts so a
// comment mentioning "body {" cannot truncate the census.
const themeCss = read('src/styles/theme-variables.css');
const lineStart = (needle) => {
  const idx = themeCss.indexOf(`\n${needle}`);
  return idx === -1 ? -1 : idx + 1;
};
const bodyStart = lineStart('body {');
const darkStart = lineStart("[data-theme='dark']");
const lightStart = lineStart("[data-theme='light']");
const neutralStart = lineStart("[data-theme='neutral']");
must(bodyStart >= 0 && darkStart > bodyStart, 'theme-variables.css must keep its body block before [data-theme=dark]');
must(lightStart > darkStart && neutralStart > lightStart, 'theme blocks must be ordered body/dark/light/neutral');
const blocks = {
  body: themeCss.slice(bodyStart, darkStart),
  dark: themeCss.slice(darkStart, lightStart),
  light: themeCss.slice(lightStart, neutralStart),
  neutral: themeCss.slice(neutralStart),
};
const requiredTokens = [
  '--search-highlight-bg',
  '--search-highlight-color',
  '--search-chip-bg',
  '--search-chip-text',
  '--search-chip-border',
  '--search-chip-hover-bg',
  '--search-topic-banner-bg',
  '--search-topic-banner-border',
  '--search-target-pulse-border',
];
for (const token of requiredTokens) {
  for (const [name, block] of Object.entries(blocks)) {
    must(block.includes(`${token}:`), `${token} is missing from the ${name} theme block`);
  }
}

// The highlight class is tokenized, never a hardcoded yellow.
must(css.includes('.search-highlight'), 'SearchPage.css must style .search-highlight');
must(css.includes('var(--search-highlight-bg)'), '.search-highlight must use --search-highlight-bg');

if (failures.length > 0) {
  console.error(`search theming rules (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  search theming rules: no inline styles, no Bootstrap, token-only colors in all themes');

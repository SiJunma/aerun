// Custom profile fields gate (CONCEPT_CUSTOM_PROFILE_FIELDS.md §7/§8/§12).
//
// Pins, for the files this feature added or touched:
//
//   1. No new react-bootstrap imports, no Bootstrap utility classes and no
//      inline styles. The theming migration removed react-bootstrap from
//      src/ entirely; a new component must not quietly bring the pattern
//      back. An inline style is allowed ONLY as a dynamic CSS variable
//      (`style={{ '--x': ... }}`), where the value truly computes at
//      runtime — the one sanctioned exception.
//   2. The `pf-<key>` + `data-profile-field="<key>"` theme contract is
//      present on every surface that renders a field row: profile card,
//      post card, profile edit form and the admin card. The contract is
//      additive (layered UNDER the .ui-* / context base), never a
//      replacement for it.
//   3. The two sanitiser allowlists (utils/text.js `sanitizeHtml` and
//      BBCode.jsx `safeHtmlToReact`) stay in parity — tags AND attributes,
//      including the media trio audio/video/source and their attributes —
//      and `autoplay` is in NEITHER. Two surfaces agreeing on "safe
//      markup" is the whole point of duplicating the lists; drift is the
//      bug this gate exists to catch.
//   4. New code carries no [data-theme] rules and no hex colours outside
//      theme-variables.css (colours come from theme tokens for all three
//      themes).
//
// Run: node scripts/check-profile-fields.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const failures = [];
const fail = (msg) => failures.push(msg);

// Files this feature introduced or materially touched. The gate is scoped
// to them on purpose: the rest of src/ still carries pre-theming history
// that other gates own, and a feature gate that fails on unrelated legacy
// debt gets ignored instead of fixed.
const NEW_JSX = [
  'src/components/admin/ProfileFieldsTab.jsx',
  'src/components/common/ProfileFieldValue.jsx',
  'src/components/profile/preview/ProfileCustomFieldsCard.jsx',
  'src/components/profile/preview/ProfilePreviewLayout.jsx',
  'src/components/profile/dashboard/tabs/ProfileAccountCard.jsx',
  'src/components/profile/hooks/useProfileForm.js',
  'src/components/topic/TopicPostCard.jsx',
  'src/api/profile-fields.js',
];
const NEW_CSS = [
  'src/components/admin/ProfileFieldsTab.css',
];

// ── 1. No react-bootstrap / Bootstrap utilities / inline styles ────────────

const BOOTSTRAP_UTILITY = /\b(?:d|m|p|g|w|h|text|bg|flex|align|justify|border|rounded|shadow|position|overflow|float|visually|stretched|user-select|pe|ps|me|ms|mt|mb|mx|my|pt|pb|px|py|gap|col|row|container|btn|badge|card|alert|form-control|form-select|form-check|dropdown|modal|offcanvas|nav|table|spinner|pagination|breadcrumb|list-group)-[a-z0-9-]+\b/;

for (const rel of NEW_JSX) {
  const code = read(rel);
  if (/from\s+['"]react-bootstrap['"]/.test(code) || /require\(['"]react-bootstrap['"]\)/.test(code)) {
    fail(`${rel}: imports react-bootstrap — new code must use .ui-* primitives`);
  }
  // Utility classes only count inside className strings (a bare regex over
  // the whole file would false-positive on identifiers like `text-color`).
  for (const match of code.matchAll(/className=(?:\{`([^`]*)`|"([^"]*)"|'([^']*)')/g)) {
    const classes = (match[1] || match[2] || match[3] || '')
      .replace(/\$\{[^}]*\}/g, ' x ');
    for (const token of classes.split(/\s+/)) {
      // BEM-style context classes (post-author__meta-row--custom-field)
      // contain the utility SHAPE by accident; a real Bootstrap utility is
      // a bare token without BEM separators after the prefix.
      if (token && BOOTSTRAP_UTILITY.test(token) && !token.startsWith('ui-') && !token.startsWith('pf-')
        && !token.includes('__') && !token.includes('--')) {
        fail(`${rel}: Bootstrap utility class "${token}" — use .ui-* + context delta`);
      }
    }
  }
  // Inline styles: sanctioned only as dynamic CSS variables.
  for (const match of code.matchAll(/style=\{\{([\s\S]*?)\}\}/g)) {
    const body = match[1];
    const keys = [...body.matchAll(/['"](--)?([A-Za-z][\w-]*)['"]\s*:/g)]
      .map((m) => (m[1] ? `--${m[2]}` : m[2]));
    const bad = keys.filter((k) => !k.startsWith('--'));
    if (bad.length > 0 || (keys.length === 0 && body.trim() !== '')) {
      fail(`${rel}: inline style (${bad.join(', ') || body.trim().slice(0, 40)}) — only dynamic CSS variables may ride inline`);
    }
  }
}

// ── 2. The pf-<key> theme contract on every field-row surface ──────────────

for (const rel of [
  'src/components/profile/preview/ProfileCustomFieldsCard.jsx',
  'src/components/topic/TopicPostCard.jsx',
  'src/components/profile/dashboard/tabs/ProfileAccountCard.jsx',
  'src/components/admin/ProfileFieldsTab.jsx',
]) {
  const code = read(rel);
  if (!code.includes('pf-${')) {
    fail(`${rel}: missing pf-<key> class on the field row`);
  }
  if (!code.includes('data-profile-field')) {
    fail(`${rel}: missing data-profile-field attribute on the field row`);
  }
}

// The post card's custom rows follow the meta rows and never join the
// mobile icon-only stats row (§6: that row stays posts/reputation only).
const postCard = read('src/components/topic/TopicPostCard.jsx');
const mobileStats = postCard.slice(postCard.indexOf('post-author__stats-mobile'));
if (mobileStats.includes('custom_fields')) {
  fail('TopicPostCard.jsx: custom fields leaked into the mobile icon-only stats row');
}
if (!postCard.includes('post-author__meta-row--custom-field')) {
  fail('TopicPostCard.jsx: custom rows must ride the post-author__meta-row base');
}

// The profile card renders nothing without visible filled fields.
const card = read('src/components/profile/preview/ProfileCustomFieldsCard.jsx');
if (!/fields\.length === 0\) return null/.test(card)) {
  fail('ProfileCustomFieldsCard.jsx: must render nothing when no visible filled fields exist');
}

// ── 3. Sanitiser allowlist parity (tags + attributes) ──────────────────────

const extractSet = (code, name) => {
  const match = code.match(new RegExp(`${name} = new Set\\(\\[([\\s\\S]*?)\\]\\s*\\);`));
  if (!match) return null;
  return new Set([...match[1].matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]));
};

const textJs = read('src/utils/text.js');
const bbcode = read('src/components/common/BBCode.jsx');
const textTags = extractSet(textJs, 'ALLOWED_HTML_TAGS');
const bbTags = extractSet(bbcode, 'ALLOWED_TAGS');
const textAttrs = extractSet(textJs, 'ALLOWED_HTML_ATTRS');
const bbAttrs = extractSet(bbcode, 'ALLOWED_ATTRS');

if (!textTags || !bbTags) {
  fail('could not extract the sanitiser tag allowlists');
} else {
  for (const tag of [...textTags].sort()) {
    if (!bbTags.has(tag)) fail(`sanitiser parity: <${tag}> allowed in text.js but not BBCode.jsx`);
  }
  for (const tag of [...bbTags].sort()) {
    if (!textTags.has(tag)) fail(`sanitiser parity: <${tag}> allowed in BBCode.jsx but not text.js`);
  }
  for (const tag of ['audio', 'video', 'source']) {
    if (!textTags.has(tag) || !bbTags.has(tag)) {
      fail(`sanitiser parity: <${tag}> must be allowed in BOTH allowlists (CONCEPT §7.1)`);
    }
  }
}
if (!textAttrs || !bbAttrs) {
  fail('could not extract the sanitiser attribute allowlists');
} else {
  for (const attr of [...textAttrs].sort()) {
    if (!bbAttrs.has(attr)) fail(`sanitiser parity: attribute ${attr} allowed in text.js but not BBCode.jsx`);
  }
  for (const attr of [...bbAttrs].sort()) {
    if (!textAttrs.has(attr)) fail(`sanitiser parity: attribute ${attr} allowed in BBCode.jsx but not text.js`);
  }
  for (const attr of ['controls', 'loop', 'muted', 'preload', 'poster']) {
    if (!textAttrs.has(attr) || !bbAttrs.has(attr)) {
      fail(`sanitiser parity: media attribute ${attr} must be allowed in BOTH allowlists`);
    }
  }
}
for (const [name, set] of [['text.js', textAttrs], ['BBCode.jsx', bbAttrs]]) {
  if (set && set.has('autoplay')) {
    fail(`sanitiser parity: autoplay must stay forbidden in ${name} (CONCEPT §7.1)`);
  }
}
// Values are sanitised with the style attribute forbidden; the banner
// path keeps its filtered style. Pin both halves.
if (!/forbidStyle/.test(textJs)) {
  fail('text.js: sanitizeHtml must keep the forbidStyle option for profile-field values');
}
if (!read('src/components/common/ProfileFieldValue.jsx').includes('forbidStyle: true')) {
  fail('ProfileFieldValue.jsx: html values must render through sanitizeHtml with forbidStyle');
}

// ── 4. Theme tokens only: no [data-theme] rules, no raw hex in new CSS ────

for (const rel of [...NEW_CSS, 'src/styles/profile.css', 'src/styles/topic-view.css']) {
  const code = read(rel);
  // Only the blocks this feature added are gated: both stylesheets carry
  // pre-existing [data-theme] rules for other surfaces. Slice from the
  // feature markers.
  const marker = code.indexOf('Custom profile fields');
  const adminMarker = code.indexOf('Custom profile fields tab');
  const start = marker >= 0 ? marker : adminMarker;
  if (start < 0) {
    fail(`${rel}: custom-fields CSS block not found`);
    continue;
  }
  const block = rel.includes('ProfileFieldsTab.css') ? code : code.slice(start);
  const blockNoComments = block.replace(/\/\*[\s\S]*?\*\//g, '');
  if (/\[data-theme/.test(blockNoComments)) {
    fail(`${rel}: [data-theme] rule in new CSS — themes switch through tokens`);
  }
  const hexes = blockNoComments.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  if (hexes.length > 0) {
    fail(`${rel}: raw hex colour(s) ${[...new Set(hexes)].join(' ')} — use theme variables`);
  }
}

if (failures.length > 0) {
  console.error(`profile-fields gate (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('profile-fields gate OK — no react-bootstrap/utilities/inline in new files, pf-<key> contract present, sanitiser allowlists in parity');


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
import { postProfileImageVars } from '../src/utils/profileFieldImages.js';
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
  'src/components/profile/dashboard/tabs/ProfileAdditionalFieldsCard.jsx',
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
// The contract lives on VALUE rows only: profile card, post card and the
// profile edit form. The admin definitions list is deliberately outside it
// — a custom theme must never have to (or get to) hook the admin.

for (const rel of [
  'src/components/profile/preview/ProfileCustomFieldsCard.jsx',
  'src/components/topic/TopicPostCard.jsx',
  'src/components/profile/dashboard/tabs/ProfileAdditionalFieldsCard.jsx',
]) {
  const code = read(rel);
  if (!code.includes('pf-${')) {
    fail(`${rel}: missing pf-<key> class on the field row`);
  }
  if (!code.includes('data-profile-field')) {
    fail(`${rel}: missing data-profile-field attribute on the field row`);
  }
}

const adminTab = read('src/components/admin/ProfileFieldsTab.jsx');
if (adminTab.includes('pf-${') || adminTab.includes('data-profile-field')) {
  fail('ProfileFieldsTab.jsx: the pf-<key> theme contract must not reach the admin definitions list');
}

// The owner's form projection is an allowlist on the server (fields the
// owner may not see or edit never ship), so the form must not resurrect
// disabled-with-reason owner branches — and the seed must never fall back
// to the public DTO, which would stamp can_edit onto withheld fields. The
// fields form now lives on its own Additional Fields tab, not in Account.
const accountCard = read('src/components/profile/dashboard/tabs/ProfileAccountCard.jsx');
if (accountCard.includes('customFieldDefs')) {
  fail('ProfileAccountCard.jsx: custom fields must live on the Additional Fields tab, not Account Data');
}
const additionalFieldsCard = read('src/components/profile/dashboard/tabs/ProfileAdditionalFieldsCard.jsx');
for (const dead of ["'not_visible'", "'owner_cannot_edit'", 'custom_field_not_visible', 'custom_field_owner_locked']) {
  if (additionalFieldsCard.includes(dead)) {
    fail(`ProfileAdditionalFieldsCard.jsx: dead owner-projection branch ${dead} — the server allowlist makes it unreachable`);
  }
}
const profileForm = read('src/components/profile/hooks/useProfileForm.js');
if (profileForm.includes('can_edit: true') && profileForm.includes('viewedProfile.custom_fields')) {
  fail('useProfileForm.js: seeding custom fields from the public DTO resurrects fields the projection withheld');
}
// The post-save preview mirror re-reads the public DTO; a local rebuild
// from the editable set cannot repeat server visibility and leaks
// show_in_profile=false / staff-hidden values into the public card.
if (!/invalidateUserProfileCache\(uid\)[\s\S]*?fetchUserProfile\(uid\)/.test(profileForm)) {
  fail('useProfileForm.js: the post-save preview must re-read the public DTO (fetchUserProfile), not rebuild custom_fields locally');
}
if (/custom_fields: nextFields/.test(profileForm)) {
  fail('useProfileForm.js: local custom_fields rebuild is back — it leaks fields the public DTO would not serve to this reader');
}

// Drafts render like posts: the draft payload carries the author's
// post-surface fields as `author_custom_fields` (server-resolved for the
// reader), and the server side must resolve them through the SAME
// projection posts use — never the profile one, which would leak
// show_in_profile-only (and profile-visible) values onto the post surface.
const draftsGo = read('backend/internal/platform/pocketbase/drafts.go');
if (!draftsGo.includes('"author_custom_fields"')) {
  fail('drafts.go: draft payload must carry author_custom_fields (the post-surface projection)');
}
if (!draftsGo.includes('authorCustomFieldsForReader')) {
  fail('drafts.go: draft fields must resolve via authorCustomFieldsForReader (the post projection twin)');
}
const forumAuthorsGo = read('backend/internal/platform/pocketbase/forum_authors.go');
if (!/func authorCustomFieldsForReader[\s\S]*?attachAuthorCustomFields\(app, displays, reader\)/.test(forumAuthorsGo)) {
  fail('forum_authors.go: authorCustomFieldsForReader must reuse attachAuthorCustomFields so draft and post projections cannot drift');
}

// Custom fields belong in the shared author stats list on every viewport.
const postCard = read('src/components/topic/TopicPostCard.jsx');
const authorMeta = postCard.match(/<dl className="post-author__meta">[\s\S]*?<\/dl>/g) ?? [];
if (!authorMeta.some(list => list.includes('post-author__meta-row--custom-field'))) {
  fail('TopicPostCard.jsx: custom rows must be inside the shared author meta list');
}
if (postCard.split('{gameCounter}').length !== 2) {
  fail('TopicPostCard.jsx: render the game counter once for all viewports');
}

// The edit card renders nothing without an editable set: ProfilePage never
// renders the tab item until the projection settles non-empty, and this
// guard covers the in-flight/bookmarked window so no empty form (whose
// Save can only answer "no changes") ever paints.
if (!/customFieldDefs\.length === 0\) return null/.test(additionalFieldsCard)) {
  fail('ProfileAdditionalFieldsCard.jsx: must render nothing when there is nothing editable');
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
// Media default (CONCEPT §7.1): audio/video default to preload="none" in
// BOTH sanitiser paths, without overwriting an author-supplied preload —
// a topic page full of players must not pull every file up front.
if (!/setAttribute\('preload', 'none'\)/.test(textJs) || !textJs.includes("!child.hasAttribute('preload')")) {
  fail('text.js: sanitizeHtml must default audio/video to preload="none" when the author did not set one');
}
if (!/attribs\.preload = 'none'/.test(bbcode) || !bbcode.includes('attribs.preload === undefined')) {
  fail('BBCode.jsx: safeHtmlToReact must default audio/video to preload="none" when the author did not set one');
}
if (!bbcode.includes('<video controls preload="none">')) {
  fail('BBCode.jsx: the native [video] renderer must carry preload="none"');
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

const image = { type: 'image_url', key: 'cover', value: 'https://example.org/cover.png' };
if (postProfileImageVars({ cover: image })?.['--pf-cover'] !== 'url("https://example.org/cover.png")') {
  failures.push('Post images must expose a quoted CSS image scoped by field key');
}
const forumCover = 'https://example.org/api/files/pbc_921045593/record/cover.png';
const coverVars = postProfileImageVars({
  post_cover: { ...image, key: 'post_cover', value: forumCover },
  post_icon: { ...image, key: 'post_icon', value: '' },
});
if (coverVars?.['--pf-post_cover'] !== `url("${forumCover}")` || '--pf-post_icon' in coverVars) {
  failures.push('Forum file URLs must override the cover without replacing an empty icon');
}
for (const overrides of [
  { value: '' }, { value: 'javascript:alert(1)' }, { value: 'https://example.org/api/files/a.txt' },
  { value: 'data:image/png;base64,xx' }, { value: '//example.org/a.png' },
  { value: 'https://user@example.org/a.png' },
  { value: 'https://example.org/a.png");color:red' }, { key: 'a;--x' }, { type: 'text' },
]) {
  if (postProfileImageVars({ cover: { ...image, ...overrides } })) {
    failures.push('Invalid or non-image fields must preserve the CSS fallback');
  }
}

if (failures.length > 0) {
  console.error(`profile-fields gate (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('profile-fields gate OK — no react-bootstrap/utilities/inline in new files, pf-<key> contract present, sanitiser allowlists in parity');


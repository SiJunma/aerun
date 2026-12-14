// The identity placeholder (plan I5/D2) has ONE source and ONE render path.
//
// An account without an avatar and an anonymous guest are identities with no
// picture of their own: a live member who never uploaded one, or an author
// payload with no name at all, draws the no-avatar placeholder, while a guest
// draws the guest one. Deletion is soft, so a removed account keeps its
// nickname and avatar and never reaches this path. Every surface that draws
// such an identity — posts, last-post thumbnails, the DM inbox and chat —
// must resolve its avatar through the single identity.js helper, so an
// admin-uploaded custom image and the shapes default can never drift between
// surfaces (bug M2).
//
// These are source-shape gates because the failure is structural: a render site
// that inlines its own ui-avatars URL, or forgets to pass the custom
// placeholder, renders correctly in review and behaves as if the setting did not
// exist — the admin uploads an image and the forum keeps showing shapes
// instead of it.
//
// Since the Designs Tab surfaces rework, the placeholder a render site passes
// is the RESOLVED one (resolvedDesign.placeholderNoAvatar / .placeholderGuest
// from resolveActiveDesign: the active card's own image when its overwrite
// toggle is on, otherwise the surface-1 settings value) — never
// settings.noAvatarAvatar / settings.guestAvatar directly, which would bypass
// the card override.
//
// Run: node scripts/check-identity-placeholder.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const identity = read('../src/utils/identity.js');
const avatarUploader = read('../src/components/common/AvatarUploader.jsx');
const forumAuthorAvatar = read('../src/components/common/ForumAuthorAvatar.jsx');
const directMessages = [
  read('../src/components/dm/DirectMessages.jsx'),
  // M4 extraction: inbox row + chat header/bubble avatars moved out.
  read('../src/components/dm/DmConversationRow.jsx'),
  read('../src/components/dm/DmChatWindow.jsx'),
  read('../src/components/dm/DmMessageBubble.jsx'),
].join('\n');
const adminApi = read('../src/api/admin.js');
const designsTab = read('../src/components/admin/DesignsTab.jsx');
const cardEditor = read('../src/components/designs/DesignCardEditor.jsx');
const dictionary = read('../src/i18n/dictionary.js');

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

// ── The helper exposes the ONE resolver the render sites share ──────────────
check(
  /export function identityAvatar\(/.test(identity),
  'identity.js must export identityAvatar — the single avatar resolver every render site shares'
);
check(
  /customPlaceholder/.test(identity) && /resolveAvatarUrl\(customPlaceholder\)/.test(identity),
  'identityAvatar must honour customPlaceholder (the settings.noAvatarAvatar / guestAvatar reference) ' +
    'before falling back to the default — otherwise an admin upload is invisible'
);

// ── Posts / last-post thumbnails resolve through the helper ─────────────────
// The removed-author case is the empty-name branch; it must route through
// identityAvatar so the custom placeholder reaches posts and thumbnails too.
check(
  /identityAvatar\(\{/.test(forumAuthorAvatar),
  'ForumAuthorAvatar must resolve the placeholder through identityAvatar, not an inline ui-avatars URL'
);
check(
  /customPlaceholder:\s*resolvedDesign\?\.placeholderNoAvatar/.test(forumAuthorAvatar),
  'ForumAuthorAvatar must pass customPlaceholder: resolvedDesign.placeholderNoAvatar — the resolved ' +
    'placeholder (active card override, else surface-1 settings) is the no-avatar-identity case'
);

// ── The DM surfaces resolve through the helper too ──────────────────────────
check(
  /identityAvatar\(\{/.test(directMessages),
  'DirectMessages must resolve placeholder avatars through identityAvatar (inbox row, header, bubble)'
);
check(
  /customPlaceholder:/.test(directMessages) && /placeholderNoAvatar/.test(directMessages),
  'DirectMessages must pass customPlaceholder: resolvedDesign.placeholderNoAvatar so an avatar-less peer draws ' +
    'the resolved admin image, not the gray "U"'
);

// ── No inline ui-avatars left in the surfaces the helper owns ────────────────
// identity.js builds the default; a render site that hardcodes its own
// ui-avatars URL would bypass both the custom placeholder and the one default.
const inlineUiAvatars = (src) => /ui-avatars\.com/.test(src);
check(
  !inlineUiAvatars(forumAuthorAvatar),
  'ForumAuthorAvatar must not inline a ui-avatars URL — it goes through identity.js'
);
// The avatar editor's own preview is a render site too: an account without
// a photo must show the custom placeholder there, not the seeded shapes.
// (This is how it shipped broken once: AvatarUploader called
// placeholderAvatarUrl directly and every other surface was correct.)
const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');
check(
  /identityAvatar\(\{\s*name, avatar: '', customPlaceholder/.test(avatarUploader) &&
    !/placeholderAvatarUrl\(/.test(stripComments(avatarUploader)),
  'AvatarUploader must resolve its preview through identityAvatar (customPlaceholder honoured) — ' +
    'a direct placeholderAvatarUrl call bypasses the admin-uploaded placeholder'
);
check(
  !inlineUiAvatars(avatarUploader),
  'AvatarUploader must not inline a ui-avatars URL — it goes through identity.js'
);
check(
  !inlineUiAvatars(directMessages),
  'DirectMessages must not inline a ui-avatars URL — it goes through identity.js'
);

// ── The admin upload plumbing is present ─────────────────────────────────────
// The form lives in Default Settings (DesignsTab surface 1), not in the
// Settings tab: the placeholders are display settings, and Settings no
// longer duplicates them.
check(
  /export const uploadIdentityPlaceholder = async/.test(adminApi),
  'admin.js must export uploadIdentityPlaceholder — the multipart PUT the settings form calls'
);
check(
  /uploadIdentityPlaceholder/.test(designsTab) && /AvatarUploader/.test(designsTab),
  'DesignsTab must wire the placeholder upload form (AvatarUploader + uploadIdentityPlaceholder)'
);
// H1: the per-card placeholder uploads live in the shared editor.
check(
  /uploadDesignPlaceholder/.test(cardEditor) && /AvatarUploader/.test(cardEditor),
  'DesignCardEditor must wire the per-card placeholder uploads (AvatarUploader + uploadDesignPlaceholder)'
);

// ── The settings form is translated in BOTH languages ────────────────────────
for (const [lang, key] of [['EN', 'identity_placeholders'], ['RU', 'identity_placeholders']]) {
  check(
    dictionary.includes(`${key}:`),
    `dictionary.js (${lang}) must define admin.settings.${key}`
  );
}
check(
  /placeholder_no_avatar:/.test(dictionary) && /placeholder_guest:/.test(dictionary),
  'dictionary.js must label both placeholder images (no-avatar + guest)'
);

if (failures.length > 0) {
  console.error(`identity-placeholder regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('OK  identity placeholder: one resolver (identityAvatar) shared by posts, thumbnails and DM');
console.log('OK  identity placeholder: the custom no-avatar/guest image reaches every render site');
console.log('OK  identity placeholder: no inline ui-avatars URL bypasses the helper');
console.log('OK  identity placeholder: the admin upload form and both translations are present');

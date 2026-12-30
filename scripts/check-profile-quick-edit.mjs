// Regression gate: quick-edit pencils on the own profile's Preview tab.
//
// The ask: on your own profile, the Preview tab header pieces (avatar, hero
// banner, nickname, status line) each carry an edit button opening a modal
// for just that piece with a quick save — people look for the edit where the
// thing is shown instead of hunting through the Account tab.
//
// The chain pinned here:
//   - the pencils render only where the caller passes permissions + handler
//     (the dashboard Preview tab of the OWN profile); the public preview and
//     the staff view of somebody else stay read-only;
//   - each pencil is permission-gated with the same flags the Account tab
//     uses, and the status line additionally needs the reply permission;
//   - an empty status still shows its row (placeholder + pencil) while it is
//     editable, or there would be nothing to click to add one;
//   - the modal owns its input/staging locally and saves through
//     saveProfilePiece, which writes exactly one piece — never the Account
//     tab's other unsaved edits, and cancelling touches neither the account
//     form nor a picture staged there;
//   - the form seed merge preserves dirty fields across a profile
//     write-back, and the avatar/hero write-backs adopt only their own key
//     into the seed, so a quick save cannot discard or silently "clean"
//     unsaved Account-tab edits;
//   - the form modal does not close on an outside click.
//
// Run: node scripts/check-profile-quick-edit.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const userCard = read('../src/components/profile/preview/ProfileUserCard.jsx');
const previewLayout = read('../src/components/profile/preview/ProfilePreviewLayout.jsx');
const previewTab = read('../src/components/profile/dashboard/tabs/ProfilePreviewTabContent.jsx');
const dashboardLayout = read('../src/components/profile/dashboard/ProfileDashboardLayout.jsx');
const profilePage = read('../src/pages/ProfilePage.jsx');
const modal = read('../src/components/profile/modals/ProfileQuickEditModal.jsx');
const formHook = read('../src/components/profile/hooks/useProfileForm.js').replace(/\r\n/g, '\n');
const dictionary = read('../src/i18n/dictionary.js');

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

// ── 1. Four pencils, one per header piece ───────────────────────────────────
for (const piece of ['hero', 'avatar', 'nickname', 'status_line']) {
  check(
    userCard.includes(`quickEditButton('${piece}'`),
    `ProfileUserCard must render a quick-edit pencil for ${piece}`
  );
}
check(
  /if \(!onQuickEdit \|\| !quickEditPermissions\?\.\[piece\] \|\| isDeletedProfile\) return null;/.test(userCard),
  'a pencil must render only with a handler, its own permission, and a live account'
);
check(
  userCard.includes("t('profile.status_empty')"),
  'an empty but editable status must show its placeholder row, or there is nothing to click'
);

// ── 2. Own Preview tab only ─────────────────────────────────────────────────
check(
  /const quickEditPermissions = isOwn && formState/.test(previewTab),
  'quick-edit permissions must exist only on the own profile'
);
check(
  /status_line: canEditStatus && hasPermission\(PERMISSIONS\.POST_REPLY\)/.test(previewTab),
  'the status pencil must follow the Account tab rule (status permission + reply permission)'
);
check(
  /avatar: canEditAvatar,\s*\n\s*hero: canEditAvatar,/.test(previewTab),
  'avatar and hero pencils must share the avatar permission, as in the Account tab'
);
check(
  dashboardLayout.includes('formState={formState}') && previewLayout.includes('onQuickEdit={onQuickEdit}'),
  'the dashboard must hand the form state to the Preview tab and the layout must pass the handler to the header card'
);
check(
  !profilePage.includes('onQuickEdit'),
  'the public preview must stay read-only — pencils belong to the Preview tab only'
);

// ── 3. The modal: local state, one-piece save, static backdrop ─────────────
check(
  modal.includes('backdrop="static"'),
  'the quick-edit form modal must not close on an outside click'
);
check(
  modal.includes('saveProfilePiece(piece, payload)'),
  'the modal must save through saveProfilePiece, not the whole account tab'
);
check(
  !modal.includes('saveAccountTab') && !modal.includes('updateField'),
  'the modal must not write into the account form — cancelling has to leave it untouched'
);
check(
  previewTab.includes('key={quickEditPiece'),
  'the modal must remount per piece so its local input starts from the current value'
);

// ── 4. saveProfilePiece writes exactly one piece ────────────────────────────
const pieceSave = formHook.match(
  /const saveProfilePiece = async \(piece, payload\) => \{[\s\S]*?\n  \};\n/
);
check(Boolean(pieceSave), 'useProfileForm must expose saveProfilePiece');
if (pieceSave) {
  check(
    pieceSave[0].includes('updateProfile({ [piece]: value }, uid)'),
    'a text quick save must PATCH only the edited field'
  );
  check(
    !pieceSave[0].includes('saveAccountTab') && !pieceSave[0].includes('diffTabFields'),
    'a quick save must never carry the Account tab diff along'
  );
  check(
    pieceSave[0].includes('checkNicknameExists(value, uid)'),
    'a nickname quick save must keep the taken-name check'
  );
  check(
    pieceSave[0].includes('uploadMyAvatar(payload.file.blob, payload.file.filename)')
      && pieceSave[0].includes('uploadMyHero(payload.file.blob, payload.file.filename)'),
    'avatar/hero quick saves must upload the modal-staged file through the own endpoints'
  );
}

// ── 5. Unsaved Account-tab edits survive a quick save ───────────────────────
check(
  /if \(JSON\.stringify\(current\[field\]\) !== JSON\.stringify\(seed\[field\]\)\) \{\s*\n\s*merged\[field\] = current\[field\];/.test(formHook),
  'the seed re-sync must preserve dirty fields instead of reseeding the whole form'
);
check(
  formHook.includes('seedSnapshotRef.current = { ...(seedSnapshotRef.current || {}), avatar_url: next };')
    && formHook.includes('seedSnapshotRef.current = { ...(seedSnapshotRef.current || {}), hero_url: next };'),
  'avatar/hero write-backs must adopt only their own key into the seed, not mark every unsaved edit clean'
);

// ── 6. The empty-status label exists in both languages ──────────────────────
check(
  (dictionary.match(/status_empty:/g) || []).length === 2,
  'profile.status_empty must exist in both dictionaries'
);

assert.deepEqual(failures, [], failures.join('\n'));
console.log('profile quick-edit OK - pencils on avatar/hero/nickname/status, one-piece modal save, unsaved edits preserved');

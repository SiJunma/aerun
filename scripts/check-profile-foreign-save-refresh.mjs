// Regression gate: editing SOMEBODY ELSE's profile must refresh the preview.
//
// Reported symptom: save a foreign profile's bio/nickname, switch to the
// Preview tab — the preview still shows the pre-save values until the page is
// left and re-entered. The server wrote the fields correctly; the browser
// simply never re-read the row.
//
// The chain that used to break, end to end:
//   1. AuthProvider.updateProfile, for a foreign uid, returned `null` on the
//      assumption that "subscribeToUser refreshes viewedProfile". It does
//      not: that realtime subscription was removed (forum collections are
//      locked), so subscribeToUser is a ONE-SHOT read — nothing refetches the
//      row while the page stays mounted.
//   2. The profile cache (30s TTL) kept the pre-write snapshot and nobody
//      invalidated it, so even a re-subscribe replayed the old row.
//   3. useProfileForm only merged the typed updates into viewedProfile, and
//      finishAccountSave re-seeded the form only from a whole savedProfile —
//      which a foreign save never produced — so the seed snapshot stayed
//      stale, the dirty flag stayed set, and the next effect pass (driven by
//      the new viewedProfile identity) could discard the form state.
//
// The fix, pinned here:
//   - the foreign branch invalidates the profile cache and RETURNS the
//     confirmed patch (body fields + the nickname the nickname command
//     stored), the same contract the own branch has always had;
//   - the form merges that patch (nickname wins over the typed value,
//     displayName travels with it), re-seeds from the patched profile, and
//     forces a server re-read after a foreign save.
//
// Run: node scripts/check-profile-foreign-save-refresh.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const authProvider = read('../src/contexts/AuthProvider.jsx');
const authResources = read('../src/api/auth-resources.js');
const formHook = read('../src/components/profile/hooks/useProfileForm.js');
const dataHook = read('../src/components/profile/hooks/useProfileData.js');

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

// Comments name the old shapes while explaining why they are gone; strip them
// before asserting ABSENCE, or a gate fails on its own documentation.
const stripComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

// ── 1. The foreign branch of updateProfile must not hand back null ──────────
const updateBody = authProvider.match(
  /const updateProfile = useCallback\(async \(newData, targetUid = null\) => \{[\s\S]*?return confirmedProfilePatch\(\{ body, nickname, savedSettings: null \}\);\s*\}, \[user, profile, updateSettings\]\);/
);
check(
  Boolean(updateBody),
  'updateProfile must return the confirmed patch for a foreign save — returning null left ' +
    'the caller with no confirmed values to merge into viewedProfile or re-seed the form from'
);
check(
  !/return null;\s*\}, \[user, profile, updateSettings\]\);/.test(stripComments(authProvider)),
  'the foreign branch must not return null any more — that return was the bug: it assumed ' +
    'subscribeToUser would refresh the row after the save, and it never does'
);
check(
  /invalidateUserProfileCache\(finalUid\);[\s\S]{0,400}return confirmedProfilePatch\(\{ body, nickname, savedSettings: null \}\);/.test(authProvider),
  'the foreign save must invalidate the target profile cache BEFORE returning — otherwise ' +
    'the forced re-read replays the pre-write snapshot from the 30s TTL cache'
);
// The own branch must stay exactly as it was: a foreign edit must not bleed
// into the editor's own profile or auth-store snapshot.
check(
  /if \(isOwn\) \{[\s\S]*?setProfile\(merged\);\s*return merged;\s*\}/.test(authProvider),
  'the own-profile branch must keep merging into profile and returning the merged object'
);
{
  const ownStart = authProvider.indexOf('    if (isOwn) {');
  const ownEnd = authProvider.indexOf('    // Somebody else', ownStart);
  const ownBranch = ownStart >= 0 && ownEnd > ownStart ? authProvider.slice(ownStart, ownEnd) : '';
  check(
    Boolean(ownBranch) && !/invalidateUserProfileCache/.test(ownBranch),
    'the cache invalidation belongs to the foreign branch only — the own branch already ' +
      'invalidates through applyOwnAvatarUrl/applyOwnHeroUrl write-backs'
  );
}

// ── 2. The profile read really is one-shot, and its cache is really 30s ─────
check(
  /const PROFILE_CACHE_MS = 30_000;/.test(authResources) &&
    /export const invalidateUserProfileCache = \(uid\) => \{[\s\S]*?_profileCache\.delete\(uid\);/.test(authResources),
  'fetchUserProfile must keep its 30s TTL cache with an exported invalidateUserProfileCache ' +
    '— the foreign save relies on both existing'
);
check(
  /export const subscribeToUser = \(uid, callback, errorCallback\) => \{[\s\S]*?fetchUserProfile\(uid\)\.then/.test(authResources),
  'subscribeToUser must stay a one-shot read — a second delivery channel would need its own ' +
    'DTO narrowing, and this fix is built on the one-shot contract, not around it'
);
check(
  /const unsubProfile = subscribeToUser\(/.test(dataHook) &&
    !/subscribeToUser[\s\S]{0,200}interval|setInterval[\s\S]{0,200}subscribeToUser/.test(stripComments(dataHook)),
  'useProfileData must keep using the one-shot subscribeToUser with no polling re-read — ' +
    'freshness after a save comes from the forced re-read in the form hook'
);

// ── 3. The form hook must merge the confirmed patch and force a re-read ─────
check(
  /import \{ fetchUserProfile, invalidateUserProfileCache \} from '\.\.\/\.\.\/\.\.\/api\/auth-resources';/.test(formHook),
  'useProfileForm must import fetchUserProfile and invalidateUserProfileCache — the foreign ' +
    'save forces a server re-read instead of trusting the optimistic merge alone'
);
check(
  /let confirmedPatch = \{\};/.test(formHook) &&
    /confirmedPatch = \{[\s\S]*?\.\.\.\(savedProfile && savedProfile\.nickname/.test(formHook),
  'the confirmed patch must be built after updateProfile resolves, preferring the nickname ' +
    'the server confirmed over the one that was typed'
);
check(
  /setViewedProfile\(\(prev\) => \(prev \? \{ \.\.\.prev, \.\.\.confirmedPatch \} : prev\)\);/.test(formHook),
  'the confirmed patch must be merged into viewedProfile so the embedded preview updates ' +
    'immediately on save'
);
check(
  /if \(!isOwn && profilePatchDone\) \{[\s\S]*?seedSnapshotRef\.current = buildAccountForm\(patchedProfile\);[\s\S]*?setAccountFormData\(buildAccountForm\(patchedProfile\)\);/.test(formHook),
  'a foreign save must re-seed the form and its snapshot from the patched profile — ' +
    'otherwise the dirty flag stays set and the next effect pass discards the form state'
);
check(
  /invalidateUserProfileCache\(uid\);[\s\S]{0,200}const fresh = await fetchUserProfile\(uid\);[\s\S]*?setViewedProfile\(fresh\);/.test(formHook),
  'a foreign save must invalidate the cache and force a server re-read into viewedProfile — ' +
    'the optimistic merge alone is only what this tab believes it wrote'
);
check(
  /if \(savedProfile && savedProfile\.uid\) \{/.test(formHook),
  'finishAccountSave must only seed from a WHOLE profile (one carrying a uid) — seeding ' +
    'from a foreign patch would blank every field the patch does not carry'
);

// ── Behaviour: the merge the save performs, executed ────────────────────────
// The patch the foreign branch returns is confirmedProfilePatch's output; the
// form then spreads it over the previous viewedProfile. Run both halves on the
// shapes a staff save actually sends.
const patchSource = authProvider.match(/export const confirmedProfilePatch = \(\{ body, nickname, savedSettings \}\) => \{[\s\S]*?\n\};/);
assert.ok(patchSource, 'confirmedProfilePatch must be extractable for the behavioural check');
const confirmedProfilePatch = new Function(
  `${patchSource[0].replace('export const confirmedProfilePatch', 'const confirmedProfilePatch')}; return confirmedProfilePatch;`
)();

{
  const before = {
    uid: 'player-1',
    nickname: 'OldName',
    displayName: 'OldName',
    status_line: 'старый статус',
    bio: 'старое био',
    location: 'Казань',
    settings: { signature: 'подпись' },
  };
  const updates = { nickname: 'NewName', bio: 'новое био', status_line: 'новый статус' };
  // What the form hook builds for the merge (nickname from the confirmed
  // patch wins; displayName travels with it).
  const savedProfile = confirmedProfilePatch({ body: updates, nickname: updates.nickname, savedSettings: null });
  const confirmedPatch = {
    ...updates,
    ...(savedProfile && savedProfile.nickname
      ? { nickname: savedProfile.nickname, displayName: savedProfile.nickname }
      : {}),
    ...(savedProfile && !savedProfile.uid ? savedProfile : {}),
  };
  const after = { ...before, ...confirmedPatch };

  assert.equal(after.bio, 'новое био', 'the saved bio must reach the preview immediately');
  assert.equal(after.status_line, 'новый статус', 'the saved status line must reach the preview immediately');
  assert.equal(after.nickname, 'NewName', 'the confirmed nickname must replace the old one in the header');
  assert.equal(after.displayName, 'NewName', 'displayName must travel with the nickname — readers disagree about which name they read');
  assert.equal(after.location, 'Казань', 'fields the save did not touch must survive the merge');
  assert.deepEqual(after.settings, { signature: 'подпись' }, 'the foreign merge must not touch settings');
  assert.equal(after.uid, 'player-1', 'the merged profile must keep the target uid');
}

{
  // A nickname the server normalized: the typed value loses.
  const savedProfile = confirmedProfilePatch({ body: {}, nickname: 'Normalized', savedSettings: null });
  const typed = { nickname: 'typed-lowercase' };
  const merged = {
    ...typed,
    ...(savedProfile && savedProfile.nickname
      ? { nickname: savedProfile.nickname, displayName: savedProfile.nickname }
      : {}),
  };
  assert.equal(merged.nickname, 'Normalized', 'the server-confirmed nickname must win over the typed one');
}

if (failures.length > 0) {
  console.error(`foreign profile save refresh regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('OK  foreign profile save: updateProfile returns the confirmed patch and invalidates the cache');
console.log('OK  foreign profile save: the form merges the patch, re-seeds, and forces a server re-read');
console.log('OK  foreign profile save: the merged preview carries the new bio/status/nickname, untouched fields survive');

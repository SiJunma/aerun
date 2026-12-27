// Mass mailing contract gate (CONCEPT_MASS_MAILING.md phase 1).
//
// The invariants that must not drift silently:
//  - manage_mass_mailing exists on both sides and is ceiling-bound to
//    the admin rank: absent from every below-admin ceiling list in
//    the frontend registry, enforced on role writes and stripped at
//    permission resolution in the backend;
//  - the unsubscribe token is an HMAC over the user id, verified in
//    constant time, and the one-click headers ride every letter;
//  - audience hard exclusions cover opted-out / banned / pending /
//    deleted / unverified / undeliverable, and the preview payload
//    never carries email addresses;
//  - campaign letters dedupe per recipient and the worker checks
//    opt-out again at send time;
//  - the announcements profile toggle is wired end to end.
//
// Run: node scripts/check-mass-mailing.mjs
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };
const has = (rel, needle, message) => check(read(rel).includes(needle), message || `${rel} must contain ${needle}`);

// Permission registry, both sides.
has('backend/internal/auth/permission.go', 'PermManageMassMailing Permission = "manage_mass_mailing"');
has('src/constants/permissions.js', "MANAGE_MASS_MAILING: 'manage_mass_mailing'");
has('backend/internal/auth/role.go', 'PermissionAllowedAtRank');
has('backend/internal/platform/pocketbase/catalog_roles.go', 'validateMassMailingCeiling');
has('backend/internal/platform/pocketbase/access.go', 'PermissionAllowedAtRank',
  'access.go must strip manage_mass_mailing below admin rank at resolution');

// Below-admin ceilings must not list the key. The admin ceiling is
// Object.values(PERMISSIONS), so only explicit lists are scanned.
const permissions = read('src/constants/permissions.js');
const ceilingBlock = permissions.slice(permissions.indexOf('export const MAX_ROLE_PERMISSIONS'));
for (const role of ['moderator', 'player', 'spectator', 'guest', 'pending']) {
  const start = ceilingBlock.indexOf(`${role}:`);
  if (start === -1) continue;
  const list = ceilingBlock.slice(start, ceilingBlock.indexOf(']', start));
  check(!list.includes('MANAGE_MASS_MAILING'),
    `MAX_ROLE_PERMISSIONS.${role} must not contain MANAGE_MASS_MAILING`);
}

// Unsubscribe token + headers.
const mailing = read('backend/internal/platform/pocketbase/mass_mailing.go');
for (const needle of [
  'hmac.New(sha256.New',
  'hmac.Equal',
  '"List-Unsubscribe"',
  '"List-Unsubscribe-Post": "List-Unsubscribe=One-Click"',
  'mail:campaign',
  'campaign:%s:%s',
]) {
  check(mailing.includes(needle), `mass_mailing.go must contain ${needle}`);
}

// Hard exclusions, every reason.
for (const reason of ['"deleted"', '"banned"', '"pending"', '"no_email"', '"unverified"', '"undeliverable"', '"opted_out"']) {
  check(mailing.includes(reason), `mass_mailing.go hard exclusions must include ${reason}`);
}
// Preview payload: people rows are built field by field; an email key
// in that map would leak addresses to the admin client.
check(!/"email":\s*user\./.test(mailing), 'audience preview must not include email addresses');

// Send-time re-check and throttle in the worker.
const outbox = read('backend/internal/platform/pocketbase/outbox.go');
check(outbox.includes('campaignSkipReason'), 'worker must re-check opt-out/ban at send time');
check(outbox.includes('mailingAllowance'), 'worker must bound campaign letters by the caps');
check(outbox.includes('event_type != {:campaign}'), 'transactional events must be selected before campaign letters');

// Announcements toggle end to end.
has('src/components/profile/hooks/useProfileForm.js', "email_notif_announcements: 'announcements'");
has('src/components/profile/dashboard/tabs/ProfileNotificationsCard.jsx', 'email_notif_announcements');
has('src/i18n/dictionary.js', 'email_notif_announcements: "Forum announcements"');
has('src/i18n/dictionary.js', 'email_notif_announcements: "Анонсы форума"');

for (const file of ['MassMailingTab', 'EmailTemplatesSettings']) {
  const frames = read('src/components/admin/' + file + '.jsx').match(/<iframe\b[^>]*\bsrcDoc=[^>]*>/g) || [];
  check(frames.length === 1 && frames.every((frame) => /\bsandbox="allow-same-origin"/.test(frame)),
    file + ' must sandbox preview documents without scripts');
}

// Admin tab wiring.
has('src/config/adminNavigation.js', "sub: 'mailing'");
has('src/config/adminNavigation.js', 'PERMISSIONS.MANAGE_MASS_MAILING');
has('src/pages/AdminPage.jsx', 'MassMailingTab');

if (failures.length) {
  console.error(`mass mailing contract (${failures.length}):\n`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('OK  mass mailing: permission ceiling, unsubscribe token, hard exclusions, worker order, announcements toggle');

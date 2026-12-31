// Economy phase-6 contract (CONCEPT_ECONOMY.md §9): award definitions
// and categories, repeatable counters vs one-time grants, secret awards
// filtered server-side, manual grant/revoke with mandatory reason
// (profile + post menu), automatic grants through the rule engine and
// the shop. Behavioural half:
// backend/internal/platform/pocketbase/economy_awards_test.go.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

const awards = read('backend/internal/platform/pocketbase/economy_awards.go');
const shop = read('backend/internal/platform/pocketbase/economy_shop.go');
const rules = read('backend/internal/platform/pocketbase/economy_rules.go');
const eco = read('backend/internal/platform/pocketbase/economy.go');
const awardModal = read('src/components/modals/EconomyAwardModal.jsx');
const rewardsSection = read('src/components/admin/gamification/RewardsSection.jsx');
const awardDetailsModal = read('src/components/profile/preview/AwardDetailsModal.jsx');
const adminPage = read('src/pages/AdminPage.jsx');

// Grant engine replaces the phase-3 stub.
must(awards.includes('func grantAward'), 'grantAward implementation is missing');
must(awards.includes('func revokeAward'), 'revokeAward implementation is missing');
must(!awards.includes('not available yet'), 'award stub must be gone');
must(shop.includes('revokeAwardFromUser'), 'shop refund must revoke award deliveries');
must(rules.includes('grantAwardToUser'), 'rule engine must grant award rewards');

// Semantics: one-time manual re-grant conflicts (automatic sources
// stay a no-op), repeatable level counter, secret filter. The grant
// modal disables a one-time award the recipient already holds.
must(awards.includes('conflictError("award already granted")'), 'manual re-grant of a one-time award must conflict server-side');
must(awardModal.includes('fetchUserAwards') && awardModal.includes('disabled: alreadyGranted'),
  'the grant modal must disable one-time awards the recipient already holds');
must(awards.includes('"repeatable"'), 'repeatable flag handling is missing');
must(awards.includes('latest.Set("level"'), 'repeatable grants must bump the level counter');
must(awards.includes('GetBool("secret")'), 'secret visibility filter is missing');
must(awards.includes('revoked'), 'revocation must mark, never delete');

// Holders lists read as separate card instances, not one blended
// column (owner, 2026-12-31): ui-card rows in a ui-stack--cards list,
// in both the admin holders modal and the profile award modal.
must(rewardsSection.includes('ui-card economy-admin__holder') &&
  rewardsSection.includes('ui-stack--cards economy-admin__holders'),
  'admin holders must render as ui-card instances in a card stack');
must(awardDetailsModal.includes('ui-card profile-award-details__holder') &&
  awardDetailsModal.includes('ui-stack--cards profile-award-details__holders'),
  'profile holders must render as ui-card instances in a card stack');

// Grant picker: single field by default, switchable to the whole
// member list with checkboxes and the shared sort/filter bar — the
// same bar the admin users tab renders (owner, 2026-12-31).
must(rewardsSection.includes("grantMode === 'list'") &&
  rewardsSection.includes('AdminUsersFilterBar') &&
  rewardsSection.includes('fetchAdminUsers'),
  'the grant form must offer the checkbox member list with shared filters');
must(adminPage.includes('AdminUsersFilterBar') &&
  adminPage.includes('adminUsersFilterParams(usersFilters)'),
  'the admin users tab must render the shared sort/filter bar');
const filterBar = read('src/components/admin/AdminUsersFilterBar.jsx');
must(filterBar.includes('useState(false)') && filterBar.includes('aria-expanded={expanded}'),
  'the sort/filter bar must start collapsed behind its toggle (owner, 2026-12-31)');
must(rewardsSection.includes('perPage: 10') &&
  rewardsSection.includes('economy-admin__holder-check-spacer') &&
  !rewardsSection.includes('disabled={alreadyGranted}'),
  'grant picker: ten a page with real pagination, no checkbox for existing holders');

// Manual paths require a reason and notify.
must(awards.includes('func postAwardGrantHandler'), 'post-menu award handler is missing');
must(awards.includes('func adminGrantAwardHandler'), 'admin grant handler is missing');
must(awards.includes('func adminRevokeAwardHandler'), 'admin revoke handler is missing');
must(awards.includes('economy_award'), 'award notification type is missing');

// Routes + gates.
for (const route of [
  '"/economy/awards"',
  '"/users/{id}/economy/awards"',
  '"/posts/{id}/economy/grant-award"',
  '"/admin/economy/awards"',
  '"/admin/economy/awards/grant"',
  '"/admin/economy/awards/revoke"',
  '"/admin/economy/award-categories"',
]) {
  must(eco.includes(route), `economy.go is missing the award route ${route}`);
}
must(eco.includes('PermManageEconomy'), 'award config routes must be gated on manage_economy');
must(eco.includes('PermEconomyGrant'), 'award grant routes must be gated on economy_grant');

// Deliberately NOT built in v1 (§13 п.8): levels/progress/pinned.
must(!awards.includes('"pinned"'), 'pinned awards are future work, not phase 6');

if (failures.length > 0) {
  console.error(`economy awards contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  economy awards contract: defs, repeatables, secrets, manual+auto grants, revoke');

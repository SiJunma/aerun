// Economy core contract: the ledger is the only balance writer, the
// economy toggle freezes economy mutations (rewards have their own
// toggle), manual grants demand a reason and explicit force, and the
// balance surfaces never render a hidden wallet as zero.
//
// Static checks over the adapter + frontend seams; the behavioural half
// (double-mint replay, force, visibility leaks) runs in
// backend/internal/platform/pocketbase/economy_test.go.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

const go = read('backend/internal/platform/pocketbase/economy.go');
const settingsGo = read('backend/internal/platform/pocketbase/forum_settings.go');
const globalGo = read('backend/internal/platform/pocketbase/global_settings.go');
const authorsGo = read('backend/internal/platform/pocketbase/forum_authors.go');
const draftsGo = read('backend/internal/platform/pocketbase/drafts.go');
const runGo = read('backend/internal/platform/pocketbase/run.go');
const permGo = read('backend/internal/auth/permission.go');

// One permission pair covers the whole gamification group; the old
// view-only journal key is gone from the registry and the JS mirror,
// and the journal opens to either of the pair.
for (const key of ['manage_economy', 'economy_grant']) {
  must(permGo.includes(`"${key}"`), `permission.go is missing ${key}`);
  must(read('src/constants/permissions.js').includes(key), `frontend permissions.js is missing ${key}`);
}
must(!permGo.includes('"view_economy_logs"'), 'permission.go must not keep view_economy_logs');
must(!read('src/constants/permissions.js').includes('view_economy_logs'),
  'frontend permissions.js must not keep view_economy_logs');

// One writer: economy_balance is written only by applyLedgerLeg, and the
// wallet projections read it back without a second write path.
const balanceWrites = [...go.matchAll(/Set\("economy_balance"/g)].length;
must(balanceWrites === 1, `economy_balance must have exactly one writer (applyLedgerLeg), found ${balanceWrites}`);
must(go.includes('func applyLedgerLeg'), 'applyLedgerLeg is missing');
must(go.includes('balance_after'), 'ledger rows must carry balance_after (§15.8 п.2)');
must(go.includes('earned_after'), 'ledger rows must carry earned_after (§15.8 п.1)');
must(go.includes('idempotency_key'), 'ledger rows must carry a domain idempotency_key');
must(go.includes('reverses_id'), 'reversals must link to the original row');

// Master toggles: forum_settings owns enable_economy, enable_rewards
// (awards) and enable_inventory (items) as separate systems; all ride
// the public settings snapshot beside the economyCurrency descriptor,
// which no longer carries the old economy_settings sub-switches.
must(settingsGo.includes('EnableEconomy'), 'forum_settings struct is missing EnableEconomy');
must(settingsGo.includes('EnableRewards'), 'forum_settings struct is missing EnableRewards');
must(settingsGo.includes('EnableInventory'), 'forum_settings struct is missing EnableInventory');
must(globalGo.includes('"enableEconomy"'), 'settings snapshot must carry enableEconomy');
must(globalGo.includes('"enableRewards"'), 'settings snapshot must carry enableRewards');
must(globalGo.includes('"enableInventory"'), 'settings snapshot must carry enableInventory');
must(globalGo.includes('"economyCurrency"'), 'settings snapshot must carry economyCurrency');
must(!globalGo.includes('enable_awards'),
  'the retired enable_awards sub-switch must not return');

// Admin configuration reads exist with the systems off.
must(go.includes('func getEconomySettingsHandler'), 'admin settings read must exist with the feature off');

// Manual grants: reason + force contract.
must(go.includes('ValidateReason'), 'manual grants must validate the mandatory reason');
must(go.includes('force'), 'manual grants must carry the force flag');
must(go.includes('ErrNegativeBalance') || go.includes('insufficient funds'), 'debit below zero must be refused without force');

// Visibility decides on the server in every projection.
must(authorsGo.includes('economy_balance'), 'post author DTO must carry the wallet when visible');
must(authorsGo.includes('attachAuthorEconomy'), 'post author batch must resolve economy visibility');
must(draftsGo.includes('economy_balance'), 'draft payload must carry the wallet (draft–post parity)');

// Routes: permissions + idempotency on every mutation.
for (const route of [
  '"/me/economy"',
  '"/me/economy/history"',
  '"/admin/economy/settings"',
  '"/admin/economy/grant"',
  '"/posts/{id}/economy/grant"',
  '/admin/economy/ledger/{id}/reverse',
  '"/admin/economy/ledger"',
  '"/admin/economy/ledger.csv"',
  'bulk-welcome',
]) {
  must(runGo.includes(route), `run.go is missing the economy route ${route}`);
}
must(runGo.includes('PermManageEconomy'), 'economy config routes must be gated on manage_economy');
must(runGo.includes('PermEconomyGrant'), 'economy grant routes must be gated on economy_grant');
must(!runGo.includes('PermViewEconomyLogs'),
  'economy journal routes must open to manage/grant, not a view-only key');

// Frontend: hidden balances render nothing (undefined guard), the grant
// modal demands a reason and an explicit force.
const card = read('src/components/topic/TopicPostCard.jsx');
must(card.includes("post.author?.economy_balance !== undefined"), 'post card must hide the balance when the key is absent');
// Extra post actions (grant/award) ride the footer's ellipsis menu at its
// far right edge — never as extra footer links widening Delete/Edit/Quote.
must(card.includes('EllipsisVertical') && card.includes('post-more__menu'),
  'post card must carry the extra-actions ellipsis menu in the footer');
must(!card.includes('footer-link--economy'),
  'economy grant/award must not return as footer links — they belong in the ellipsis menu');
must(card.includes('data-economy-grant') && card.includes('data-economy-award'),
  'the ellipsis menu must keep both economy doors (currency grant and award)');
// The profile header is the primary manual-grant door (§4); the post menu
// is only the shortcut. Both modals must accept a user recipient.
const headerActions = read('src/components/profile/preview/ProfileHeaderActions.jsx');
must(headerActions.includes('data-profile-economy-grant') && headerActions.includes('data-profile-economy-award')
  && headerActions.includes('EllipsisVertical'),
  'profile header must carry staff grant-currency and award behind the ellipsis menu');
must(headerActions.includes('PERMISSIONS.ECONOMY_GRANT'),
  'profile grant buttons must be gated on economy_grant');
// The grant doors are independent per system: currency follows the
// economy toggle, awards follow the rewards toggle.
must(card.includes('settings?.enableRewards') && headerActions.includes('settings?.enableRewards'),
  'award grant doors must gate on enableRewards, not the economy');
const awardModal = read('src/components/modals/EconomyAwardModal.jsx');
must(awardModal.includes('adminGrantAward') && awardModal.includes('userId'),
  'award modal must support the profile (userId) door, not only the post door');
const modal = read('src/components/modals/EconomyGrantModal.jsx');
must(modal.includes('grant_reason'), 'grant modal must ask for the mandatory reason');
must(modal.includes('grant_force'), 'grant modal must carry the force confirmation');
const currencyUtil = read('src/utils/currency.js');
must(currencyUtil.includes('ru_few') && currencyUtil.includes('en_other'), 'currency formatter must pluralise RU×3 and EN×2');

if (failures.length > 0) {
  console.error(`economy core contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  economy core contract: ledger single-writer, toggle freeze, reason+force, server visibility, draft parity');

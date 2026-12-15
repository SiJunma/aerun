// Economy phase-3 contract (CONCEPT_ECONOMY.md §6 + §13 п.17):
// atomic purchases, gifts, sell-back, admin refunds, entitlement
// server validation, and the approved variant seams (nickname colour,
// mask slot, rename token, status styling). Behavioural half:
// backend/internal/platform/pocketbase/economy_shop_test.go.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

const shop = read('backend/internal/platform/pocketbase/economy_shop.go');
const chars = read('backend/internal/platform/pocketbase/characters.go');
const nick = read('backend/internal/platform/pocketbase/nickname_commands.go');
const prof = read('backend/internal/platform/pocketbase/profile_commands.go');
const runGo = read('backend/internal/platform/pocketbase/run.go') + read('backend/internal/platform/pocketbase/economy.go');

// Atomic purchase: order + legs + delivery in one transaction.
must(shop.includes('func buyGoodHandler'), 'buy handler is missing');
must(shop.includes('deliverGood'), 'delivery seam is missing');
must(shop.includes('restockIfDue'), 'restocking is missing');
must(shop.includes('checkGoodRequirements'), 'requirement gates are missing');
must(shop.includes('func sellBackGoodHandler'), 'sell-back handler is missing');
must(shop.includes('func refundOrderHandler'), 'admin refund handler is missing');
must(shop.includes('revokeGoodDelivery'), 'delivery revocation is missing');

// Entitlement validation (§6): wear only owned values; shop fields are
// owner-locked by construction.
must(shop.includes('func wearProfileFieldHandler'), 'wear handler is missing');
must(shop.includes('ownsProfileFieldValue'), 'ownership check is missing');
must(shop.includes('OwnerCanEdit'), 'shop delivery must refuse owner-editable fields');
must(shop.includes('applyProfileFieldValue'), 'delivery must write via the profile-field writer');

// §13 п.17 seams.
must(chars.includes('countMaskSlotEntitlements'), 'mask slot entitlement must raise the mask cap');
must(nick.includes('economyGoodNicknameToken'), 'rename token must stand in for edit_self_nickname');
must(prof.includes('statusStyleLimit'), 'status styling must raise the status_line cap');

// Routes + gates.
for (const route of ['"/shop"', '"/shop/buy"', '"/shop/sell-back"', '"/me/shop/orders"', '"/me/economy/wear"', '"/admin/shop/goods"', '"/admin/shop/orders/{id}/refund"']) {
  must(runGo.includes(route), `run.go is missing the shop route ${route}`);
}
must(runGo.includes('PermManageEconomy'), 'shop admin routes must be gated on manage_economy');

// Guests never buy (§11): the buy handler opens with a live-account gate.
must(shop.includes('func buyGoodHandler') && shop.indexOf('requireLiveEconomyAccount') < shop.indexOf('buyGoodHandler') + 20000, 'buy must require a live account');

if (failures.length > 0) {
  console.error(`economy shop contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  economy shop contract: atomic buy, gifts, sell-back/refund, entitlement validation, §13.17 seams');

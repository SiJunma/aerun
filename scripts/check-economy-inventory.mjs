// Economy phase-4 contract (CONCEPT_ECONOMY.md §7): item definitions
// with rarity tiers, stackable/unique instances with provenance and
// ownership history, one-way gifts (account-bound and non-giftable
// refuse), one equipped item per slot, show-in-posts opt-in, and the
// shop delivery seam. Behavioural half:
// backend/internal/platform/pocketbase/economy_inventory_test.go.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

const inv = read('backend/internal/platform/pocketbase/economy_inventory.go');
const shop = read('backend/internal/platform/pocketbase/economy_shop.go');
const seams = existsSync(join(root, 'backend/internal/platform/pocketbase/economy_seams.go'))
  ? read('backend/internal/platform/pocketbase/economy_seams.go')
  : '';
const eco = read('backend/internal/platform/pocketbase/economy.go');
const profile = read('backend/internal/platform/pocketbase/user_profile.go');
const authors = read('backend/internal/platform/pocketbase/forum_authors.go');

// Seams replaced (no "not available yet" for items; awards still stub).
must(inv.includes('func grantInventoryItem'), 'grantInventoryItem implementation is missing');
must(inv.includes('func revokeInventoryItem'), 'revokeInventoryItem implementation is missing');
must(!seams.includes('grantInventoryItem'), 'seams must not keep the inventory stub');
must(!seams.includes('grantAward') || seams.includes('economy_awards.go'), 'award seam must be replaced by the phase-6 engine');
must(shop.includes('grantItemToUser'), 'shop must deliver item goods via the seam');

// Instances: stack merge, unique serial, history on every move.
must(inv.includes('"stackable"') || inv.includes('GetBool("stackable")'), 'stackable handling is missing');
must(inv.includes('serial'), 'unique items must carry a serial');
must(inv.includes('func appendItemHistory'), 'ownership history writer is missing');
must(inv.includes('destroyed'), 'revoked items must be destroyed, never deleted');

// Gifts: flags honoured, notification written in the same transaction.
must(inv.includes('func giftItemHandler'), 'gift handler is missing');
must(inv.includes('can_gift'), 'gift must honour can_gift');
must(inv.includes('account_bound'), 'gift must honour account_bound');
must(inv.includes('economy_item_gift'), 'gift must notify the recipient');

// Equip: one holder per slot; show-in-posts is an owner opt-in.
must(inv.includes('func equipItemHandler'), 'equip handler is missing');
must(inv.includes('func setShowEquippedHandler'), 'show-in-posts opt-in handler is missing');
must(inv.includes('economyShowEquippedKey'), 'opt-in must live in users.settings');
must(authors.includes('attachAuthorEquipment'), 'post cards must attach equipped items');
must(authors.includes('EquippedItems'), 'author display must carry equipped items');
must(profile.includes('equippedItemsOf'), 'profile must always show the equipped set');

// Routes + gates.
for (const route of [
  '"/me/economy/inventory"',
  '"/users/{id}/economy/inventory"',
  '"/economy/rarity-tiers"',
  '"/me/economy/items/{id}/gift"',
  '"/me/economy/items/{id}/equip"',
  '"/me/economy/items/{id}/unequip"',
  '"/me/economy/show-equipped"',
  '"/admin/economy/items"',
  '"/admin/economy/items/grant"',
  '"/admin/economy/rarity-tiers"',
]) {
  must(eco.includes(route), `economy.go is missing the inventory route ${route}`);
}
must(eco.includes('PermManageEconomy'), 'item admin routes must be gated on manage_economy');
must(eco.includes('PermEconomyGrant'), 'item grant must be gated on economy_grant');

// Trade stays reserved (§13 п.6): the flag exists, no trade route does.
must(inv.includes('tradeable'), 'the tradeable flag must exist on definitions');
must(!eco.includes('/trade'), 'trade must not be built in phase 4');

if (failures.length > 0) {
  console.error(`economy inventory contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  economy inventory contract: defs/tiers, stacks+serials, gifts, equip+opt-in, trade reserved');

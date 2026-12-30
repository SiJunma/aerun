// The admin economy tabs shipped glued together and half in raw English:
// every card body was a bare .ui-card__body (padding only, no gap, and the
// global reset zeroes heading/paragraph margins), so title, list, form and
// table touched each other; several labels were hardcoded strings or raw
// enum values (Title (EN), profile_field_key, can_gift, trigger names), and
// a few buttons reused an unrelated key (the item edit button said
// "New good", the award revoke button said "Grants to claw back").
// CustomSelect also crashed the shop/items/rules forms: it hands over the
// raw value, the form setters expected an input event.
//
// This gate pins the contract: card bodies carry .ui-form (the shared 1rem
// vertical rhythm), no hardcoded label text or raw-enum option labels, and
// the form setters accept both an event and a raw select value.
//
// Run: node scripts/check-economy-admin-ui.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
// The economy admin UI is the gamification sections plus their
// shared helpers now; the contract applies to the whole surface.
const tab = [
  'EconomySection.jsx',
  'ShopSection.jsx',
  'RulesSection.jsx',
  'RewardsSection.jsx',
  'InventorySection.jsx',
  'shared.jsx',
].map((file) => readFileSync(join(root, 'src/components/admin/gamification', file), 'utf8')).join('\n');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

// Every card body is a form column: title/list/form/table get the gap.
const bodies = [...tab.matchAll(/className="ui-card__body([^"]*)"/g)];
must(bodies.length > 0, 'gamification sections render no ui-card__body at all');
for (const [, rest] of bodies) {
  must(rest.includes('ui-form'),
    `a ui-card__body without ui-form glues its sections together: "ui-card__body${rest}"`);
}

// No hardcoded visible text: JSX text nodes, aria labels, option labels.
for (const m of tab.matchAll(/>\s*([A-Za-z][^<>{}]*?)\s*</g)) {
  failures.push(`hardcoded JSX text "${m[1].trim()}" — route it through t()`);
}
for (const m of tab.matchAll(/ariaLabel="([^"]+)"/g)) {
  failures.push(`hardcoded ariaLabel "${m[1]}" — route it through t()`);
}
for (const m of tab.matchAll(/label: '([a-z][a-z0-9_]*)'/g)) {
  failures.push(`raw enum option label '${m[1]}' — translate it through t()`);
}
for (const m of tab.matchAll(/\[\s*'[a-zA-Z]+',\s*'([a-z][a-z0-9_]*)'\s*\]/g)) {
  failures.push(`raw flag label '${m[1]}' — use a dictionary key`);
}
must(!tab.includes("' · disabled'"), "the disabled state must be translated, not the raw ' · disabled'");
must(!/>\s*moderated\s*</.test(tab), 'the moderated switch label must go through t()');

// CustomSelect passes the raw value; every form setter must survive both.
const setters = [...tab.matchAll(/const set = \(key\) => \(e\) =>\s*\n?\s*set\w+Form\(\{ \.\.\.f, \[key\]: ([^}]+) \}\)/g)];
must(setters.length === 4, `expected 4 gamification form setters, found ${setters.length}`);
for (const [, expr] of setters) {
  must(expr.includes('e?.target'),
    `a form setter reads e.target unguarded and crashes on CustomSelect values: ${expr.trim()}`);
}

if (failures.length) {
  console.error(`economy admin UI contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  economy admin UI: card bodies carry the form gap, labels go through t(), select setters accept raw values');

// Economy phase-5 contract (CONCEPT_ECONOMY.md §8): declarative rules
// (trigger + место/рубеж/тип + rewards + limits), an outbox written in
// the publishing transaction, idempotent async application, retroactive
// preview+run, version snapshots, and clawback on post delete.
// Behavioural half:
// backend/internal/platform/pocketbase/economy_rules_test.go.

import assert from 'node:assert/strict';
import { ruleDraft, ruleRequest } from '../src/components/admin/gamification/ruleForm.js';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

const rules = read('backend/internal/platform/pocketbase/economy_rules.go');
const domain = read('backend/internal/economy/rules.go');
const posts = read('backend/internal/platform/pocketbase/forum_posts.go');
const topics = read('backend/internal/platform/pocketbase/forum_topics.go');
const drafts = read('backend/internal/platform/pocketbase/drafts.go');
const eco = read('backend/internal/platform/pocketbase/economy.go');
const runGo = read('backend/internal/platform/pocketbase/run.go');

// Outbox boundary: events written in the publishing transaction,
// applied async by the worker; the post never fails because of a rule.
must(rules.includes('func enqueueEconomyEvent'), 'event enqueue is missing');
must(rules.includes('func processPendingEconomyEvents'), 'worker drain is missing');
must(rules.includes('registerEconomyAutomationCron'), 'automation cron is missing');
must(runGo.includes('registerEconomyAutomationCron'), 'run.go must register the automation cron');
must(posts.includes('enqueuePostCreatedSideEffects'), 'post creation must enqueue economy events');
must(topics.includes('enqueuePostCreatedSideEffects'), 'topic creation must enqueue economy events');
must(drafts.includes('enqueuePostCreatedSideEffects'), 'draft publish must enqueue economy events');

// Rule evaluation: conditions, frequency, caps, cooldown, chance, once-per.
must(domain.includes('func ChancePassed'), 'deterministic chance roll is missing');
must(domain.includes('func NthMatches'), 'Nth frequency check is missing');
must(domain.includes('func MilestoneReached'), 'milestone check is missing');
must(domain.includes('func PlaceAllowed'), 'place condition is missing');
must(rules.includes('oncePerFired'), 'once-per scope gate is missing');
must(rules.includes('cap_total_per_user'), 'per-user cap gate is missing');
must(rules.includes('cooldown_hours'), 'cooldown gate is missing');
must(rules.includes('func triggerMatches'), 'condition evaluation is missing');

const editor = read('src/components/admin/gamification/RulesSection.jsx');
must(editor.includes('ruleDraft(r)') && editor.includes('ruleRequest(ruleForm)'),
  'the editor must retain the original model and submit versioned changes');
must(!editor.includes('rule-moderated') && editor.includes('rule_unavailable'),
  'unavailable rules must be explained, moderation must not be offered');

const original = {
  id: 'complex', version: 4, trigger: 'post_created', enabled: true, cap_total_per_user: 3,
  title: { en: 'Old', ru: 'Заголовок' }, conditions: { min_signs: 5, threshold: 10 },
  rewards: { currency_fixed: 2, item_defs: ['a', 'b'], award_def_id: 'c' },
};
const draft = ruleDraft(original);
assert.deepEqual(ruleRequest({ ...draft, titleEn: 'New' }), { id: 'complex', version: 4, title: { en: 'New' } });
assert.deepEqual(ruleRequest({ ...draft, reward: '0' }), { id: 'complex', version: 4, rewards: { currency_fixed: 0 } });
assert.equal(original.title.en, 'Old');

// Version snapshot + idempotent grants.
must(rules.includes('rule_version'), 'grants must snapshot the rule version');
must(rules.includes('idempotency_key'), 'grants must be idempotent by domain key');
must(rules.includes('row.Set("version", row.GetInt("version")+1)'), 'rule edits must bump the version');

// Retroactive preview + run.
must(rules.includes('func retroPreview'), 'retroactive preview is missing');
must(rules.includes('func retroRun'), 'retroactive run is missing');

// Clawback on delete (§13 п.16): compensating leg, preview endpoint.
must(rules.includes('func clawbackPostGrants'), 'clawback settlement is missing');
must(posts.includes('clawbackPostGrants'), 'post deletion must claw back grants');
must(rules.includes('postClawbackPreviewHandler'), 'clawback preview handler is missing');

// Routes + gates.
for (const route of [
  '"/admin/economy/rules"',
  '"/admin/economy/rules/{id}/retro-preview"',
  '"/admin/economy/rules/{id}/retroactive"',
  '"/posts/{id}/economy-clawback-preview"',
]) {
  must(eco.includes(route), `economy.go is missing the automation route ${route}`);
}
must(eco.includes('PermManageEconomy'), 'automation admin routes must be gated on manage_economy');

if (failures.length > 0) {
  console.error(`economy automation contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  economy automation contract: outbox, rules, caps/chance/cooldown, retroactive, clawback, versions');

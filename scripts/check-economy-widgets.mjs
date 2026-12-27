// Economy phase-2 contract (CONCEPT_ECONOMY.md §5):
// widgets are entities (quote-safe), offers hold funds atomically,
// raffle pools stay hidden, expiry returns holds, deleting a post
// cancels pending widgets. Behavioural half:
// backend/internal/platform/pocketbase/economy_widgets_test.go.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

const widgets = read('backend/internal/platform/pocketbase/economy_widgets.go');
const drafts = read('backend/internal/platform/pocketbase/drafts.go');
const posts = read('backend/internal/platform/pocketbase/forum_posts.go');
const topics = read('backend/internal/platform/pocketbase/forum_topics.go');
const runGo = read('backend/internal/platform/pocketbase/run.go');

// Widget kinds + lifecycle on the shared ledger statuses.
for (const kind of ['offer', 'request', 'donation', 'accrual', 'raffle']) {
  must(widgets.includes(`economyWidget${kind[0].toUpperCase()}${kind.slice(1)}`) || widgets.includes(`"${kind}"`), `widget kind ${kind} is missing`);
}
must(widgets.includes('func activateWidgetSpec'), 'widget activation is missing');
must(widgets.includes('createHold'), 'offers must place a hold at activation');
must(widgets.includes('func settleOffer'), 'offer settlement is missing');
must(widgets.includes('func cancelWidget'), 'widget cancellation is missing');
must(widgets.includes('func expirePendingWidgets'), 'widget expiry sweep is missing');
must(widgets.includes('func pullRaffleTicketHandler'), 'raffle pull handler is missing');
must(widgets.includes('raffleSlotFor'), 'raffle slot draw is missing');
must(widgets.includes('redeemHash'), 'redeem codes must be stored hashed');
must(widgets.includes('IdempotencyKey: fmt.Sprintf("raffle-prize:'), 'raffle prizes must be idempotent per slot');

// Pool secrecy (§5.1): only admin payloads carry pool/results detail.
must(widgets.includes('if isAdmin'), 'widget payload must gate the raffle pool behind staff');
must(widgets.includes('payload["pool"]'), 'admin raffle payload must carry the pool');

// Draft spec + atomic activation at publish (§5).
must(drafts.includes('economy_widget_spec'), 'drafts must store the widget spec');
must(drafts.includes('activateWidgetSpec'), 'publishing must activate the draft widget spec');

// Delete settlement (§5): post and topic deletes cancel pending widgets.
const settlement = read('backend/internal/platform/pocketbase/economy_rules.go').split('func clawbackPostGrants(')[1]?.split('\n}')[0];
must(settlement?.includes('cancelWidgetsForPost(txApp, postID)'), 'shared settlement must cancel widgets');
must(posts.includes('clawbackPostGrants(txApp, post.Id,'), 'post delete must cancel pending widgets');
must(topics.includes('clawbackPostGrants(txApp, post.Id,'), 'topic delete must cancel pending widgets');

// Post DTO decoration on every post read path.
must(widgets.includes('func attachPostWidgets'), 'attachPostWidgets decorator is missing');
must(posts.includes('attachPostWidgets'), 'post payloads must carry widgets');
must(drafts.includes('attachPostWidgets'), 'publish response must carry widgets');

// Accrual queue (§5.4) + staff-only approvals.
must(widgets.includes('adminAccrualRequestsHandler'), 'accrual queue handler is missing');
must(runGo.includes('registerEconomyPhaseRoutes'), 'phase routes must be registered');
must(widgets.includes('registerEconomyWidgetExpiryCron') || runGo.includes('registerEconomyWidgetExpiryCron'), 'widget expiry cron must be registered');

// Frontend: widget card renders entities; quote path never embeds them
// (the card renders widgets from the DTO, outside BBCode content).
const card = read('src/components/topic/TopicPostCard.jsx');
must(card.includes('economy_widgets'), 'post card must render economy widgets');
must(card.includes('EconomyWidget'), 'post card must use the EconomyWidget component');
const composer = read('src/components/topic/WidgetComposer.jsx');
must(composer.includes('onSpec'), 'widget composer must emit a spec');

const styles = read('src/styles/economy.css');
const theme = read('src/styles/theme-variables.css');
for (const selector of ['.economy-widget__progress-fill', 'progress.achievements-progress::-webkit-progress-value', 'progress.achievements-progress::-moz-progress-bar']) {
  const block = styles.split(selector + ' {')[1]?.split('}')[0] || '';
  const token = block.match(/background:\s*var\((--[\w-]+)/)?.[1];
  must(token && theme.includes(token + ':'), selector + ' needs a defined theme color');
}

if (failures.length > 0) {
  console.error(`economy widgets contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  economy widgets contract: entities, holds, hidden pool, expiry, delete settlement, draft activation');

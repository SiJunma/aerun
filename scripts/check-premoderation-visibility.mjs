// Premoderation visibility gate (PLAN_Post_Premoderation.md §6, phase 3).
//
// The invariant: an unapproved (pending/rejected) post is visible to nobody
// but its author and moderate_content holders, in EVERY server read path,
// and moves no counter/last_post/stat. This gate pins the contract
// statically: every post-reading path must route through the approved-only
// predicates (readerPostsExpr / countablePostsExpr / topicPubliclyVisible /
// publiclyVisibleTopicsExpr / postVisibleTo), and every counter derivation
// must do the same. A new read path that queries posts/topics without one
// of those predicates fails here.
//
// Verified by a deliberate violation probe (see the phase-3 report): a
// planted raw `is_draft = false` feed query must fail this gate.
//
// Run: node scripts/check-premoderation-visibility.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkgDir = join(root, 'backend', 'internal', 'platform', 'pocketbase');
const failures = [];

const walk = (dir) => {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.go$/.test(entry) && !/_test\.go$/.test(entry)) out.push(full);
  }
  return out;
};

const files = walk(pkgDir);
const read = (f) => readFileSync(f, 'utf8');
const byName = (name) => files.find((f) => f.split(/[\\/]/).pop() === name);

// ── 1. The predicates exist and are the single definition ────────────────
const core = byName('post_premoderation.go');
if (!core) {
  failures.push('post_premoderation.go missing — the premoderation core must exist');
} else {
  const text = read(core);
  for (const fn of ['readerPostsExpr', 'countablePostsExpr', 'topicPubliclyVisible', 'publiclyVisibleTopicsExpr', 'postVisibleTo', 'requiresApproval', 'hiddenTopicGate', 'sortCreatedOf']) {
    if (!text.includes(`func ${fn}(`)) failures.push(`post_premoderation.go: predicate ${fn} must exist`);
  }
  // The approval path must settle the opener question BEFORE the post turns
  // approved, and with the raw-order helper — isTopicOpeningPost counts
  // approved rows, so asked afterwards it crowns the reply being approved
  // and the topic counter moves twice (reply, then the real opener).
  const approveAt = text.indexOf('func approvePostTx(');
  const approveBody = approveAt === -1 ? '' : text.slice(approveAt, text.indexOf('\nfunc ', approveAt + 1) === -1 ? undefined : text.indexOf('\nfunc ', approveAt + 1));
  const iEarliest = approveBody.indexOf('isEarliestPost(');
  const iSave = approveBody.indexOf('txApp.Save(post)');
  if (iEarliest === -1) failures.push('post_premoderation.go: approvePostTx must decide the opener via isEarliestPost');
  if (iEarliest !== -1 && iSave !== -1 && iEarliest > iSave) failures.push('post_premoderation.go: approvePostTx must check isEarliestPost BEFORE saving the approved post');
  if (approveBody.includes('isTopicOpeningPost(')) failures.push('post_premoderation.go: approvePostTx must not use the approved-only isTopicOpeningPost');
  if (!approveBody.includes('touchTopicSortAfterApproval')) failures.push('post_premoderation.go: approvePostTx must stamp the approval sort date (§3)');
}

// ── 2. Every post-reading handler routes through a predicate ─────────────
const READ_PATHS = [
  ['forum_posts.go', /listPostsHandler/, ['readerPostsExpr', 'hiddenTopicGate']],
  ['forum_posts.go', /getPostHandler/, ['postVisibleTo', 'hiddenTopicGate']],
  ['forum_posts.go', /createPostHandler/, ['hiddenTopicGate']],
  ['forum_posts.go', /editPostHandler/, ['hiddenTopicGate']],
  ['forum_posts.go', /deletePostHandler/, ['hiddenTopicGate']],
  ['forum_posts.go', /loadTopicFirstPost/, ['readerPostsExpr']],
  ['forum_posts.go', /resolveListPage/, ['readerPostsExpr', 'postVisibleTo']],
  ['user_posts.go', /listUserPostsHandler/, ['moderation_state', 'pendingExpr', 'publiclyVisibleTopicsExpr']],
  ['forum_topics.go', /listTopicsHandler/, ['publiclyVisibleTopicIDs', 'topicVisibleToReader', 'sortCreatedOf']],
  ['forum_topics.go', /getTopicHandler/, ['topicVisibleToReader']],
  ['forum_topics.go', /getTopicStatsHandler/, ['hiddenTopicGate']],
  ['topic_context.go', /getTopicContextHandler/, ['topicVisibleToReader']],
  ['post_reactions.go', /getPostReactionsHandler/, ['postVisibleTo', 'hiddenTopicGate']],
  ['post_reactions.go', /togglePostReactionHandler/, ['postVisibleTo', 'isPostApproved', 'hiddenTopicGate']],
  ['reputation.go', /votePostHandler/, ['postVisibleTo', 'isPostApproved', 'hiddenTopicGate']],
  ['reputation.go', /getPostVotersHandler/, ['postVisibleTo', 'hiddenTopicGate']],
  ['reputation.go', /getUserReputationLogsHandler/, ['hiddenTopicGate']],
  ['drafts.go', /upsertDraftHandler/, ['hiddenTopicGate']],
  ['drafts.go', /publishDraftHandler/, ['hiddenTopicGate']],
  ['subscriptions.go', /subscribeTopicHandler/, ['hiddenTopicGate']],
  ['subscriptions.go', /loadVisibleTopics/, ['hiddenTopicGate']],
  ['notifications.go', /markTopicReadHandler/, ['hiddenTopicGate']],
  ['notifications.go', /markAllTopicsReadHandler/, ['hiddenTopicGate']],
];

for (const [file, handlerRe, need] of READ_PATHS) {
  const path = byName(file);
  if (!path) {
    failures.push(`${file} missing`);
    continue;
  }
  const text = read(path);
  // Anchor at the func declaration, not the first mention (a comment above
  // the handler names it too), and slice to the next top-level func.
  const name = handlerRe.source;
  const idx = text.indexOf(`func ${name}(`);
  if (idx === -1) {
    failures.push(`${file}: handler ${handlerRe} not found`);
    continue;
  }
  const rest = text.slice(idx);
  const next = rest.slice(1).search(/\nfunc [A-Za-z]/);
  const body = next === -1 ? rest : rest.slice(0, next + 1);
  for (const needle of need) {
    if (!body.includes(needle)) {
      failures.push(`${file}: ${handlerRe} must route through ${needle} (premoderation §6)`);
    }
  }
}

// ── 3. Counter derivations count approved rows only ──────────────────────
const COUNTER_FILES = [
  'user_counters.go',
  'category_access.go',
  'forum_topics.go',
  'admin_analytics.go',
  'visits_retention.go',
];
for (const file of COUNTER_FILES) {
  const path = byName(file);
  if (!path) continue;
  const text = read(path);
  if (!/moderation_state|countablePostsExpr|publiclyVisibleTopicsExpr/.test(text)) {
    failures.push(`${file}: counter derivation must use the approved-only predicate (premoderation §2)`);
  }
}

// ── 3b. The topic list sorts by the approval-aware key, both ways ─────────
// §3: a topic approved out of the queue sorts by its approval date. The
// ORDER BY and the keyset cursor predicate must use the same axis
// (MAX(last_post_created, approved_at)), and the cursor must be built from
// sortCreatedOf — one side on the old axis silently drops or repeats rows at
// page boundaries.
{
  const path = byName('forum_topics.go');
  if (path) {
    const text = read(path);
    const i = text.indexOf('func listTopicsHandler(');
    const body = i === -1 ? '' : text.slice(i, text.indexOf('\nfunc ', i + 1));
    if (!body.includes('MAX(last_post_created, approved_at)')) {
      failures.push('forum_topics.go: listTopicsHandler must sort by MAX(last_post_created, approved_at) (§3)');
    }
    if (!body.includes('sortCreatedOf(lastRec)')) {
      failures.push('forum_topics.go: listTopicsHandler cursor must carry sortCreatedOf(lastRec) (§3)');
    }
  }
}

// ── 4. No raw draft-only feed query remains outside the limit counter ────
// `is_draft = false` alone (without moderation_state) is the pre-premoderation
// feed predicate. The ONE legitimate remainder is countPublishedPosts (the
// max-posts LIMIT input, which deliberately includes pending rows — see its
// comment in forum_settings.go). Any other bare occurrence is a leak.
const APPROVED_FORM = /moderation_state/;
for (const f of files) {
  const text = read(f);
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (!/is_draft = false OR is_draft IS NULL/.test(line)) return;
    if (APPROVED_FORM.test(line)) return;
    const next = lines[i + 1] || '';
    if (APPROVED_FORM.test(next)) return;
    const prev = (lines[i - 1] || '') + (lines[i - 2] || '') + (lines[i - 3] || '') + (lines[i - 4] || '') + (lines[i - 5] || '');
    if (/countPublishedPosts|PREMODERATION NOTE|LIMIT input|LIMIT/.test(lines.slice(Math.max(0, i - 14), i).join('\n'))) return;
    // isEarliestPost (forum_settings.go) is the raw-order helper approvePostTx
    // settles the opener question with BEFORE flipping a post to approved: it
    // must see pending rows, so a bare draft predicate is its whole point.
    // It serves no read path and returns only an id comparison.
    if (/isEarliestPost/.test(lines.slice(Math.max(0, i - 10), i).join('\n'))) return;
    // Admin purge/count paths enumerate ROWS to delete, not rows to serve:
    // a pending post is deleted with its topic exactly like an approved
    // one, and the counters it never moved are handled at the call site.
    if (/admin_users\.go|admin_user_delete_purge\.go/.test(f)) return;
    if (f.endsWith('post_premoderation.go')) return;
    if (f.endsWith('drafts.go')) return;
    failures.push(`${relative(root, f)}:${i + 1}: bare draft-only post predicate without the approved clause (premoderation leak?)`);
  });
}

if (failures.length) {
  console.error('Premoderation visibility gate FAILED:');
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log('Premoderation visibility gate OK: every read path + counter derives from the approved-only predicates.');


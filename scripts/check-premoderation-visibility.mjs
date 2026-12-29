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
// The ONE sanctioned exception to "approved only": the author's own
// unapproved rows. Accounts match author_id; a GUEST author matches the
// verified guest principal resolved into AccessContext.GuestPrincipalID
// (HttpOnly capability cookie, forum_topics/forum_posts stamp
// guest_principal_id at creation). That arm exists so a guest does not
// watch their own queued reply flash on the optimistic card and vanish
// on the next read. It is pinned below: every predicate must carry the
// guest arm keyed on the context field (never a client header), and
// postPayload must never emit guest_principal_id.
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
  // The guest-author arm (§4 follow-up): every author-keyed predicate must
  // ALSO match the verified guest principal, keyed on the access-context
  // field — never on a request header or a payload value. This is what
  // keeps a guest's own pending post visible to them in-session.
  if (!/func topicVisibleToReader\([^{}]+\{\s*return topicVisibleWithOpener\(acc, viewerID, topic, topicPubliclyVisible\(app, topic\)\)/.test(text)) {
    failures.push('post_premoderation.go: reader visibility must delegate to the same opener predicate as realtime');
  }
  for (const fn of ['postVisibleTo', 'readerPostsExpr', 'topicVisibleWithOpener']) {
    const at = text.indexOf(`func ${fn}(`);
    const body = at === -1 ? '' : text.slice(at, text.indexOf('\nfunc ', at + 1) === -1 ? undefined : text.indexOf('\nfunc ', at + 1));
    if (!body.includes('GuestPrincipalID')) failures.push(`post_premoderation.go: ${fn} must carry the guest-principal author arm (acc.GuestPrincipalID)`);
    if (!body.includes('guest_principal_id')) failures.push(`post_premoderation.go: ${fn} must match on the guest_principal_id column`);
  }
  // The SQL twin in the topic list must carry the same arm, or a guest's
  // own hidden topic falls out of the list query before the post-facto
  // filter ever sees it.
  const topicsPath = byName('forum_topics.go');
  if (topicsPath) {
    const topics = read(topicsPath);
    if (!topics.includes('acc.GuestPrincipalID') || !topics.includes('guest_principal_id = {:guest}')) {
      failures.push('forum_topics.go: listTopicsHandler author arm must include the guest_principal_id arm');
    }
  }
  // The principal id is a capability-adjacent identifier: it must never
  // leave the server in a post payload.
  const postsPath = byName('forum_posts.go');
  if (postsPath) {
    const posts = read(postsPath);
    const payloadAt = posts.indexOf('func postPayload(');
    const payloadBody = payloadAt === -1 ? '' : posts.slice(payloadAt, posts.indexOf('\nfunc ', payloadAt + 1));
    if (payloadBody.includes('guest_principal_id')) {
      failures.push('forum_posts.go: postPayload must never emit guest_principal_id');
    }
  }
}

// ── 2. Every post-reading handler routes through a predicate ─────────────
const READ_PATHS = [
  ['forum_posts.go', /listPostsHandler/, ['readerPostsExpr', 'hiddenTopicGate']],
  ['forum_posts.go', /getPostHandler/, ['postVisibleTo', 'hiddenTopicGate']],
  ['forum_posts.go', /createPostHandler/, ['hiddenTopicGate']],
  ['forum_posts.go', /editPostHandler/, ['hiddenTopicGate']],
  ['forum_posts.go', /deletePostHandler/, ['hiddenTopicGate']],
  ['forum_posts.go', /loadTopicFirstPost/, ['readerPostsExpr']],
  ['forum_posts.go', /resolveListPage/, ['approvedPostsExpr', 'postVisibleTo']],
  ['user_posts.go', /listUserPostsHandler/, ['moderation_state', 'pendingExpr', 'publiclyVisibleTopicsExpr']],
  ['forum_topics.go', /listTopicsHandler/, ['publiclyVisibleTopicIDs', 'topicVisibleToReader', 'sortCreatedOf']],
  ['forum_topics.go', /getTopicHandler/, ['topicVisibleToReader']],
  ['forum_topics.go', /getTopicStatsHandler/, ['hiddenTopicGate']],
  ['topic_context.go', /getTopicContextHandler/, ['topicVisibleToReader']],
  ['post_reactions.go', /getPostReactionsHandler/, ['postVisibleTo', 'hiddenTopicGate']],
  ['post_reactions.go', /togglePostReactionHandler/, ['postVisibleTo', 'isPostApproved', 'hiddenTopicGate']],
  ['reputation.go', /votePostHandler/, ['postVisibleTo', 'isPostApproved', 'hiddenTopicGate']],
  ['reputation.go', /getPostVotersHandler/, ['postVisibleTo', 'hiddenTopicGate']],
  ['category_access.go', /visiblePostSource/, ['canViewTopic', 'hiddenTopicGate', 'postVisibleTo', 'is_draft']],
  ['reputation.go', /getUserReputationLogsHandler/, ['visiblePostSource']],
  ['reputation.go', /listMyVotesHandler/, ['visiblePostSource']],
  ['economy_widgets.go', /economyPost/, ['visiblePostSource']],
  ['drafts.go', /upsertDraftHandler/, ['hiddenTopicGate']],
  // The publish transition is publishDraftRowTx since scheduled posts
  // (manual handler + worker share it); the gate pins the core.
  ['drafts.go', /publishDraftRowTx/, ['hiddenTopicGate']],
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

// ── 5. Publication axis: moderation time only counts once approved ──────
// A queued post publishes at its APPROVAL moment, so the feed order,
// the last-post projection and every page computation sort/count on
// the publication instant (postPublishedExpr). Two failure shapes are
// pinned: (a) a bare COALESCE(moderated_at, created) — moderated_at is
// the REJECTION moment on a rejected row, so that form would order a
// rejected-then-resubmitted post by its rejection, not its approval;
// (b) a feed ORDER BY that went back to plain created, resurrecting
// authorship order for queue-approved posts.
{
  const coreText = read(core);
  if (coreText.includes('COALESCE(moderated_at, created)')) {
    failures.push('post_premoderation.go: publication axis must be postPublishedExpr (CASE on approved), never bare COALESCE(moderated_at, created) — a rejected row\'s moderated_at is its rejection moment');
  }
  for (const fn of ['postPublishedAtOf', 'nextModeratedAt']) {
    if (!coreText.includes(`func ${fn}(`)) failures.push(`post_premoderation.go: publication helper ${fn} must exist`);
  }
  const postsPath = byName('forum_posts.go');
  if (postsPath) {
    const posts = read(postsPath);
    if (!posts.includes('OrderBy(postPublishedExpr+" ASC", "id ASC")')) {
      failures.push('forum_posts.go: feed must order by the publication axis (postPublishedExpr ASC), never by authorship created');
    }
    if (!posts.includes('"published_at": postPublishedAtOf(record).String()')) {
      failures.push('forum_posts.go: postPayload must carry published_at (the displayed post time rides the publication axis)');
    }
    if (!posts.includes('postPublishedAtOf(post).String()')) {
      failures.push('forum_posts.go: ?post= locate math must count on the publication axis (postPublishedAtOf)');
    }
  }
  const authorRefPath = byName('forum_author_ref.go');
  if (authorRefPath) {
    const authorRef = read(authorRefPath);
    if (!authorRef.includes('topic.Set("last_post_created", postPublishedAtOf(post))')) {
      failures.push('forum_author_ref.go: last_post_created must store the publication moment (postPublishedAtOf), not authorship created');
    }
    if (!authorRef.includes('OrderBy(postPublishedExpr+" DESC", "id DESC")')) {
      failures.push('forum_author_ref.go: rebuildTopicProjection must pick the last PUBLISHED post (postPublishedExpr DESC)');
    }
  }
}

// ── 6. The topic feed is published-only; the queue rides separately ──────
// Owner (2026-12-15): waiting posts are a separate queue after the feed,
// before the draft, never numbered. The feed query and every page computation
// (locate by post, goLast total, read-cursor count) must run on
// approvedPostsExpr — a readerPostsExpr there puts pending rows back inside
// the numbering and shifts page boundaries. And approval is the publication
// moment: approvePostTx must clear a pre-publication `edited` stamp, or the
// published header shows "(edited <before it existed>)".
{
  const postsPath = byName('forum_posts.go');
  if (postsPath) {
    const posts = read(postsPath);
    const feedAt = posts.indexOf('func listPostsHandler(');
    const feedBody = feedAt === -1 ? '' : posts.slice(feedAt, posts.indexOf('\nfunc ', feedAt + 1));
    if (!feedBody.includes('approvedPostsExpr()')) {
      failures.push('forum_posts.go: listPostsHandler feed must run on approvedPostsExpr (pending rows never enter the numbering)');
    }
    // The paged FEED query must be published-only. readerPostsExpr may
    // appear in the handler only through loadQueuedPosts (the separate
    // waiting queue), never as the items predicate.
    const feedQueryAt = feedBody.indexOf('query := e.App.RecordQuery');
    const feedQuery = feedQueryAt === -1 ? '' : feedBody.slice(feedQueryAt);
    if (feedQuery.includes('readerPostsExpr')) {
      failures.push('forum_posts.go: listPostsHandler must not feed items from readerPostsExpr — the waiting queue rides queued_posts via loadQueuedPosts');
    }
    if (!feedBody.includes('loadQueuedPosts(app') && !feedBody.includes('loadQueuedPosts(e.App')) {
      failures.push('forum_posts.go: listPostsHandler must load the waiting queue (loadQueuedPosts) for the last published page');
    }
    const resolveAt = posts.indexOf('func resolveListPage(');
    const resolveBody = resolveAt === -1 ? '' : posts.slice(resolveAt, posts.indexOf('\nfunc ', resolveAt + 1));
    if (resolveBody.includes('readerPostsExpr')) {
      failures.push('forum_posts.go: resolveListPage page math must run on approvedPostsExpr — counting reader-visible rows lets the queue invent/move numbered pages');
    }
    if (!posts.includes('func loadQueuedPosts(')) {
      failures.push('forum_posts.go: loadQueuedPosts (the out-of-band waiting queue) must exist');
    }
    // Rejected is not a queue state (owner, 2026-12-15): loadQueuedPosts
    // must be pending-only — a rejected row rides back to its author as a
    // draft (rejectPostTx) and must never return to the topic queue.
    const queueAt = posts.indexOf('func loadQueuedPosts(');
    const queueBody = queueAt === -1 ? '' : posts.slice(queueAt, posts.indexOf('\nfunc ', queueAt + 1));
    if (!queueBody.includes('moderation_state = {:pending}')) {
      failures.push('forum_posts.go: loadQueuedPosts must filter moderation_state = pending only (rejected rows are drafts, not queue items)');
    }
    if (queueBody.includes('moderationRejected') || queueBody.includes("'rejected'")) {
      failures.push('forum_posts.go: loadQueuedPosts must not select rejected rows — rejection returned the post to its author as a draft');
    }
  }
  const coreText = read(core);
  const approveAt = coreText.indexOf('func approvePostTx(');
  const approveBody = approveAt === -1 ? '' : coreText.slice(approveAt, coreText.indexOf('\nfunc ', approveAt + 1));
  if (!approveBody.includes('post.Set("edited", types.DateTime{})')) {
    failures.push('post_premoderation.go: approvePostTx must clear a pre-publication edited stamp (edits made while waiting never surface as "(edited …)")');
  }
  // Rejection returns the post (owner, 2026-12-15): rejectPostTx must turn
  // an account author's post into their draft, keep the receipt on the row,
  // and the queue badge must count pending only.
  const rejectAt = coreText.indexOf('func rejectPostTx(');
  const rejectBody = rejectAt === -1 ? '' : coreText.slice(rejectAt, coreText.indexOf('\nfunc ', rejectAt + 1));
  if (!rejectBody.includes('post.Set("is_draft", true)')) {
    failures.push('post_premoderation.go: rejectPostTx must return an account post as the author\'s draft (is_draft=true) — rejected is not a topic-post state');
  }
  if (!rejectBody.includes('post.Set("moderation_state", moderationRejected)')) {
    failures.push('post_premoderation.go: rejectPostTx must keep the rejected state on the guest arm (a guest post has no draft to return to)');
  }
  const countAt = coreText.indexOf('func moderationQueueCount(');
  const countBody = countAt === -1 ? '' : coreText.slice(countAt, coreText.indexOf('\nfunc ', countAt + 1));
  if (countBody.includes('rejected')) {
    failures.push('post_premoderation.go: moderationQueueCount must count pending only — a rejected post is returned, not waiting');
  }
}

// ── 7. Reject reason lives in a modal, and the queued-post editor is wired ──
// Owner (2026-12-15): clicking Reject must open a modal, never an inline
// form inside the post/queue row; and editing a queued (pending) post must
// cancel/save like every other post editor. Both regressed once already:
// the queued-post PostInlineEditor rendered without onCancel/onSave (the
// Cancel button was dead), and the reason form sat inside the card.
{
  const cardPath = join(root, 'src', 'components', 'topic', 'TopicPostCard.jsx');
  const card = readFileSync(cardPath, 'utf8');
  if (!card.includes('<ForumModal')) {
    failures.push('TopicPostCard.jsx: the reject-reason form must open as a ForumModal (owner: no inline form inside the post)');
  }
  if (card.includes('post-moderation-reason-form') || card.includes('post-moderation-panel__reason')) {
    failures.push('TopicPostCard.jsx: the inline post-moderation reason form is back — rejection reason belongs in the modal');
  }
  const queuePath = join(root, 'src', 'components', 'admin', 'PremoderationTab.jsx');
  const queue = readFileSync(queuePath, 'utf8');
  if (!queue.includes('<ForumModal')) {
    failures.push('PremoderationTab.jsx: the reject-reason form must open as a ForumModal (owner: no inline form inside the queue row)');
  }
  if (queue.includes('admin-premoderation__reason')) {
    failures.push('PremoderationTab.jsx: the inline admin-premoderation reason form is back — rejection reason belongs in the modal');
  }
  const topicPage = readFileSync(join(root, 'src', 'pages', 'TopicPage.jsx'), 'utf8');
  const queuedAt = topicPage.indexOf('queuedPosts || []');
  const editorAt = queuedAt === -1 ? -1 : topicPage.indexOf('<PostInlineEditor', queuedAt);
  const queuedBlock = editorAt === -1 ? '' : topicPage.slice(editorAt, topicPage.indexOf('/>', editorAt));
  if (!queuedBlock.includes('onCancel={handleCancelEdit}')) {
    failures.push('TopicPage.jsx: the queued-post editor must pass onCancel={handleCancelEdit} — without it the queued-post Cancel button is dead');
  }
  if (!queuedBlock.includes('onSave={(settings) => handleSaveEdit(post.id, settings)}')) {
    failures.push('TopicPage.jsx: the queued-post editor must pass onSave={() => handleSaveEdit(post.id, …)} — without it queued edits never save');
  }
}


// The Admin link and sidebar share the staff signal and a 20-minute fallback.
{
  const forum = readFileSync(join(root, 'src', 'api', 'forum.js'), 'utf8');
  const admin = readFileSync(join(root, 'src', 'pages', 'AdminPage.jsx'), 'utf8');
  const navbar = readFileSync(join(root, 'src', 'components', 'layout', 'Navbar.jsx'), 'utf8');
  if (navbar.includes('ShieldCheck') || navbar.includes('/admin?tab=premoderation')) {
    failures.push('Navbar.jsx: the standalone premoderation icon link is back — the counter belongs on the Admin link');
  }
  if (!navbar.includes('data-nav="admin"') || !navbar.includes('const adminPendingCount = premoderationCount')) {
    failures.push('Navbar.jsx: the Admin nav link must carry the waiting-premoderation counter badge');
  }
  if (![navbar, admin].every((src) => src.includes('moderationCountResource(user.uid)')) ||
      !/moderationCountResource =[\s\S]{0,300}intervalMs: 20 \* 60 \* 1000,[\s\S]{0,80}moderation\.update/.test(forum)) {
    failures.push('premoderation badges must share moderation.update and the 20 minute fallback');
  }
  if (/setInterval\(load, 60000\)/.test(navbar) || navbar.includes('location.pathname, location.search')) {
    failures.push('Navbar.jsx: the premoderation count must not re-read every minute or on every navigation');
  }
}

if (failures.length) {
  console.error('Premoderation visibility gate FAILED:');
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log('Premoderation visibility gate OK: every read path + counter derives from the approved-only predicates.');


// Scheduled (delayed) posts contract gate
// (markdowns/TODO_Scheduled posts concept.md).
//
// Pins the invariants that are invisible in review:
//   1. create_scheduled_posts defaults ON for player and above (compiled
//      Go specs + client defaults/ceilings), OFF below player.
//   2. Invisibility: a scheduled row rides on is_draft=true, the public
//      feed predicate excludes drafts, and plain-draft surfaces
//      discriminate on publish_at being empty.
//   3. Grace/stale constants: 15-minute grace, one-minute worker tick,
//      stale/failed rows are terminal (worker picks pending only).
//   4. The worker re-checks the author's permission at publication time.
//   5. Topic spoiler placement: scheduled spoiler before the draft card
//      and before the bottom subscribe/actions bar; collapsed by default;
//      own 10-per-page pagination.
//   6. Quoting a scheduled post inserts no post id.
//   7. Drafts-page tab: permission OR at least one scheduled post, with
//      the revoked-rights banner; ?tab=scheduled deep link; plate removal
//      unschedules.
//   8. Custody edit (editor sends publishAt only when changed) and the
//      category-aware server permission gate.
//   9. Timezone: the picker and every scheduled-time label speak the
//      USER's browser timezone, never the forum timezone; no
//      forum_timezone rides in scheduled/topic-context payloads.
//
// Run: node scripts/check-scheduled-posts.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const failures = [];
const check = (cond, message) => { if (!cond) failures.push(message); };

const permissionGo = read('../backend/internal/auth/permission.go');
const roleGo = read('../backend/internal/auth/role.go');
const permissionsJs = read('../src/constants/permissions.js');
const scheduledGo = read('../backend/internal/platform/pocketbase/scheduled_posts.go');
const draftsGo = read('../backend/internal/platform/pocketbase/drafts.go');
const premoderationGo = read('../backend/internal/platform/pocketbase/post_premoderation.go');
const topicPage = read('../src/pages/TopicPage.jsx');
const draftsPage = read('../src/pages/DraftsPage.jsx');
const quoteJs = read('../src/utils/quote.js');
const inlineEditor = read('../src/components/topic/PostInlineEditor.jsx');
const migration = read('../backend/internal/migrations/1800700000_scheduled_posts.go');
const scheduledUtils = read('../src/utils/scheduled.js');
const scheduleControls = read('../src/components/topic/SchedulePostControls.jsx');
const forumApi = read('../src/api/forum.js');
const topicContextGo = read('../backend/internal/platform/pocketbase/topic_context.go');

// 1. Permission registry + defaults.
check(permissionGo.includes('PermCreateScheduledPosts Permission = "create_scheduled_posts"'),
  'permission.go: create_scheduled_posts key must exist');
check(permissionGo.includes('\t\tPermCreateScheduledPosts,\n'),
  'permission.go: key must be in the allPermissions registry');
const roleBlock = (role) => {
  const start = roleGo.indexOf(`Role:     Role${role},`) !== -1
    ? roleGo.indexOf(`Role:     Role${role},`)
    : roleGo.indexOf(`Role:        Role${role},`);
  if (start === -1) return '';
  const next = roleGo.indexOf('\n\t{', start + 1);
  return roleGo.slice(start, next === -1 ? undefined : next);
};
for (const role of ['Moderator', 'Player']) {
  check(roleBlock(role).includes('PermCreateScheduledPosts'),
    `role.go: ${role} default set must include create_scheduled_posts`);
}
for (const role of ['Spectator', 'Guest']) {
  check(!roleBlock(role).includes('PermCreateScheduledPosts'),
    `role.go: ${role} must NOT hold create_scheduled_posts by default`);
}
check(permissionsJs.includes("CREATE_SCHEDULED_POSTS: 'create_scheduled_posts'"),
  'permissions.js: CREATE_SCHEDULED_POSTS constant must exist');
check((permissionsJs.match(/PERMISSIONS\.CREATE_SCHEDULED_POSTS,/g) || []).length >= 4,
  'permissions.js: moderator/player defaults AND ceilings must list the key');
const spectatorCeiling = permissionsJs.slice(
  permissionsJs.indexOf('spectator: ['),
  permissionsJs.indexOf('player: [', permissionsJs.indexOf('spectator: [')),
);
check(!spectatorCeiling.includes('CREATE_SCHEDULED_POSTS'),
  'permissions.js: spectator ceiling must not offer create_scheduled_posts');

// 2. Invisibility contract.
const approvedExpr = premoderationGo.slice(
  premoderationGo.indexOf('func approvedPostsExpr()'),
  premoderationGo.indexOf('func countablePostsExpr()'),
);
check(approvedExpr.includes('is_draft'),
  'post_premoderation.go: approvedPostsExpr (public feed) must exclude drafts — scheduled posts ride on is_draft');
check(scheduledGo.includes('post.Set("is_draft", true)'),
  'scheduled_posts.go: creating a scheduled post must set is_draft=true');
check(draftsGo.includes("publish_at = ''"),
  'drafts.go: plain-draft lookups must discriminate on empty publish_at');
check(migration.includes("is_draft = true AND (publish_at IS NULL OR publish_at = '')"),
  'migration: draft unique index must exempt scheduled rows');
check(scheduledGo.includes('publishDraftRowTx(txApp, acc, authorID, post)'),
  'scheduled_posts.go: worker must publish through the manual draft-publish transition');

// 3. Grace/stale/worker constants.
check(scheduledGo.includes('scheduledGracePeriod = 15 * time.Minute'),
  'scheduled_posts.go: grace period must be 15 minutes');
check(scheduledGo.includes('scheduledWorkerSchedule = "* * * * *"'),
  'scheduled_posts.go: worker tick must be every minute');
check(scheduledGo.includes('scheduled_status = {:status}') && scheduledGo.includes('"status": scheduledPending'),
  'scheduled_posts.go: worker must pick pending rows only (stale/failed are terminal)');
check(scheduledGo.includes('now.Sub(publishAt) > scheduledGracePeriod'),
  'scheduled_posts.go: beyond-grace rows must settle stale, not publish');

// 4. Permission re-check at publication time.
const settle = scheduledGo.slice(scheduledGo.indexOf('func settleScheduledPost'));
check(settle.includes('accessForUser(txApp, author)') && settle.includes('PermCreateScheduledPosts'),
  'scheduled_posts.go: worker must re-resolve author access and re-check create_scheduled_posts');

// 5. Spoiler placement + pagination + collapsed default.
const spoilerAt = topicPage.indexOf('data-scheduled-spoiler');
const draftAt = topicPage.indexOf('{myDraft && isOnLastPage');
const actionsAt = topicPage.indexOf('position="bottom"');
check(spoilerAt !== -1 && draftAt !== -1 && spoilerAt < draftAt,
  'TopicPage: scheduled spoiler must render before the draft card');
check(actionsAt !== -1 && spoilerAt < actionsAt,
  'TopicPage: scheduled spoiler must render before the bottom subscribe/actions bar');
check(topicPage.includes('const [scheduledOpen, setScheduledOpen] = useState(false)'),
  'TopicPage: scheduled spoiler must be collapsed by default');
check(topicPage.includes('Math.ceil(myScheduled.length / 10)'),
  'TopicPage: scheduled spoiler pagination must be 10 per page');

// 6. Quote without post id.
check(quoteJs.includes('post.is_scheduled') && quoteJs.includes('[quote="${safeAuthor}"]'),
  'quote.js: quoting a scheduled post must insert text without a post id');

// 7. Drafts-page tab custody.
check(draftsPage.includes('canSchedule || scheduled.length > 0'),
  'DraftsPage: Scheduled tab must show with permission OR at least one scheduled post');
check(draftsPage.includes("t('scheduled.revoked_banner')"),
  'DraftsPage: revoked-rights banner must render on the scheduled tab');
check(draftsPage.includes("searchParams.get('tab') === 'scheduled'"),
  'DraftsPage: ?tab=scheduled must deep-link the Scheduled tab (failure notification)');
check(draftsPage.includes('unscheduled'),
  'DraftsPage: removing the chosen time must unschedule back to a draft, not no-op');

// 8. Custody edit + category-aware permission.
// The editor sends publishAt only when it changed: resending the stored
// moment reads as a reschedule server-side, which a revoked author (403)
// and a stale/failed row (past time) would both bounce off — their
// content edit must stay possible.
check(inlineEditor.includes('scheduledAt !== initialScheduledAtRef.current'),
  'PostInlineEditor: publishAt must be sent only when the chosen time changed');
// The server gate resolves through the category override, matching the
// button hasPermission(..., { category }) check.
check(scheduledGo.includes('categoryWriteAllowed(app, acc, categoryID, auth.PermCreateScheduledPosts)'),
  'scheduled_posts.go: create/convert/reschedule gate must be category-aware');
check(settle.includes('categoryWriteAllowed(txApp, acc, topic.GetString("category_id"), auth.PermCreateScheduledPosts)'),
  'scheduled_posts.go: worker permission re-check must be category-aware');

// 9. User timezone, not forum timezone.
check(scheduledUtils.includes('Intl.DateTimeFormat().resolvedOptions().timeZone'),
  'scheduled.js: userTimeZone must resolve the browser timezone');
check(scheduledUtils.includes('timeZone = userTimeZone()'),
  'scheduled.js: label/picker/wall-time helpers must default to the user timezone');
check(scheduleControls.includes('userTimeZone()'),
  'SchedulePostControls: the timezone hint must name the user timezone');
for (const [name, src] of [
  ['scheduled.js', scheduledUtils],
  ['SchedulePostControls.jsx', scheduleControls],
  ['TopicPage.jsx', topicPage],
  ['DraftsPage.jsx', draftsPage],
  ['PostInlineEditor.jsx', inlineEditor],
  ['api/forum.js', forumApi],
]) {
  check(!src.includes('forumTimezone') && !src.includes('forum_timezone'),
    `${name}: scheduled-post surfaces must not carry the forum timezone`);
}
check(!scheduledGo.includes('"forum_timezone"') && !topicContextGo.includes('"forum_timezone"'),
  'backend: scheduled/topic-context payloads must not carry forum_timezone');

if (failures.length > 0) {
  console.error('check-scheduled-posts: FAIL');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('check-scheduled-posts: OK');

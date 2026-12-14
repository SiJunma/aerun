// Regression test: the members board's themeable DOM (Sprint C).
//
// The page was the last list still riding react-bootstrap <Table> with
// inline styles and Bootstrap utilities. It is now ONE semantic DOM
// (<main id="members-page" data-view> → <article class="member-item">)
// restyled by members.css for both layouts, so the old shapes cannot
// quietly return:
//
//   1. no react-bootstrap import, no inline style={{, no Bootstrap utility
//      classes, no <Table>/<tr>/<td> in the page or its skeleton;
//   2. the pinned ids/classes of the shell and the member item are rendered
//      (id="members-page", data-view, .member-item with data-user-id /
//      data-group-id, .member-avatar, .member-name);
//   3. the list still reads ONE page through fetchMembers — with the role
//      filter and the search-narrowed counts — never the whole-board walk
//      (also pinned by check-forum-read-contract.mjs);
//   4. the skeleton renders the same .member-item shell — the cards-only
//      .member-meta-rows block and the list's .member-dates columns
//      included — as a DIRECT child of #members-list (no wrapper div:
//      in "cards" the section is the grid, so a wrapper becomes the one
//      grid item and stacks the skeletons in a single column);
//   5. members.css owns the page: no hex colour and no sub-14px text —
//      colours ride theme-variables.css tokens, and the page's floor is
//      0.875rem (14px) everywhere, mobile included.
//
// Run: node scripts/check-members-page.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const page = read('src/pages/MembersPage.jsx');
const memberItem = read('src/components/members/MemberItem.jsx');
const membersToolbar = read('src/components/members/MembersToolbar.jsx');
const membersList = read('src/components/members/MembersList.jsx');
const skeleton = read('src/components/common/MembersRowSkeleton.jsx');
const authResources = read('src/api/auth-resources.js');
const membersCss = read('src/styles/members.css');
const themeVariables = read('src/styles/theme-variables.css');
const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};
// Comments are stripped before the utility scan: prose legitimately says
// "card grid" / "error card" (the same stripComments the read-contract
// check uses), and a class token can only exist in code.
const stripComments = (code) => code
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/.*$/gm, '');
for (const [name, code] of [['MembersPage.jsx', page], ['MembersRowSkeleton.jsx', skeleton], ['MemberItem.jsx', memberItem], ['MembersToolbar.jsx', membersToolbar], ['MembersList.jsx', membersList]]) {
  check(!code.includes("from 'react-bootstrap'"), `${name}: react-bootstrap import is back`);
  check(!/style=\{\{/.test(code), `${name}: inline style={{ is back`);
  check(!/<Table|<tr[ >]|<td[ >]|<thead|<th[ >]/.test(code), `${name}: table markup is back`);
  // Whole-token utility prefixes only: the page's own classes
  // (.member-meta-row, .ui-btn, .members-sort-btn) and comments must not
  // trip the check — the same false-positive shape other checks document.
  check(
    !/(?<![\w-])(d-flex|align-items-\w+|justify-content-\w+|text-muted|text-primary|fw-bold|fw-semibold|py-\d+|mt-\d+|mb-\d+|ms-\d+|me-\d+|ps-\d+|pe-\d+|gap-\d+|shadow-sm|border-0|rounded|col-\w+|row|container|card|btn|btn-\w+|form-control|form-select|align-middle)(?![\w-])/.test(stripComments(code)),
    `${name}: Bootstrap utility class is back`,
  );
}
for (const needle of [
  'id="members-page"',
  'data-view={viewMode}',
  'fetchMembers({ page, search, role: roleFilter',
  'setRoleCounts(res?.roleCounts || {})',
  'id="topic-breadcrumbs-top"',
  'CHIEF_ADMIN_ID',
]) {
  check(page.includes(needle), `MembersPage.jsx: missing ${needle}`);
}
// M1 extraction: row markup pins now live on MemberItem (same meaning).
for (const needle of ['ui-card member-item','data-user-id={u.id}',"data-group-id={u.role || ''}",'ui-avatar member-avatar','className="member-name"','member-dates','status={member.status}','member-meta-row member-meta-row--date','<div className="member-role">','member-divider','className="member-date__label"',"{t('forum.joined')}","{t('forum.last_seen')}"]) {
  check(memberItem.includes(needle), `MemberItem.jsx: missing ${needle}`);
}
// M1 extraction: toolbar pins now live on MembersToolbar (same meaning).
for (const needle of [
  'id="members-filters"',
  'ui-form__control ui-form__control--search',
  'ui-search-field',
  'ui-sr-only',
  '<CustomSelect',
  'ui-tabs__tab',
  'ui-tabs__badge',
  'members-search-card',
  'members-controls-card',
]) {
  check(membersToolbar.includes(needle), `MembersToolbar.jsx: missing ${needle}`);
}
// M1 extraction: list-section pins now live on MembersList (same meaning).
for (const needle of ['id="members-list"', '<ForumEmptyState', '<MembersRowSkeleton']) {
  check(membersList.includes(needle), `MembersList.jsx: missing ${needle}`);
}

check(
  /export const fetchMembers = async \(\{ page = 1, search = '', role = '', sort = '', order = '' \}/.test(authResources),
  'auth-resources.js: fetchMembers must keep the one-page read with the role filter',
);
check(
  authResources.includes("game_post_count: u.game_post_count ?? 0"),
  'auth-resources.js: toMembersRow must carry game_post_count',
);
check(skeleton.includes('ui-card member-item'), 'MembersRowSkeleton.jsx: must render the .member-item shell');
for (const needle of ['className="member-meta-rows"', 'className="member-dates"', 'className="member-actions"', 'members-skeleton-avatar', 'members-skeleton-stat__value', 'members-skeleton-action', 'showGamePosts', 'members-skeleton-role']) {
  check(skeleton.includes(needle), `MembersRowSkeleton.jsx: must render ${needle} so the skeleton occupies the live card's cells`);
}
for (const needle of ['.members-skeleton-avatar', '.members-skeleton-stat__value', "[data-view='cards'] .member-actions", '.members-skeleton-identity__name']) {
  check(membersCss.includes(needle), `members.css: missing skeleton pin ${needle}`);
}
// The avatar size must live in the stylesheet, never in Skeleton props:
// those paint inline styles, which beat every stylesheet rule and once
// silently kept the cards avatar at the list's 40px.
check(!/width=\{40\}/.test(skeleton), 'MembersRowSkeleton.jsx: avatar width must come from members.css, not an inline Skeleton prop');
check(page.includes('showGamePosts={settings?.enableGameTopics}') && page.includes('showGamePosts={Boolean(settings?.enableGameTopics)}'), 'MembersPage.jsx: the skeleton and the item must mirror the game-posts stat gate');
// The list is two rows (owner mockup 2026-12-10): header row with the
// role badge top-right, stat tiles in their own full-width row below.
// The old single-row templates — where the stats huddled left on wide
// desktops and wrapped on narrower ones — must not creep back.
check(memberItem.includes('<div className="member-role">'), 'MembersPage.jsx: the role badge must be the header row cell, not under the nickname');
check(!membersCss.includes('220px minmax(0, 1fr) 170px 170px'), 'members.css: the single-row stats track is back — stats must own their tile row');
// The desktop date areas (joined/lastseen) must be reset inside the
// stacked grids: unreset, both date blocks auto-place into one cell.
check(membersCss.includes('grid-area: auto'), 'members.css: the ≤993px reset of the desktop date areas is gone — the dates would stack into one cell');
// The phone header rule is its own full-width grid row: cell borders let
// the grid's column-gap punch a hole in the middle of the line.
check(memberItem.includes('member-divider') && membersCss.includes('.member-divider') && membersCss.includes('"divider divider"'), 'the phone header divider must be a full-width grid row (member-divider), not cell borders');
// Micro phones: the date icons are dropped so the timestamp fits its tile.
check(membersCss.includes('@media (max-width: 480px)') && membersCss.includes(".member-date__value svg"), 'members.css: the ≤480px date-icon drop is gone');
// Timestamps and their labels are 14px (owner ruling): the date value in
// the list and the two date meta-rows in cards.
check(memberItem.includes('member-meta-row member-meta-row--date') && membersCss.includes('.member-meta-row--date'), 'the card date rows must carry the 14px --date modifier');
check(!page.includes('members-loading') && !/^\.members-loading\s*\{/m.test(membersCss), 'members-loading wrapper is back — in cards view it collapses the skeleton grid into one column');
check(membersList.includes('id="members-list"') && membersList.includes('<MembersRowSkeleton'), 'MembersList.jsx: skeletons must be direct children of #members-list');
for (const needle of [
  '.members-page[data-view=\'cards\'] .member-item',
  '.member-avatar',
  '.member-name',
  '.member-date__label',
  '.members-sort-select',
  '.member-dates',
  '.members-search-card',
  '.members-controls-card',
  '--members-chip-bg',
  'grid-template-columns: minmax(0, 1fr) 170px 170px auto',
  '"user joined lastseen role"',
  '"stats stats stats stats"',
  'flex: 1 1 0',
  'repeat(auto-fill, minmax(250px, 1fr))',
  'flex-wrap: nowrap',
  '@media (max-width: 768px)',
]) {
  check(membersCss.includes(needle), `members.css: missing ${needle}`);
}
check(
  themeVariables.includes('--members-chip-bg') && themeVariables.includes('--member-card-hover-bg') && themeVariables.includes('--member-stat-cell-bg'),
  'theme-variables.css: the opaque members surfaces (chip fill + card hover) must be defined there',
);
check(
  themeVariables.includes('--member-online-dot') && themeVariables.includes('--member-online-text') && themeVariables.includes('--members-chip-active-text'),
  'theme-variables.css: the presence green and the active-pill text must be tokens there, not hex in members.css',
);
// No hex colour in the page module: every colour is a theme-variables token,
// so a custom design can repaint the page without fighting literals. (The
// scrollbar check owns the CSS-files side; this pins the members module.)
check(
  !/#[0-9a-fA-F]{3,8}\b/.test(membersCss.replace(/\/\*[\s\S]*?\*\//g, '')),
  'members.css: no hex colour literals — colours belong in theme-variables.css tokens',
);
// The page floor is 14px (0.875rem): no text below it in either layout, the
// mobile block included (the role pills once dropped to 0.8rem there).
for (const match of membersCss.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/font-size:\s*([0-9.]+)rem/g)) {
  check(
    Number.parseFloat(match[1]) >= 0.875,
    `members.css: font-size ${match[1]}rem is below the 14px floor (0.875rem)`,
  );
}
// The shared primitives carry the base look; page-local copies of them
// (the Sprint C first pass) must not come back.
for (const gone of ['.members-search-input', '.members-sort-btn', '.members-role-pill']) {
  check(!membersCss.includes(gone) && !page.includes(gone), `members.css/MembersPage.jsx: ${gone} copy is back`);
}
// The column header was removed by owner request (the sort select carries
// sorting); its classes must not creep back as dead CSS/markup.
for (const gone of ['members-list-header', 'members-sort-btn']) {
  check(!membersCss.includes(gone) && !page.includes(gone), `members.css/MembersPage.jsx: ${gone} is back`);
}
for (const needle of [
  'className="member-date__label"',
  "{t('forum.joined')}",
  "{t('forum.last_seen')}",
]) {
  check(memberItem.includes(needle), `MemberItem.jsx: missing ${needle}`);
}
// Brace balance. A missing `}` does not fail the build — the parser drops
// everything after it and the page half-renders (exactly the Sprint C
// launch state: filters styled, pills/cards bare). Depth must never go
// negative and must end at zero, comments stripped.
{
  const code = membersCss.replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  let strayAt = null;
  code.split('\n').forEach((textLine, index) => {
    for (const ch of textLine) {
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth < 0 && strayAt === null) strayAt = index + 1;
      }
    }
  });
  check(depth === 0 && strayAt === null, `members.css: unbalanced braces (final depth ${depth}, stray close at line ${strayAt})`);
}
if (failures.length > 0) {
  console.error('check-members-page FAILED:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('check-members-page OK');

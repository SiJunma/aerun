import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Outlined buttons (the .forum-view-back look): secondary/ghost variants are
// transparent with a pale --border-color border, so on the bare page they
// vanish ("too thin, poorly visible"). UNFILLED buttons that stand directly
// on the page background — headers, footers, action rows — use
// .ui-btn--outlined instead: --secondary-color border+text, hover fills
// with the same colour (the forum-view-back tokens). SOLID filled variants
// (primary, danger-solid, success) are exempt — a filled button reads fine
// on any background and stays solid. Inside cards/forms/modals the pale
// --secondary stays correct and is not touched by this gate.
//
// Pins the variant definition and its application at the known
// page-standing spots (DesignsTab detail header/footer, member card
// actions, profile header actions, dashboard header, visits filters,
// unsaved-changes discard).
//
// Run: node scripts/check-outlined-buttons.mjs
const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const uiCss = read('../src/styles/ui.css');
const designsTab = read('../src/components/admin/DesignsTab.jsx');
const cardEditor = read('../src/components/designs/DesignCardEditor.jsx');
const membersPage = read('../src/pages/MembersPage.jsx');
const memberItem = read('../src/components/members/MemberItem.jsx');
const membersList = read('../src/components/members/MembersList.jsx');
const profileHeaderActions = read('../src/components/profile/preview/ProfileHeaderActions.jsx');
const dashboardHeader = read('../src/components/profile/dashboard/ProfileDashboardHeader.jsx');
const recentVisits = read('../src/components/admin/RecentVisitsTable.jsx');
const visitsTab = read('../src/components/admin/VisitsTab.jsx');
const unsaved = read('../src/components/common/UnsavedChangesButton.jsx');

let failures = 0;
const check = (label, ok) => {
  if (!ok) {
    failures += 1;
    console.error(`FAIL ${label}`);
  }
};

check('outlined variant uses the forum-view-back tokens', /\.ui-btn--outlined \{\s*background-color: transparent;\s*border-color: var\(--secondary-color\);\s*color: var\(--secondary-color\);\s*\}/.test(uiCss));
check('outlined hover fills with the secondary colour', /\.ui-btn--outlined:hover:not\(:disabled\)[\s\S]{0,200}background-color: var\(--secondary-color\)/.test(uiCss));

// H1: the detail back button lives in the shared editor now.
check('DesignCardEditor back button is outlined', /ui-btn--outlined"[^>]*onClick=\{handleCloseDetail\}/.test(cardEditor));
check('DesignsTab import button is outlined', /ui-btn--outlined"[^>]*onClick=\{\(\) => importInputRef/.test(designsTab));
// H1: the try-row (Preview / Set as my theme / Set as forum default)
// lives in the shared editor now; the tab keeps its import button.
check('DesignCardEditor try-row buttons are outlined', cardEditor.includes('onClick={() => handlePreview(editingTarget.id)}') && cardEditor.includes('onClick={handleSetAsMyTheme}') && cardEditor.includes('onClick={handleSetAsForumDefault}') && cardEditor.split('ui-btn--outlined').length - 1 >= 5 && designsTab.includes('onClick={() => importInputRef'));
check('member card view-profile is outlined', memberItem.includes('className="ui-btn ui-btn--outlined"'));
// M1 extraction: the empty-state button lives in MembersList now. Keep the
// same two-link contract — the page supplies handleResetFilters, and the
// list binds that callback to the outlined reset button.
check('members reset-filters is outlined', membersPage.includes('onResetFilters={handleResetFilters}') && membersList.includes('onClick={onResetFilters}') && membersList.includes('ui-btn--outlined'));
check('profile header actions are outlined', profileHeaderActions.split('ui-btn--outlined').length - 1 >= 2);
check('dashboard header back is outlined', dashboardHeader.includes('ui-btn--outlined'));
check('visits filter pills are outlined', recentVisits.includes('ui-btn--outlined') && visitsTab.includes('ui-btn--outlined'));
check('unsaved-changes discard is outlined', unsaved.includes('ui-btn--outlined unsaved-changes-btn'));

if (failures) {
  console.error(`outlined-buttons check FAILED (${failures})`);
  process.exit(1);
}
console.log('outlined-buttons OK - forum-view-back variant defined and applied to page-standing buttons');

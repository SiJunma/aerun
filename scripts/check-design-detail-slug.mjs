import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The open design detail carries its own slug in the address bar, like the
// admin tabs (?tab=, ?sub=): ?design=<id|key> written on open and removed on
// close/save, both as history steps (push, like a tab switch), and a direct link with the param
// opens the same card on any of the three design surfaces (resolved against
// BOTH lists through the existing full-record open path).
//
// Run: node scripts/check-design-detail-slug.mjs
const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const designsTab = read('../src/components/admin/DesignsTab.jsx');

let failures = 0;
const check = (label, ok) => {
  if (!ok) {
    failures += 1;
    console.error(`FAIL ${label}`);
  }
};

check('DesignsTab reads/writes the design param via useAdminTabRoute', designsTab.includes("useAdminTabRoute") && designsTab.includes("searchParams.get('design')") && designsTab.includes("navigateAdminParams({ design: identity || null })"));
// H1: the ternary moved into the tab's slim handleOpenDetail (same
// meaning: default key / custom id, null clears on create).
check('opening a card writes its identity into the URL', designsTab.includes("setDesignParam(target ? (target.kind === 'default' ? target.key : target.id) : null)"));
check('closing and saving clear the param', designsTab.split('setDesignParam(null)').length - 1 >= 2);
check('direct link opens the param card from both lists', designsTab.includes('if (!designParam) return;') && designsTab.includes("designs?.find((d) => d.id === designParam)") && designsTab.includes("defaultDesigns?.find((d) => d.key === designParam"));

if (failures) {
  console.error(`design-detail-slug check FAILED (${failures})`);
  process.exit(1);
}
console.log('design-detail-slug OK - ?design=<id|key> in the address bar, direct links open the card');

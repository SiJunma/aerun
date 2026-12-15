// Sprint 3 contract: the search client module normalizes params and
// builds the query string the server expects; empty values never travel.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

const api = read('src/api/search.js');

// Exports exist and the route matches the server registration.
must(api.includes('export async function searchForum'), 'search.js must export searchForum');
must(api.includes('export function normalizeSearchParams'), 'search.js must export normalizeSearchParams');
must(api.includes('export function buildSearchQueryString'), 'search.js must export buildSearchQueryString');
must(api.includes('/api/aerun/search'), 'search.js must call /api/aerun/search');
must(read('backend/internal/platform/pocketbase/run.go').includes('"/search"'), 'run.go must register the /search route');

// Normalization rules pinned by the plan: enum fallbacks, page/limit clamps.
for (const needle of ["'both'", "'content'", "'title'", "'created'", "'relevance'", "'posts'", "'topics'"]) {
  must(api.includes(needle), `search.js is missing the enum value ${needle}`);
}
must(api.includes('Math.min(50'), 'limit must clamp to 50');
must(api.includes('exact_author'), 'exact_author must be normalized');

// Empty params are omitted from the query string (shareable URLs).
must(api.includes("qs.set('q'"), 'q must be set conditionally');
must(api.includes("if (p.q)"), 'empty q must not be sent');

if (failures.length > 0) {
  console.error(`search api contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  search api contract: route, normalization, clamps, empty omission');

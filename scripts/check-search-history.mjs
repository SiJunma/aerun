// Sprint 3 contract: history keeps at most five entries, newest first,
// deduplicates on the query identity tuple, and survives broken storage.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

const util = read('src/utils/searchHistory.js');

must(util.includes("SEARCH_HISTORY_KEY = 'aerun_search_history'"), 'history key must be aerun_search_history');
must(util.includes('MAX_HISTORY_ITEMS = 5'), 'history cap must be 5');
must(util.includes('getSearchHistory'), 'getSearchHistory missing');
must(util.includes('saveSearchHistory'), 'saveSearchHistory missing');
must(util.includes('removeSearchHistoryItem'), 'removeSearchHistoryItem missing');
must(util.includes('clearSearchHistory'), 'clearSearchHistory missing');

// FIFO eviction and dedup are structural, visible in the source contract.
must(/slice\(0,\s*MAX_HISTORY_ITEMS\)/.test(util), 'save must slice to the cap');
must(util.includes('identityOf'), 'dedup must key on the identity tuple');
must(util.includes('catch'), 'storage access must be defensive');

// Behavioural probe against an in-memory storage stub.
const store = new Map();
const storage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, v),
  removeItem: (k) => store.delete(k),
};

// Dynamic import of the ESM util with the stub injected.
const mod = await import(`file://${join(root, 'src/utils/searchHistory.js')}`);
for (let i = 1; i <= 7; i += 1) {
  mod.saveSearchHistory({ q: `word${i}` }, storage);
}
let history = mod.getSearchHistory(storage);
must(history.length === 5, `history must cap at 5, got ${history.length}`);
must(history[0].q === 'word7' && history[4].q === 'word3', 'eviction must be FIFO (oldest out)');

// Duplicate identity replaces instead of stacking; sort is not identity.
mod.saveSearchHistory({ q: 'word5', sort: 'relevance' }, storage);
history = mod.getSearchHistory(storage);
must(history.length === 5, 'duplicate must not grow the list');
must(history[0].q === 'word5' && history[0].sort === 'relevance', 'duplicate must move to front with new sort');

// Indexed removal + clear.
mod.removeSearchHistoryItem(0, storage);
history = mod.getSearchHistory(storage);
must(history.length === 4 && history[0].q !== 'word5', 'indexed removal must drop the entry');
mod.clearSearchHistory(storage);
must(mod.getSearchHistory(storage).length === 0, 'clear must empty the history');

// Corrupt JSON degrades to empty, never throws.
store.set('aerun_search_history', '{not json');
must(mod.getSearchHistory(storage).length === 0, 'corrupt JSON must read as empty');

if (failures.length > 0) {
  console.error(`search history contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  search history contract: cap 5, FIFO, dedup, indexed removal, corrupt-safe');

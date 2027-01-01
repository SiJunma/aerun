// Regression test: subscribeToAllCategories handed its callback a PROMISE
// instead of the resolved array.
//
// Adding a reconnect refetch rewrote the loader as:
//
//     const load = () => { if (!isSubscribed) return; callback(fetchSecuredCategories()); }
//
// dropping the `.then`. fetchSecuredCategories is async, so `categories` in
// AdminPage became a Promise and `categories.filter(...)` threw
// "categories.filter is not a function" on every render. The admin board went
// blank on F5 and React unmounted the whole tree — with no build error, no lint
// error and no failing test. This is the same class as check-dm-cache-constants:
// the module still compiles, it only throws when something actually calls it.
//
// So this executes the real module in a vm context with stubbed dependencies and
// asserts the shape the consumer receives. Static reading would not have caught
// it either — the original line was syntactically perfect.
//
// Run: node scripts/check-category-subscriber-shape.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { PERMISSIONS } from '../src/constants/permissions.js';

const src = fs.readFileSync(new URL('../src/api/categories.js', import.meta.url), 'utf8');

// Drop the ESM imports and `export` keywords so the body can run as a script in a
// plain vm context. Both dependencies are supplied as sandbox stubs below.
const body = src
  .replace(/^import[^;]+;$/gm, '')
  .replace(/^export\s+/gm, '');

const CATEGORY_FIXTURES = [
  { id: 'cat1', name: 'General', slug: 'general', description: 'General discussion', group_id: 'grp1', sort_order: 0, allowed_roles: [] },
];

const store = new Map();
const sandbox = {
  console,
  // sendApi is the only transport these readers need. It answers the shape the
  // real endpoint returns.
  sendApi: async (url) => {
    if (url.endsWith('/categories')) return { items: CATEGORY_FIXTURES };
    if (url.endsWith('/category-groups')) return { items: [] };
    throw new Error(`unexpected url in test: ${url}`);
  },
  subscribeToRefetch: () => () => {},
  // makeStorageKey is imported by categories.js and used at module top level
  // (CAT_GROUPS_CACHE_KEY), but the import lines are stripped above, so it
  // needs a stub like the other imports. Mirrors src/utils/storageScope.js
  // with a fixed scope — the exact value does not matter here, only that the
  // key is stable within one run (it is just a localStorage key).
  makeStorageKey: (prefix, uid = null) => `aerun_test_${prefix}${uid == null ? '' : `_${String(uid)}`}`,
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  window: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} },
  Date,
  JSON,
  Number,
  Array,
  Set,
  String,
  Promise,
  Object,
  PERMISSIONS,
};

const ctx = vm.createContext(sandbox);
// `const` bindings stay lexical in a vm script — they do NOT become properties of
// the context object — so the entry points are re-exported explicitly.
vm.runInContext(
  `${body}
   globalThis.__subscribeAllCategories = subscribeToAllCategories;
   globalThis.__subscribeCategoryGroups = subscribeToCategoryGroups;`,
  ctx
);

// ── subscribeToAllCategories must yield a plain array ──────────────────────────
const received = [];
ctx.__subscribeAllCategories((cats) => received.push(cats));

await new Promise((r) => setImmediate(r));

assert.equal(received.length, 1, 'the subscriber must call back exactly once on mount');
assert.ok(
  Array.isArray(received[0]),
  `the callback must receive an array, got ${Object.prototype.toString.call(received[0])} — a promise here breaks every .filter() consumer`
);
assert.equal(received[0].length, 1, 'the fetched categories must survive to the consumer');
assert.equal(received[0][0].slug, 'general', 'the mapped record must reach the consumer');

// ── and the group reader must not regress the same way ────────────────────────
const groups = [];
ctx.__subscribeCategoryGroups((g) => groups.push(g));
await new Promise((r) => setImmediate(r));

assert.equal(groups.length, 1, 'the group subscriber must call back exactly once on mount');
assert.ok(
  Array.isArray(groups[0]),
  `the group callback must receive an array, got ${Object.prototype.toString.call(groups[0])}`
);

console.log('category subscriber shape OK — callbacks receive arrays, not promises');
// Exercise the actual normalizers, cache and command builders in the same VM.
for (const key of ['CREATE_TOPIC', 'POST_REPLY', 'USE_MASKS', 'USE_DICE']) assert.equal(PERMISSIONS[key], key.toLowerCase());
const samples = name => JSON.parse(fs.readFileSync(new URL(
  '../backend/internal/platform/pocketbase/testdata/contracts/' + name + '.json', import.meta.url)));
const plain = value => JSON.parse(JSON.stringify(value));
const calls = [];
const restores = new Set();
const flush = () => new Promise(resolve => setImmediate(resolve));
let variant = 'guest';
sandbox.subscribeToRefetch = fn => { restores.add(fn); return () => restores.delete(fn); };
sandbox.sendApi = async (url, { method = 'GET', body } = {}) => {
  calls.push([method, url, plain(body ?? null)]);
  const name = url.slice('/api/aerun/'.length).replace('/', '-').replace('forum-stats', 'forum-totals');
  if (method === 'POST') return samples(name === 'categories' ? 'category-create' : 'group-create').root.reply;
  if (method === 'PATCH') return { id: 'g' };
  if (name === 'admin-categories' && variant === 'guest') throw samples(name).guest.reply;
  return (samples(name)[variant] ?? samples(name).guest).reply;
};
store.clear();
const api = vm.runInContext('({ subscribeToCategories, subscribeToForumIndex, createForumStateReader, addCategory, addCategoryGroup, updateCategoryGroup })', ctx);
const state = [];
const stopPublic = api.subscribeToCategories(rows => state.push(rows));
const stopGroups = ctx.__subscribeCategoryGroups(rows => state.push(rows));
const stopIndex = api.subscribeToForumIndex(data => state.push(data));
await flush();
assert.deepEqual(calls.map(c => c[1]), ['/api/aerun/categories', '/api/aerun/category-groups', '/api/aerun/forum-index']);
const [category] = state[0];
assert.deepEqual(plain(category.title), { en: 'Guest', ru: 'Гости' });
assert.equal(category.description.ru, 'Текст');
assert.equal(category.show_special_settings, true);
assert.equal(category.posts_count, 0);
assert.ok(!('last_post_topic_id' in category));
assert.equal(state[1][0].title.ru, 'Раздел');
assert.ok(!('unread' in state[2].categories[0]));
assert.equal(state[2].categories[0].last_post_author_ref.display_name, 'Visitor');
variant = 'member';
await Promise.all([...restores].map(fn => fn()));
assert.equal(calls.length, 4); // groups cached, public read is one-shot
assert.equal(state.at(-1).categories[0].unread, true);
stopIndex(); stopGroups(); stopPublic();
assert.equal(restores.size, 0);
sandbox.console = { error() {} };
const admin = [];
const stopAdmin = ctx.__subscribeAllCategories(rows => admin.push(...rows));
await flush();
assert.equal(admin.length, 0);
variant = 'root';
await Promise.all([...restores].map(fn => fn()));
assert.deepEqual(plain(admin[0].permissions.view_forum), ['guest', 'player']);
assert.equal(admin[0].permissions.use_masks, undefined);
assert.deepEqual(plain(admin[0].permissions.use_dice), []);
assert.equal(await api.addCategory(admin[0]), 'c');
assert.equal(await api.addCategoryGroup(state[1][0]), 'g');
assert.deepEqual(calls.slice(-2).map(c => c.slice(0, 3)), [
  ['POST', '/api/aerun/categories', samples('category-create').root.body],
  ['POST', '/api/aerun/category-groups', samples('group-create').root.body],
]);
stopAdmin();
for (const [order, expected] of [[0, 0], [-3, -3], [3.7, 3], ['12x', 12], ['', null], [null, null]]) {
  await api.updateCategoryGroup('g', { order });
  assert.deepEqual(calls.at(-1).slice(0, 3), ['PATCH', '/api/aerun/category-groups/g', { sort_order: expected }]);
}
const updates = [];
await api.createForumStateReader(part => updates.push(part))();
await flush();
assert.deepEqual(plain(updates.find(part => part.stats).stats), samples('forum-totals').guest.reply.stats);

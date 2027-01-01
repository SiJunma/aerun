import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { describe, it, mock } from 'node:test';

// The realtime hub: ONE SDK subscription for the whole app.
//
// Before the hub, every subscribeToRealtimeSignals call opened its own SDK
// subscription — one POST /api/realtime registration and one 5-second
// connection watcher each, per call site, on every page. The hub multiplexes
// the callers over one subscription and closes it when the last caller leaves.
//
// These are behavioural tests against a stubbed `pb`, because the failure
// modes are ordering ones (two members joining in the same tick, a caller
// leaving while the subscription is still negotiating, a token rotating under
// live membership) that a regex gate cannot see.
//
// Run: node --test --experimental-test-module-mocks --test-force-exit scripts/test-realtime-hub.mjs

let subscribeCalls = 0;
let unsubscribeCalls = 0;
let topicArgs = [];
let eventCallbacks = [];
// NOT reset between cases: the hub registers its auth watcher once, at module
// scope, and that registration outlives every reset().
let authChangeCallbacks = [];
let pendingResolve = null;
let deferred = false;
// Mutable stub state the tests drive: the token the hub reads, and whether the
// next subscribe() handshake must fail.
let stubToken = 'token-1';
let stubSubscribeRejects = false;

let connected = true;
let roomCalls = [];
const apiCalls = [];
let apiResponse;
const makePbStub = () => ({
  authStore: {
    get record() { return stubToken ? { id: 'me' } : null; },
    get token() { return stubToken; },
    onChange: (cb) => {
      authChangeCallbacks.push(cb);
      return () => {
        authChangeCallbacks = authChangeCallbacks.filter((x) => x !== cb);
      };
    }
  },
  realtime: {
    get isConnected() { return connected; },
    unsubscribe: async () => {},
    subscribe: async (name, fire) => {
      const channel = { name, fire, closed: false };
      roomCalls.push(channel);
      return () => { channel.closed = true; };
    },
  },
  collection: () => ({
    subscribe: (topic, cb) => {
      subscribeCalls += 1;
      topicArgs.push(topic);
      eventCallbacks.push(cb);
      if (stubSubscribeRejects) {
        return Promise.reject(new Error('subscription refused by test'));
      }
      if (deferred) {
        return new Promise((resolve) => { pendingResolve = resolve; });
      }
      return Promise.resolve(() => { unsubscribeCalls += 1; });
    }
  })
});

mock.module('../src/api/pocketbase.js', { namedExports: { pb: makePbStub(), pbUrl: '', sendApi: async (url, options) => {
  apiCalls.push(url);
  if (apiResponse) return apiResponse(url, options);
  return { items: [], topic_id: 't1' };
} } });

mock.module('../src/utils/telemetrySession.js', { namedExports: { getOrCreateSessionId: () => null } });
// The mocked PocketBase module also supplies the viewer for account-scoped polls.
const { setPollViewerSource } = await import('../src/api/shared-poll.js');
const member = { id: 'me' };
const guestViewer = { id: '' };
setPollViewerSource(() => stubToken ? member : guestViewer);
const { createForumStateReader } = await import('../src/api/categories.js');
const { subscribeToForumStateUpdates, subscribeToTopicStats, subscribeToTopicPageUpdates, subscribeToTopics } = await import('../src/api/forum.js');
const { subscribeToRealtimeSignals, canReceiveSignals } = await import('../src/api/realtime-signals.js');

const { startConversationWithMessage, subscribeToDmList, subscribeToDmMessages, subscribeToUnreadCounts, subscribeToPeerCard } = await import('../src/api/dms.js');
const { subscribeToEffectivePermissions } = await import('../src/api/auth-resources.js');

// Resolve the same extensionless imports as Vite, only in these adapters.
const extensions = registerHooks({
  resolve(specifier, context, next) {
    if (/\/api\/rtdb-(notifications|presence)\.js$/.test(context.parentURL) && specifier.startsWith('.') && !specifier.endsWith('.js')) {
      return next(specifier + '.js', context);
    }
    return next(specifier, context);
  },
});
const { subscribeToUserNotifications, subscribeToTopicNotifications } = await import('../src/api/rtdb-notifications.js');
const { subscribeToOnlineUsers, subscribeToActiveGuestsRtdb, subscribeToStatus,
  initRtdbPresence, initRtdbGuestPresence, setLastActivityAt, updateRtdbActiveCharacter, setRtdbOnline } = await import('../src/api/rtdb-presence.js');
extensions.deregister();

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const reset = () => {
  connected = true;
  roomCalls = [];
  apiCalls.length = 0;
  apiResponse = null;
  subscribeCalls = 0;
  unsubscribeCalls = 0;
  topicArgs = [];
  eventCallbacks = [];
  pendingResolve = null;
  deferred = false;
  stubToken = 'token-1';
  stubSubscribeRejects = false;
  // authChangeCallbacks is deliberately NOT cleared: the hub registers its
  // watcher once at module scope, so wiping the array would orphan the only
  // handler the tests can drive.
};

// === CASES ===
describe('realtime hub', () => {
  it('opens exactly ONE SDK subscription for two members joining in the same tick', async () => {
    reset();
    const events = [];
    const states1 = [];
    const states2 = [];
    const unsub1 = subscribeToRealtimeSignals((t) => events.push(`1:${t}`), null, (c) => states1.push(c));
    const unsub2 = subscribeToRealtimeSignals((t) => events.push(`2:${t}`), null, (c) => states2.push(c));
    try {
      await flush();

      assert.equal(subscribeCalls, 1, 'two members must share one SDK subscription');
      assert.deepEqual(topicArgs, ['*']);
      // BOTH members joined before the handshake settled, so the settled
      // transition reaches both — the hub broadcasts to everyone present when
      // its subscription resolves. Missing a member would strand its UI on
      // the polling fallback while the stream is perfectly healthy.
      assert.deepEqual(states1, [true], 'the first member learns the connection came up');
      assert.deepEqual(states2, [true], 'the second member learns it too — it joined before the settle');

      eventCallbacks[0]({ action: 'create', record: { topic: 'forum.category', entity_id: 'e1' } });
      assert.deepEqual(events, ['1:forum.category', '2:forum.category'], 'a signal reaches every member');
    } finally {
      // Cleanup runs even when an assertion above fails: a member left in the
      // hub poisons every later test (the watcher keeps the process alive and
      // the leftover membership prevents the last-departure close).
      unsub1();
      unsub2();
    }
    await flush();
    assert.equal(unsubscribeCalls, 1, 'the last departure closes the SDK subscription');
    assert.equal(subscribeCalls, 1, 'no re-subscribe on the way out');
  });

  it('a late joiner into an established hub learns the state immediately', async () => {
    reset();
    const states1 = [];
    const states2 = [];
    const unsub1 = subscribeToRealtimeSignals(null, null, (c) => states1.push(c));
    try {
      await flush();
      assert.deepEqual(states1, [true]);

      const unsub2 = subscribeToRealtimeSignals(null, null, (c) => states2.push(c));
      try {
        assert.deepEqual(states2, [true], 'the hub already knows it is connected — say so at join time');
      } finally {
        unsub2();
      }
    } finally {
      unsub1();
    }
    await flush();
    assert.equal(unsubscribeCalls, 1);
  });

  it('deduplicates a subscription that is still negotiating', async () => {
    reset();
    deferred = true;
    const unsub1 = subscribeToRealtimeSignals(null, null, null);
    const unsub2 = subscribeToRealtimeSignals(null, null, null);
    try {
      await flush();
      assert.equal(subscribeCalls, 1, 'a pending handshake must not start a second subscription');

      // The callers leave while the handshake is still pending; when the
      // subscription finally settles, the hub must close it instead of adopting
      // it for nobody.
      unsub1();
      unsub2();
      await flush();
      assert.equal(unsubscribeCalls, 0, 'nothing to close yet — the handle does not exist');
      pendingResolve(() => { unsubscribeCalls += 1; });
      await flush();
      assert.equal(unsubscribeCalls, 1, 'a subscription that settles after the last departure is closed');
      assert.equal(subscribeCalls, 1);
    } finally {
      unsub1();
      unsub2();
    }
  });

  it('rebuilds the stream when the auth token rotates under live membership', async () => {
    reset();
    const unsub1 = subscribeToRealtimeSignals(null, null, null);
    try {
      await flush();
      assert.equal(subscribeCalls, 1);

      // Same token twice (a profile save writes the record back) — no rebuild.
      authChangeCallbacks.forEach((cb) => cb());
      await flush();
      assert.equal(subscribeCalls, 1, 'an onChange without a token change must not rebuild');

      // A real token change under live membership — rebuild.
      assert.equal(authChangeCallbacks.length, 1, 'exactly one auth watcher is registered');
      stubToken = 'token-2';
      authChangeCallbacks[0]();
      await flush();
      assert.equal(subscribeCalls, 2, 'the stale stream is replaced');
      assert.equal(unsubscribeCalls, 1, 'the old subscription is closed, not leaked');
    } finally {
      unsub1();
    }
    await flush();
    assert.equal(unsubscribeCalls, 2, 'the rebuilt stream closes with its last member');
  });

  it('a failed handshake reports dead once, closes the hub, and a fresh join retries', async () => {
    reset();
    stubSubscribeRejects = true;
    const dead1 = [];
    const states1 = [];
    const unsub1 = subscribeToRealtimeSignals(null, () => dead1.push('dead'), (c) => states1.push(c));
    try {
      await flush();
      await flush();

      assert.deepEqual(dead1, ['dead'], 'a subscription that cannot be established is dead');
      assert.deepEqual(states1, [], 'a failed handshake must not report connected');
    } finally {
      unsub1();
    }
    // The failure closed the hub, so there are no members and no pending
    // subscription. A fresh member must OPEN A NEW subscription — a join into
    // a dead hub retries the transport instead of inheriting the corpse.
    const unsub2 = subscribeToRealtimeSignals(null, () => dead1.push('dead2'), null);
    try {
      await flush();
      await flush();
      assert.equal(subscribeCalls, 2, 'a join after a failed handshake must retry the subscription');
      assert.deepEqual(dead1, ['dead', 'dead2'], 'the retry that fails again is dead for its own member');
    } finally {
      unsub2();
    }
    await flush();
    assert.equal(unsubscribeCalls, 0, 'nothing ever opened, so nothing leaks on the way out');
    assert.equal(subscribeCalls, 2);
  });
});

assert.equal(typeof canReceiveSignals(), 'boolean', 'canReceiveSignals stays exported');
console.log('OK  realtime hub: one subscription, shared state, token rebuild, pending dedup, dead retry');

// Drive the real forum resources and the actual 5s hub watcher with a virtual
// clock. A test of the connected flag alone would miss a leftover GET timer.
const fixture = (name) => JSON.parse(readFileSync(new URL(
  '../backend/internal/platform/pocketbase/testdata/contracts/' + name + '.json', import.meta.url
)));
const frames = fixture('realtime-collection');
const settle = () => new Promise((resolve) => setImmediate(resolve));

it('runs one reader per topic, filters id/kind and only polls after a real drop', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  let pages = 0;
  const stats = () => apiCalls.filter((url) => url.endsWith('/stats')).length;
  const lists = () => apiCalls.filter((url) => url.includes('category_id=')).length;
  const offStats = subscribeToTopicStats('t1', () => {});
  const offPage = subscribeToTopicPageUpdates('t1', async () => { pages++; });
  const offList = subscribeToTopics('c1', () => {});
  const tick = async (ms) => { t.mock.timers.tick(ms); await settle(); };
  try {
    await settle();
    await tick(1000);
    assert.equal(roomCalls.length, 1);
    const room = roomCalls[0];
    assert.equal(room.name, 'aerun.topic.t1');
    const before = [stats(), pages, lists()];
    const emit = (topic, entity_id) => eventCallbacks[0]({ action: 'create', record: { topic, entity_id } });
    for (const kind of ['dm.post', 'dm.read', 'presence.update', 'presence.heartbeat-keepalive']) emit(kind, 't1');
    emit('forum.category', 'other');
    eventCallbacks[0](frames.private.reply); // right category, wrong account
    room.fire({ topic: 'topic.reaction', entity_id: 'other' });
    await tick(31000);
    assert.deepEqual([stats(), pages, lists()], before, 'healthy stream has no polling or unrelated reads');
    room.fire(fixture('realtime-topic').reader.reply);
    room.fire({ topic: 'topic.reaction', entity_id: 't1' });
    room.fire({ topic: 'topic.reputation', entity_id: 't1' });
    const { record } = frames.private.reply;
    eventCallbacks[0]({ ...frames.private.reply, record: { ...record, audience_id: 'me' } });
    await tick(300);
    assert.deepEqual([stats(), pages, lists()], before.map((x) => x + 1));
    connected = false;
    await tick(5000);
    await tick(300);
    const down = [stats(), pages, lists()];
    await tick(15000);
    assert.deepEqual([stats(), pages, lists()], down.map((x) => x + 1), 'all three timers resume after delivery');
    connected = true;
    await tick(5000);
    await tick(300);
    const recovered = [stats(), pages, lists()];
    await tick(31000);
    assert.deepEqual([stats(), pages, lists()], recovered);
    assert.equal(roomCalls.length, 2);
    assert.equal(room.closed, true);
  } finally {
    offStats();
    offPage();
    offList();
  }
  assert.ok(roomCalls.every((room) => room.closed));
});

it('a guest polls, login switches the same resources to SSE, logout closes the reader', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  stubToken = '';
  const tick = async (ms) => { t.mock.timers.tick(ms); await settle(); };
  let pages = 0;
  const off = subscribeToTopicPageUpdates('t2', async () => { pages++; });
  try {
    await tick(15000);
    assert.deepEqual([subscribeCalls, roomCalls.length, pages], [0, 0, 1]);
    stubToken = 'new-token';
    authChangeCallbacks[0]();
    await settle();
    await tick(300);
    const live = pages;
    await tick(30000);
    assert.deepEqual([subscribeCalls, roomCalls.length, pages], [1, 1, live]);
    stubToken = '';
    authChangeCallbacks[0]();
    await tick(300);
    const fallback = pages;
    await tick(15000);
    assert.equal(pages, fallback + 1);
    assert.equal(roomCalls[0].closed, true);
    assert.equal(subscribeCalls, 1);
  } finally {
    off();
  }
});

it('recovers a failed handshake without waiting for another subscriber', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  stubSubscribeRejects = true;
  const states = [];
  const off = subscribeToRealtimeSignals(null, () => states.push(false), (ready) => states.push(ready));
  try {
    await settle();
    stubSubscribeRejects = false;
    t.mock.timers.tick(2000);
    await settle();
    assert.equal(subscribeCalls, 2);
    assert.deepEqual(states, [false, true]);
  } finally {
    off();
  }
});

it('forum totals use a one-minute fallback and stop ticking when SSE is live', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  const tick = async (ms) => { t.mock.timers.tick(ms); await settle(); };
  stubToken = '';
  let reads = 0;
  const off = subscribeToForumStateUpdates(async () => { reads++; });
  try {
    await tick(59999);
    assert.deepEqual([subscribeCalls, reads], [0, 0]);
    await tick(1);
    assert.equal(reads, 1);
    stubToken = 'live';
    authChangeCallbacks[0]();
    await settle();
    await tick(300);
    const live = reads;
    const emit = (topic) => eventCallbacks[0]({ action: 'create', record: { topic } });
    emit('dm.post');
    emit('presence.heartbeat-keepalive');
    await tick(61000);
    assert.equal(reads, live);
    emit('forum.category');
    emit('presence.update');
    await tick(250);
    assert.equal(reads, live + 1);
    connected = false;
    await tick(5000);
    await tick(300);
    const down = reads;
    await tick(60000);
    assert.equal(reads, down + 1);
  } finally {
    off();
  }
});

// No reader channel on the home page. A global count can be slow on a
// large forum, and repeated signals must not reset the index deadline.
it('refreshes the home last-post row within one coalescing window even with stalled stats', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  const tick = async (ms) => { t.mock.timers.tick(ms); await settle(); };
  const first = { id: 'c1', name: 'Board', last_post_topic_id: 'earlier', posts_count: 2, unread: false };
  let row = first;
  let releaseStats;
  const stats = new Promise((resolve) => { releaseStats = resolve; });
  let releaseIndex;
  let pause = false;
  apiResponse = (url) => {
    if (url === '/api/aerun/forum-stats') return stats;
    assert.equal(url, '/api/aerun/forum-index');
    const result = { items: [row], groups: [] };
    if (pause) return new Promise((resolve) => { releaseIndex = () => resolve(result); });
    return result;
  };
  const state = {};
  const refresh = createForumStateReader((data) => Object.assign(state, data));
  const off = subscribeToForumStateUpdates(refresh);
  try {
    await refresh();
    await settle();
    assert.equal(state.categories[0].last_post_topic_id, 'earlier');
    assert.equal(roomCalls.length, 0);
    const emit = () => eventCallbacks[0]({ action: 'create', record: { topic: 'forum.category', entity_id: 'c1' } });
    row = {
      ...first, last_post_topic_id: 'active', last_post_topic_title: 'Updated topic',
      last_post_author_ref: { user_id: 'someone', display_name: 'Writer' },
      last_post_at: '2026-12-28 18:15:00.000Z', posts_count: 3, unread: true,
    };
    emit();
    await tick(200);
    emit();
    await tick(50);
    const cat = state.categories[0];
    for (const key of Object.keys(row).filter((key) => key.startsWith('last_post_') || key === 'posts_count' || key === 'unread')) {
      assert.deepEqual(cat[key], row[key], key);
    }
    assert.equal(state.stats, undefined);
    assert.equal(apiCalls.filter((url) => url.endsWith('/forum-index')).length, 2);
    assert.equal(apiCalls.filter((url) => url.endsWith('/forum-stats')).length, 1);

    // One more reply arrives after the server took its snapshot, before
    // that response lands. Reconcile even if no further event ever arrives.
    pause = true;
    emit();
    await tick(250);
    row = { ...row, posts_count: 4, last_post_author_ref: { display_name: 'Next writer' } };
    emit();
    await tick(250);
    pause = false;
    releaseIndex();
    await settle();
    assert.equal(state.categories[0].posts_count, 4);
    assert.equal(state.categories[0].last_post_author_ref.display_name, 'Next writer');
    releaseStats({ stats: { totalPosts: 40 } });
    await settle();
    assert.equal(state.stats.totalPosts, 40);
    assert.equal(state.categories[0].posts_count, 4);
  } finally {
    off();
    apiResponse = null;
  }
});

it('private keepalives keep the idle stream live without any fallback reads', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  const off = subscribeToDmList('me', () => {});
  const tick = async (ms) => { t.mock.timers.tick(ms); await settle(); };
  try {
    await settle();
    await tick(1000);
    const initial = apiCalls.length;
    assert.ok(initial > 0);
    for (let i = 0; i < 8; i++) {
      await tick(25000);
      eventCallbacks[0](frames.keepalive.reply);
    }
    assert.equal(subscribeCalls, 1);
    assert.equal(unsubscribeCalls, 0);
    assert.equal(apiCalls.length, initial);
    // Positive control: a silent socket still trips the watchdog.
    await tick(100000);
    await tick(10000);
    assert.ok(apiCalls.length > initial);
  } finally {
    off();
  }
});

it('filters DMs by recipient, conversation and mutation, polling only the peer card', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  const tick = async (ms) => { t.mock.timers.tick(ms); await settle(); };
  const stops = [
    subscribeToDmList('me', () => {}),
    subscribeToUnreadCounts('me', () => {}),
    subscribeToDmMessages('current', 15, () => {}),
    subscribeToPeerCard('peer', () => {}),
  ];
  const list = '/api/aerun/dms';
  const counts = '/api/aerun/me/unread-counts';
  const messages = list + '/current/messages?limit=15';
  const card = '/api/aerun/peers/peer';
  const emit = (topic, entity_id, audience_id = 'me') =>
    eventCallbacks[0]({ action: 'create', record: { topic, entity_id, audience_id } });
  const expectReads = async (...expected) => {
    await tick(500);
    assert.deepEqual(apiCalls.splice(0).sort(), expected.sort());
  };
  try {
    await settle();
    await tick(1000);
    for (const url of [list, counts, messages, card]) assert.ok(apiCalls.includes(url));
    apiCalls.length = 0;
    emit('presence.update', 'peer', '*');
    emit('dm.post', 'current', 'other');
    emit('dm.read', 'current', 'other');
    await expectReads();
    emit('dm.post', 'another');
    await expectReads(list, counts);
    emit('dm.read', 'current');
    await expectReads(list, counts);
    emit('dm.post', 'current');
    await expectReads(list, counts, messages);
    emit('notification.new', 'current');
    await expectReads(counts);
    await tick(60000);
    emit('presence.heartbeat-keepalive');
    await tick(60000);
    assert.deepEqual(apiCalls, [card]);
  } finally {
    stops.forEach((stop) => stop());
  }
});

it('projects /me for guest, assigned player and guest again without leaking extra fields', async (t) => {
  reset();
  const { guest, assigned } = JSON.parse(readFileSync(new URL(
    '../backend/internal/platform/pocketbase/testdata/contracts/me-poll.json', import.meta.url,
  ), 'utf8'));
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  let stop;
  const switchUser = async (uid, response, expected) => {
    stop?.();
    stubToken = uid ? 'member' : '';
    const values = [];
    apiResponse = () => response === null ? null : { ...response, extra: 'not for subscribers' };
    stop = subscribeToEffectivePermissions(uid, (value) => values.push(value));
    // No denial should be delivered while the first read is pending.
    assert.deepEqual(values, []);
    await settle();
    assert.deepEqual(apiCalls.splice(0), ['/api/aerun/me']);
    assert.deepEqual(values, [expected]);
  };
  try {
    await switchUser(null, guest, guest);
    await switchUser('me', assigned, assigned);
    await switchUser(null, guest, guest);
    await switchUser('me', { ...assigned, has_assigned_designs: 'true' },
      { ...assigned, has_assigned_designs: false });
    await switchUser(null, null, {
      permissions: [], role: '', status: '', has_assigned_designs: false,
    });
    stop();
    t.mock.timers.tick(60000);
    await settle();
    assert.deepEqual(apiCalls, []);
  } finally {
    stop?.();
    reset();
  }
});

it('reads /me once for guests and every 30s for members across login and logout', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  let stop;
  const switchUser = async (uid) => {
    stop?.();
    stubToken = uid ? 'member' : '';
    stop = subscribeToEffectivePermissions(uid, () => {});
    await settle();
    assert.deepEqual(apiCalls.splice(0), ['/api/aerun/me']);
  };
  const tick = async (ms) => { t.mock.timers.tick(ms); await settle(); };
  try {
    await switchUser(null);
    await tick(180000);
    assert.deepEqual(apiCalls, []);
    await switchUser('me');
    for (let i = 0; i < 2; i++) {
      await tick(29999);
      assert.deepEqual(apiCalls, []);
      await tick(1);
      assert.deepEqual(apiCalls.splice(0), ['/api/aerun/me']);
    }
    await switchUser(null);
    await tick(180000);
    assert.deepEqual(apiCalls, []);
  } finally {
    stop?.();
  }
});

it('keeps the conversation id, sender and sequence through a DM tombstone', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  const start = fixture('dm-start').member;
  const thread = fixture('dm-thread');
  const list = '/api/aerun/dms';
  const messages = list + '/current/messages?limit=15';
  let page = thread.live.reply;
  let command;
  apiResponse = (url, options) => {
    if (options) { command = { url, ...options }; return start.reply; }
    if (url === list) return fixture('dm-inbox').member.reply;
    if (url === messages) return page;
    if (url === '/api/aerun/me/unread-counts') return fixture('dm-counts').recipient.reply;
    throw new Error(url);
  };
  const result = await startConversationWithMessage(start.body.recipient_ids[0], 'Title', ' Test ', 'dm-contract-create');
  assert.deepEqual(command, { url: list, method: 'POST', body: start.body, headers: { 'Idempotency-Key': 'dm-contract-create' } });
  let inbox, counts, rows, more;
  const stops = [
    subscribeToDmList('me', (items) => { inbox = items; }),
    subscribeToUnreadCounts('me', (value) => { counts = value; }),
    subscribeToDmMessages(result.conversation_id, 15, (items) => { rows = items; }, null, (v) => { more = v; }),
  ];
  try {
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(inbox[0].lastMessage, 'Test');
    assert.equal(inbox[0].lastTimestamp, 'date');
    assert.equal(counts.total, 1);
    assert.equal(more, false);
    assert.deepEqual(rows, [result.message]);
    assert.deepEqual(rows[0], { ...page.items[0], timestamp: 'date', sender_uid: 'me' });
    page = thread.deleted.reply;
    apiCalls.length = 0;
    const emit = (entity_id) => eventCallbacks[0]({ action: 'create', record: { topic: 'dm.post', entity_id, audience_id: 'me' } });
    emit(result.message.id);
    t.mock.timers.tick(500);
    await settle();
    assert.ok(!apiCalls.includes(messages));
    emit(result.conversation_id);
    t.mock.timers.tick(500);
    await settle();
    assert.equal(apiCalls.filter((url) => url === messages).length, 1);
    assert.deepEqual(rows, [{ ...page.items[0], timestamp: 'date', sender_uid: 'me' }]);
    assert.equal('text' in rows[0], false);
  } finally {
    stops.forEach((stop) => stop());
  }
});

it('ignores foreign notification signals across inbox and topic, coalesces its own', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  const { quote, legacy, empty } = fixture('notifications');
  const base = '/api/aerun/me/notifications?';
  const paths = [base + 'limit=100', base + 'unread=true&type=topic&topic_id=t1&limit=100'];
  let inbox, topic, updated = false;
  apiResponse = (url) => updated ? (url === paths[0] ? legacy : empty).reply : quote.reply;
  const stops = [
    subscribeToUserNotifications('me', (items) => { inbox = items; }),
    subscribeToTopicNotifications('me', 't1', (items) => { topic = items; }),
  ];
  const emit = (audience_id, kind) => eventCallbacks[0]({
    action: 'create', record: { topic: kind, entity_id: 'n', audience_id },
  });
  const tick = async () => { t.mock.timers.tick(500); await settle(); };
  try {
    await settle();
    await tick();
    assert.deepEqual(apiCalls.splice(0).sort(), paths);
    assert.deepEqual(inbox, topic);
    assert.deepEqual(inbox[0], {
      id: 'n', recipient_uid: 'me', type: 'post_quoted', title: 'Quote', created_at: 'date',
      read: false, archived: false, payload: { topic_id: 't1', post_id: 'p1' }, sender: quote.reply.items[0].sender,
    });
    updated = true;
    for (const kind of ['notification.new', 'notification.update']) emit('other', kind);
    await tick();
    assert.deepEqual(apiCalls, []);
    for (const kind of ['notification.new', 'notification.update']) emit('me', kind);
    await tick();
    assert.deepEqual(apiCalls.sort(), paths);
    assert.equal(inbox[0].sender, null);
    assert.equal(inbox[0].read, true);
    assert.deepEqual(topic, []);
  } finally {
    stops.forEach((stop) => stop());
  }
});

it('shares status, ignores foreign signals and retains the last click across heartbeat ticks', async (t) => {
  reset();
  const status = fixture('presence-status');
  const beats = fixture('presence-beat');
  const click = beats.member.body.last_active_at;
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: click + 5000 });
  const previous = globalThis.document;
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const writes = [];
  apiResponse = (url, options) => {
    if (options) {
      writes.push({ url, ...options });
      return options.body.guest_id ? beats.guest.reply : beats.member.reply;
    }
    return status.public.reply;
  };
  let online, guests, snapshot;
  const stops = [
    subscribeToOnlineUsers((rows) => { online = rows; }),
    subscribeToActiveGuestsRtdb((rows) => { guests = rows; }),
    subscribeToStatus((value) => { snapshot = value; }),
  ];
  const tick = async (ms) => { t.mock.timers.tick(ms); await settle(); };
  try {
    await settle();
    await tick(500);
    assert.deepEqual(snapshot, status.public.reply);
    assert.equal(online[0].last_seen, click);
    assert.equal(online[0].avatar_url, 'a');
    assert.deepEqual(guests, [{ id: 'guest1234567890', last_seen: click }]);
    const path = '/api/aerun/status';
    assert.ok(apiCalls.length && apiCalls.every((url) => url === path));
    apiCalls.length = 0;
    const emit = (audience_id) => eventCallbacks[0]({ action: 'create', record: {
      topic: 'presence.update', audience_id, entity_id: '',
    } });
    emit('other');
    await tick(500);
    assert.deepEqual(apiCalls, []);
    emit('*');
    await tick(500);
    assert.deepEqual(apiCalls.splice(0), [path]);
    stops.forEach((stop) => stop());
    stops.length = 0;
    for (const { body } of [beats.member, beats.guest]) {
      if (body.guest_id) stubToken = '';
      setLastActivityAt(click);
      const off = body.guest_id ? initRtdbGuestPresence(body.guest_id) : initRtdbPresence('me', null);
      stops.push(off);
      await settle();
      await tick(59999);
      assert.equal(writes.length, 1);
      await tick(1);
      const expected = { url: '/api/aerun/presence/heartbeat', method: 'POST', body };
      assert.deepEqual(writes.splice(0), [expected, expected]);
      stops.pop()();
    }
    assert.deepEqual(apiCalls, Array(4).fill('/api/aerun/presence/heartbeat'));
  } finally {
    stops.forEach((stop) => stop());
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

function presenceSession(t, id) {
  reset();
  let viewer = { id };
  setPollViewerSource(() => viewer);
  const previous = globalThis.document;
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const stops = [];
  t.after(() => {
    stops.forEach((stop) => stop());
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
    setPollViewerSource(() => stubToken ? member : guestViewer);
    reset();
  });
  return { stops, switchTo(next) { viewer = { id: next }; } };
}

const presenceReply = (id) => ({ ok: true, presence: {
  users: [{ id }], guests: [{ id: 'guest-' + id }],
} });

for (const [from, to] of [['A', 'B'], ['B', 'A']]) {
  for (const outcome of ['response', 'error']) {
    it('discards late status ' + outcome + ' after ' + from + ' -> ' + to, async (t) => {
      const { stops, switchTo } = presenceSession(t, from);
      const old = Promise.withResolvers();
      apiResponse = () => old.promise;
      const leave = subscribeToOnlineUsers(() => {});
      await settle();
      leave();
      switchTo(to);
      apiResponse = () => presenceReply(to);
      const users = [], guests = [], errors = [];
      stops.push(subscribeToOnlineUsers((rows) => users.push(rows[0]?.id)),
        subscribeToActiveGuestsRtdb((rows) => guests.push(rows[0]?.id)),
        subscribeToStatus((_, err) => { if (err) errors.push(err); }));
      await settle();
      assert.equal(users.at(-1), to);
      if (outcome === 'error') old.reject(new Error('obsolete'));
      else old.resolve(presenceReply(from));
      await settle();
      assert.equal(users.at(-1), to);
      assert.deepEqual(users, [undefined, to]);
      assert.deepEqual(guests, [undefined, 'guest-' + to]);
      assert.deepEqual(errors, []);
      stops.push(subscribeToOnlineUsers((rows) => assertCache.push(rows[0]?.id)));
      function unused() {}
    });
  }
  it('ignores an outstanding heartbeat after ' + from + ' -> ' + to + ' without cleanup', async (t) => {
    const { stops, switchTo } = presenceSession(t, from);
    const old = Promise.withResolvers();
    apiResponse = (_, options) => options ? old.promise : presenceReply(to);
    stops.push(initRtdbPresence(from, null));
    switchTo(to);
    const users = [], guests = [];
    stops.push(subscribeToOnlineUsers((rows) => users.push(rows[0]?.id)),
      subscribeToActiveGuestsRtdb((rows) => guests.push(rows[0]?.id)));
    await settle();
    old.resolve(presenceReply(from));
    await settle();
    assert.deepEqual(users, [undefined, to]);
    assert.deepEqual(guests, [undefined, 'guest-' + to]);
  });

}

it('clears both lists for a new viewer even when only status health is returned', async (t) => {
  const { stops, switchTo } = presenceSession(t, 'A');
  apiResponse = () => presenceReply('A');
  const users = [], guests = [];
  stops.push(subscribeToOnlineUsers((rows) => users.push(rows[0]?.id)),
    subscribeToActiveGuestsRtdb((rows) => guests.push(rows[0]?.id)));
  await settle();
  switchTo('B');
  apiResponse = () => ({ ok: true, status: 'pass' });
  stops.push(initRtdbPresence('B', null));
  await settle();
  assert.deepEqual(users, [undefined, 'A', undefined]);
  assert.deepEqual(guests, [undefined, 'guest-A', undefined]);
});

it('does not deliver an old beat to a remounted list with the same viewer', async (t) => {
  const { stops } = presenceSession(t, 'A');
  const old = Promise.withResolvers();
  apiResponse = (_, options) => options ? old.promise : presenceReply('current');
  const detach = subscribeToOnlineUsers(() => {});
  stops.push(initRtdbPresence('A', null));
  await settle();
  detach();
  const users = [];
  stops.push(subscribeToOnlineUsers((rows) => users.push(rows[0]?.id)));
  old.resolve(presenceReply('obsolete'));
  await settle();
  assert.deepEqual(users, ['current']);
});

it('drops detached flights even when the same account mounts again', async (t) => {
  const { stops } = presenceSession(t, 'A');
  t.mock.timers.enable({ apis: ['setInterval'] });
  const old = Promise.withResolvers();
  apiResponse = () => old.promise;
  const leave = initRtdbPresence('A', null);
  const wake = setRtdbOnline('A', null);
  leave();
  old.resolve(presenceReply('old'));
  await wake;
  t.mock.timers.tick(60000);
  await settle();
  assert.deepEqual(apiCalls, ['/api/aerun/presence/heartbeat']);
  apiResponse = () => ({ ok: true });
  const users = [];
  stops.push(subscribeToOnlineUsers((rows) => users.push(rows)));
  await settle();
  assert.deepEqual(users, [[]]);
});

it('isolates member and guest heartbeat flights and stale cleanup across sessions', async (t) => {
  const { stops, switchTo } = presenceSession(t, 'A');
  const a = Promise.withResolvers(), guest = Promise.withResolvers();
  const beats = [];
  apiResponse = (_, options) => {
    if (!options) return { ok: true };
    beats.push(options.body);
    if (options.body.guest_id) return guest.promise;
    return beats.length === 1 ? a.promise : presenceReply('B');
  };
  const rows = [];
  stops.push(subscribeToOnlineUsers((list) => rows.push(list[0]?.id)));
  setLastActivityAt(Date.now());
  const stopA = initRtdbPresence('A', null, 'mask');
  const wake = setRtdbOnline('A', null);
  stopA();
  switchTo('');
  const stopGuest = initRtdbGuestPresence('guest1234567890');
  stopGuest();
  switchTo('B');
  stops.push(initRtdbPresence('B', null));
  await settle();
  assert.equal(rows.at(-1), 'B');
  assert.equal(beats[2].last_active_at, 0);
  stopA();
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  assert.equal(beats.length, 4);
  a.resolve(presenceReply('A'));
  guest.resolve(presenceReply('anonymous'));
  await wake;
  await settle();
  assert.deepEqual(rows.filter(Boolean), ['B', 'B']);
  switchTo('A');
  const replay = [];
  stops.push(subscribeToOnlineUsers((list) => replay.push(list)));
  assert.deepEqual(replay, [[]]);
});

it('sends zero before interaction and a string character id on the wire', async (t) => {
  const { stops, switchTo } = presenceSession(t, 'me');
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1800000000000 });
  const bodies = [];
  apiResponse = (_, options) => { bodies.push(options.body); return { ok: true }; };
  for (const id of ['me', '']) {
    switchTo(id);
    stops.push(id ? initRtdbPresence(id, null) : initRtdbGuestPresence('guest1234567890'));
    await settle();
    for (let i = 0; i < 16; i++) {
      t.mock.timers.tick(60000);
      await settle();
    }
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    assert.deepEqual(bodies.splice(0).map((body) => body.last_active_at), Array(18).fill(0));
    const click = Date.now();
    setLastActivityAt(click);
    t.mock.timers.tick(60000);
    await settle();
    assert.equal(bodies.pop().last_active_at, click);
    if (id) {
      for (const choice of ['mask', { id: 'mask' }, { _id: 'mask' }, null]) {
        await updateRtdbActiveCharacter(id, choice);
        assert.deepEqual(bodies.pop(), {
          active_character: choice ? 'mask' : null, last_active_at: click, focused: true,
        });
      }
      await assert.rejects(updateRtdbActiveCharacter(id, { name: 'missing id' }), TypeError);
      assert.deepEqual(bodies, []);
    }
    stops.pop()();
  }
});

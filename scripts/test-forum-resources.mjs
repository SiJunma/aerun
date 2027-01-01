import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const original = globalThis.fetch;
const channel = globalThis.BroadcastChannel;
const samples = name => JSON.parse(readFileSync(
  'backend/internal/platform/pocketbase/testdata/contracts/forum-' + name + '.json', 'utf8'));
const api = name => server.ssrLoadModule('/src/api/' + name + '.js');

async function get(path, sample, invoke, status = 200) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const request = new URL(url);
    if (request.searchParams.has('session_id')) {
      assert.ok(request.searchParams.get('session_id'));
      request.searchParams.delete('session_id');
    }
    calls.push([options.method ?? 'GET', request.pathname + request.search]);
    return Response.json(sample.reply, { status });
  };
  const result = await invoke();
  assert.deepEqual(calls, [['GET', '/api/aerun/' + path]]);
  return result;
}

try {
  const forum = await api('forum');
  const topic = samples('topic');
  const readTopic = sample => get('topics/t', sample, () => forum.fetchTopic('t'));
  const row = await readTopic(topic.guest);
  assert.equal(row.title, 'Title');
  assert.equal(row.created_at_ms, Date.parse(topic.guest.reply.topic.created));
  assert.equal(row.is_pinned, false);
  const waiting = await readTopic(topic.pending);
  assert.equal(waiting.last_post_at, waiting.created_at);
  assert.equal(waiting.pending_approval, true);
  // A queued opener is not published yet. Only missing counts use the legacy fallback.
  assert.equal(forum.normalizeTopic(topic.pending.reply.topic).posts_count, 0);
  assert.equal(waiting.posts_count, 0);
  assert.equal(forum.normalizeTopic({ id: 'legacy' }).posts_count, 1);
  assert.equal(forum.normalizeTopic({ id: 'legacy', posts_count: null }).posts_count, 1);
  for (const sample of [topic.deleted, topic.restricted]) assert.equal(await readTopic(sample), null);
  const { topicCategoryName } = await server.ssrLoadModule('/src/components/common/topicCategoryName.js');
  assert.equal(topicCategoryName({ en: 'Name', ru: 'Имя' }, 'ru'), 'Имя');
  assert.equal(topicCategoryName({ en: 'Name', ru: ' ' }, 'ru'), 'Name');
  assert.equal(topicCategoryName('Plain', 'en'), 'Plain');

  const post = samples('post');
  const postsPath = 'topics/t/posts?limit=20&page=1';
  const readPosts = sample => get(postsPath, sample, () => forum.fetchSecuredPosts('t'));
  const published = (await readPosts(post.guest)).posts[0];
  assert.equal(published.id, 'p');
  assert.equal(published.moderation_state, 'approved');
  assert.equal(published.published_at_ms, Date.parse(published.published_at));
  assert.equal(published.edited_at, null);
  const pending = await readPosts(post.pending);
  assert.deepEqual(pending.posts, []);
  assert.equal(pending.queuedPosts[0].moderation_state, 'pending');
  assert.equal(pending.total, 0);
  const [returned] = await get('me/drafts', post.rejected, forum.listMyDrafts);
  assert.equal(returned.moderation_reason, 'revise');
  assert.equal(returned.published_at, returned.created_at);
  assert.equal(returned.moderation_state, 'rejected');
  assert.equal((await readPosts(post.hidden)).deleted, true);

  const auth = await api('auth-resources');
  const topics = samples('topics');
  const category = sample => get('topics?category_id=c&pinned_first=1&page=1&limit=20',
    sample, () => forum.fetchSecuredTopics('c'));
  assert.deepEqual((await category(topics.guest)).topics, [row]);
  const withPending = await category({ reply: { ...topics.guest.reply, items: [topic.pending.reply.topic] } });
  assert.deepEqual(withPending.topics, [waiting]);
  assert.deepEqual((await category(topics.empty)).topics, []);
  assert.equal((await category(topics.restricted)).restricted, true);
  for (const [query, load, sample] of [
    ['', auth.fetchLatestTopics, topics.guest],
    ['sort_by=replies&', auth.fetchTopDiscussedTopics, topics.guest],
    ['unread=1&', auth.fetchUnreadTopics, topics.unread],
  ]) {
    const feed = await get('topics?' + query + 'page=1&limit=20', sample, load);
    assert.equal(feed.topics[0].last_post_at_ms, row.last_post_at_ms);
    assert.equal(feed.topics[0].unread, sample.reply.items[0].unread);
    assert.equal(feed.total, 1);
    assert.equal(feed.perPage, 20);
  }
  const lists = await api('forum-topics');
  assert.deepEqual(lists.topicItems(topics.guest.reply), [row]);
  assert.deepEqual(lists.latestInCategory(topics.guest.reply), row);
  assert.equal(lists.latestInCategory(topics.empty.reply), null);

  const other = samples('posts');
  const [draft] = await get('me/drafts', other.drafts, forum.listMyDrafts);
  assert.equal(draft.published_at, draft.created);
  const located = await readPosts({ reply: { ...post.guest.reply, target_found: false,
    pinned_post: post.guest.reply.items[0], moved_to_topic_id: 'next' } });
  assert.equal(located.targetFound, false);
  assert.equal(located.movedToTopicId, 'next');
  assert.deepEqual(located.pinnedPost, published);

  const profile = await get('users/a/posts?page=1&limit=20', other.profile, () => forum.fetchUserPosts('a'));
  assert.equal(profile.posts[0].topic_title, 'Title');
  assert.equal(profile.totalPages, 1);
  assert.equal(profile.posts[0].moderation_state, 'pending');
  const scheduled = await get('me/scheduled-posts', other.scheduled, forum.listMyScheduledPosts);
  assert.equal(scheduled.canSchedule, true);
  assert.equal(scheduled.items[0].publish_at, other.scheduled.reply.items[0].publish_at);
  const queue = await get('admin/premoderation?page=1', other.moderation, forum.fetchModerationQueue);
  assert.equal(queue.groups[0].category_name, 'guest-cat');
  assert.equal(queue.groups[0].items[0].moderation_state, 'pending');
  assert.equal(queue.pendingTopics[0].title, 'Title');
  const badge = await get('admin/premoderation?count_only=1', other.count,
    () => forum.fetchModerationQueue({ countOnly: true }));
  assert.deepEqual(badge.groups, []);
  assert.equal(badge.count, 1);

  const stats = samples('stats');
  const readStats = sample => get('topics/t/stats', sample, () => forum.fetchTopicStats('t'));
  assert.equal(await readStats(stats.deleted), null);
  const denied = await readStats(stats.restricted);
  assert.equal(denied.deleted, true);
  assert.equal(denied.restricted, true);
  assert.equal(denied.title, undefined);
  assert.equal(denied.message, stats.restricted.reply.message);
  assert.equal(denied.created_at, null);
  const visible = await readStats(stats.guest);
  assert.equal(visible.restricted, undefined);
  assert.equal(visible.title, 'Title');
  assert.equal(visible.last_post_at_ms, published.published_at_ms);
  assert.equal(visible.is_locked, false);
  assert.equal(await forum.fetchTopicStats(''), null);

  const create = samples('create');
  const form = await server.ssrLoadModule('/src/pages/topic-created.js');
  const signals = [];
  globalThis.BroadcastChannel = class {
    postMessage(message) { signals.push(message); }
  };
  const keys = new Set();
  const submit = async ({ body, reply }, status = 201) => {
    globalThis.fetch = async (url, options) => {
      assert.equal(new URL(url).pathname, '/api/aerun/topics');
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), body);
      const key = options.headers['Idempotency-Key'];
      assert.match(key, /^idem_/);
      assert.ok(!keys.has(key));
      keys.add(key);
      return Response.json(reply, { status });
    };
    return forum.createTopic(body, { content: ' First ' });
  };
  const created = await submit(create.guest);
  assert.equal(form.createdTopicId(created), 't');
  assert.equal(form.pendingOpener(created), false);
  assert.deepEqual(created.topic, row);
  assert.deepEqual(created.post, published);
  const queued = await submit(create.pending);
  assert.equal(queued.topic.posts_count, 0);
  assert.equal(form.pendingOpener(queued), true);
  assert.equal(form.createdTopicId(queued), 't');
  await assert.rejects(submit(create.refused, 403), { status: 403 });
  await assert.rejects(submit({ ...create.guest, reply: {} }), { code: 'missing_topic_id' });
  assert.equal(signals.length, 2);
  assert.ok(signals.every(event => event.kind === 'topic-created' && event.topicId === 't'));
  const fallback = await submit({ ...create.guest, reply: { topic_id: 't', post: create.guest.reply.post } });
  assert.equal(form.createdTopicId(fallback), 't');
  assert.deepEqual(fallback.post, published);
  assert.equal(fallback.topic, null);

  await checkViewerChange();
} finally {
  globalThis.BroadcastChannel = channel;
  globalThis.fetch = original;
  await server.close();
}

async function checkViewerChange() {
  // Auth can switch before React runs the previous effect's cleanup.
  // Use the real auth store with local viewer labels and HTTP responses.
  const { pb, sendApi } = await api('pocketbase');
  const { categoryPageResource } = await api('forum');
  const { sharedPoll, REFRESH_COALESCE_MS } = await api('shared-poll');
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const pending = Promise.withResolvers();
  const calls = [], delivered = [];
  Object.defineProperty(pb.authStore, 'isValid', { configurable: true, get: () => !!pb.authStore.token });
  pb.authStore.save('one', { id: 'A' });
  // Exercise the actual resource and headers without opening an SSE connection.
  pb.collection = () => ({ subscribe: async () => () => {} });
  globalThis.fetch = async (_url, options) => {
    calls.push(options.headers.Authorization);
    if (calls.length === 1) await pending.promise;
    return Response.json(samples('topics').guest.reply);
  };
  const page = categoryPageResource('c', 1, 20, 'A');
  const leave = page.subscribe(row => delivered.push(row));
  try {
    page.refresh();
    pb.authStore.save('two', { id: 'B' });
    pending.resolve();
    await flush();
    page.refresh(); // even an explicit refresh of A's handle under B is stale
    await new Promise(resolve => setTimeout(resolve, REFRESH_COALESCE_MS + 50));
  } finally {
    leave();
    delete pb.collection;
  }
  assert.deepEqual(calls, ['one']);
  assert.deepEqual(delivered, []);
  assert.equal(page.getValue(), null);

  const fresh = sharedPoll('characters:public', {
    restartFreshMs: 30000, fetch: async () => pb.authStore.record.id,
  });
  const watch = () => fresh.subscribe(value => delivered.push(value));
  const first = watch();
  pb.authStore.save('renewed', { id: 'B' });
  await flush();
  first();
  assert.deepEqual(delivered, ['B']);
  pb.authStore.save('back', { id: 'A' });
  const second = watch();
  assert.deepEqual(delivered, ['B']);
  await flush();
  second();
  assert.deepEqual(delivered, ['B', 'A']);

  // Returning to the same UID does not make a previous session's response valid.
  const oldSession = Promise.withResolvers();
  const stale = sharedPoll('test:roundtrip:A', { viewerId: 'A', fetch: () => oldSession.promise });
  const seen = [];
  const off = stale.subscribe(value => seen.push(value));
  pb.authStore.save('two', { id: 'B' });
  pb.authStore.save('again', { id: 'A' });
  oldSession.resolve('old A');
  await flush();
  off();
  assert.deepEqual(seen, []);
  assert.equal(stale.getValue(), null);

  // sendApi handles session-ending errors before the poll can discard them.
  for (const status of [401, 403]) {
    const reply = () => Response.json({ data: { account_deleted: status === 403 } }, { status });
    const response = Promise.withResolvers();
    globalThis.fetch = () => response.promise;
    pb.authStore.save('one', { id: 'A' });
    const poll = sharedPoll('test:session:' + status, {
      viewerId: 'A', fetch: () => sendApi('/api/aerun/me'),
    });
    const errors = [];
    const stop = poll.subscribe((_value, err) => errors.push(err));
    stop();
    pb.authStore.save('two', { id: 'B' });
    response.resolve(reply());
    await flush();
    assert.deepEqual(errors, []);
    assert.equal(pb.authStore.record?.id, 'B');
    globalThis.fetch = async () => reply();
    await assert.rejects(sendApi('/api/aerun/me'), { status });
    assert.equal(pb.authStore.record, null);
  }
  delete pb.authStore.isValid;
}

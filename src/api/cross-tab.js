/**
 * Cross-tab forum mutations: what one tab of this browser already knows,
 * its siblings should not have to wait on the server to learn.
 *
 * WHY THIS EXISTS. The server's realtime signal covers a mutation for every
 * reader — in theory, including the author's own other tabs. In practice the
 * author watches the tab they just posted in, switches to the sibling, and
 * finds the old state: the signal is one more hop (write → signal row →
 * EventSource → stats re-read → posts reload), and any hop can be slow or
 * briefly dead. A BroadcastChannel message is none of those hops: same
 * browser, same member, delivered the moment the write succeeds — and it
 * costs no request at all.
 *
 * It is deliberately a NUDGE, not a payload. The receiving tab re-reads
 * through the same paths it already trusts (the topic-stats poll for
 * creates/deletes, a direct posts reload for edits, the forum-index
 * refresh for the main page), so no authorization decision is ever made
 * from a message another tab sent.
 *
 * BroadcastChannel does NOT echo to the sender, so the tab that made the
 * mutation never hears its own broadcast — its optimistic update already
 * covers it. Unknown browsers (no BroadcastChannel) simply get no
 * cross-tab sync; the server paths still apply.
 */

const CHANNEL_NAME = 'aerun-forum-mutations';

let channel = null;

const getChannel = () => {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return channel;
};

/**
 * Announce a mutation that just succeeded. Call AFTER the await resolves —
 * a broadcast for a write that then fails would send every sibling tab to
 * re-read state that never changed.
 *
 * Message shape: `{ kind, topicId?, topicIds?, categoryId? }`.
 * - post-created / post-updated / post-deleted: `topicId` is the topic.
 * - posts-moved: `topicIds` is [sourceTopicId, targetTopicId].
 * - topic-created / topic-updated / topic-deleted / topic-moved: `topicId`
 *   is the topic, `categoryId` the category it belongs to (for list pages).
 */
export const broadcastForumMutation = (message) => {
  if (!message || typeof message !== 'object' || !message.kind) return;
  // Same-tab listeners first (window CustomEvent): BroadcastChannel never
  // echoes to the sender, so without this the broadcasting tab's own
  // chrome (e.g. the navbar premoderation counter) would only learn of
  // its own write on the next poll/navigation — while the sibling tabs
  // already re-read instantly. The payload is still only a nudge.
  try {
    window.dispatchEvent(new CustomEvent('aerun-forum-mutation', { detail: message }));
  } catch {
    // SSR/no-window environments: the BroadcastChannel path below is
    // unaffected either way.
  }
  const ch = getChannel();
  if (!ch) return;
  try {
    ch.postMessage({ ...message, at: Date.now() });
  } catch {
    // A message that cannot be cloned is a programming error, not a lost
    // write — the mutation already succeeded; the siblings fall back to
    // the server paths.
  }
};

/**
 * Listen for sibling tabs' mutations. Returns an unsubscribe.
 * The callback receives the message object; malformed messages are dropped.
 *
 * Same-tab broadcasts (see broadcastForumMutation) arrive through the
 * window event as well, so a subscriber hears its own tab's writes too —
 * subscribers that only care about siblings must tolerate that (a
 * re-read is idempotent, which is all these callbacks do).
 */
export const subscribeToForumMutations = (callback) => {
  const ch = getChannel();
  const deliver = (msg) => {
    if (!msg || typeof msg !== 'object' || !msg.kind) return;
    try {
      callback(msg);
    } catch (err) {
      console.warn('[cross-tab] subscriber threw', err);
    }
  };
  const handler = (event) => deliver(event?.data);
  if (ch) ch.addEventListener('message', handler);
  const localHandler = (event) => deliver(event?.detail);
  window.addEventListener('aerun-forum-mutation', localHandler);
  return () => {
    if (ch) ch.removeEventListener('message', handler);
    window.removeEventListener('aerun-forum-mutation', localHandler);
  };
};

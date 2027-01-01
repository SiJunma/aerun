// @ts-check
/** @import { CollectionFrame, TopicFrame, OnSignal, OnTopic, State, Member, Listener, Reader, Refresh, TopicRefresh, Leave } from '../contracts/realtime-signals' */
/** @import { Unsubscribe } from '../contracts/shared-poll' */
import { pb } from './pocketbase.js';

/**
 * Realtime signals: the nudge queue the whole realtime transport runs on.
 *
 * WHAT ARRIVES HERE IS NOT CONTENT. A signal is `{topic, entity_id,
 * audience_id, at}` — an id and nothing else — because on this PocketBase
 * version realtime is authorized by the same ListRule/ViewRule as REST
 * (`apis/realtime.go:605-614`), so streaming a post or a notification directly
 * would mean re-opening REST reads on it. The client therefore learns that
 * something changed and re-reads the real thing through `/api/aerun`, where
 * authorization already lives.
 *
 * That is the whole design. The danger it guards against is a future edit that
 * makes this "smarter" by trusting the payload, so nothing here reads the record
 * and `onEvent` receives no data at all — see the caller in shared-poll.
 *
 * GUESTS GET NOTHING, and that is the rule's first clause rather than an
 * accident: a signed-out visitor's auth id is "", which matches neither a
 * specific audience nor the "*" wildcard. Polling keeps the page correct for
 * them, so there is nothing to gain by re-opening anonymous access.
 *
 * HEALTH IS CONNECTION, NOT DELIVERY — why `onStateChange` exists.
 *
 * The health check used to wait for a signal to ARRIVE before believing the
 * stream, on the theory that a stream which opens and stays silent is dead. That
 * was written when every forum collection had a nil ListRule, so a subscription
 * completed the handshake and then had every event refused: silence really was a
 * broken stream.
 *
 * It no longer describes this collection, whose rule is a working
 * `@request.auth.id` audience check and whose delivery is pinned by
 * TestDMPostSignalReachesOnlyItsRecipient against a real client. And it caused
 * the reported failure, "realtime keeps dying": a DM thread nobody is typing in
 * emits no signal for minutes, so every member with an idle conversation was
 * declared broken after ten seconds and pushed onto the poll interval for good —
 * with the stream open the entire time and fully able to deliver.
 */

/**
 * How often the stream's own connection state is re-read.
 *
 * The SDK reconnects on its own with backoff. `pb.realtime.isConnected`
 * is a plain getter over the EventSource and the negotiated client id, so
 * sampling it detects recovery and persistent drops. It costs
 * nothing: no request, no event, just a boolean read on a timer.
 *
 * Five seconds is short enough that a member whose stream died mid-conversation
 * gets polling back before they notice, and long enough that the sample is
 * invisible next to any network cost.
 */
const CONNECTION_POLL_MS = 5000;

/**
 * How long a stream may be SILENT before we count it as flapping.
 *
 * PocketBase v0.40.4 has no SSE keepalive: an idle forum emits nothing, and
 * Cloudflare's edge idle-closes a stream that carries no bytes for ~100s.
 * Every idle open page would otherwise reconnect every few minutes — the
 * client sees one drop and then a reconnect storm. The server sends each connection
 * a private keepalive frame every 25s (see realtimeKeepaliveInterval in
 * realtime_signals.go), which resets PocketBase's idle timer AND the edge's.
 * The client must NEVER treat keepalive as forum content, but it DOES prove
 * the stream is carrying bytes. If we see no keepalive AND no real signal
 * for SILENT_MS we assume a Cloudflare idle-close / QUIC reset and park the
 * hub into polling so the page does not storm — the next genuine member join
 * or token rotation reopens it. This is the frontend half of the fix; the
 * backend half is the ticker.
 */
const SILENT_MS = 90_000;

/**
 * Circuit breaker for the realtime hub.
 *
 * The PocketBase SDK reconnects its EventSource on its own with backoff and
 * reports disconnects but can retry indefinitely. When the edge keeps resetting the stream
 * (the QUIC-protocol-error storm: the browser sees `net::ERR_QUIC_PROTOCOL_ERROR`
 * on every `GET /api/realtime`), the SDK alone would keep reopening a doomed
 * socket for the whole session — that is what fills DevTools with the same
 * error line for minutes while polling already covers freshness. One dead
 * hub retry the SDK makes is free; an endless per-session storm is not.
 *
 * So the hub gives up after MAX_FAILURES failed handshakes (with
 * increasing backoff between retries) and stays dead — callers are already on
 * their polling fallback — until the next genuine open: a new member joins,
 * the last member leaves and returns, or the auth token rotates. A success
 * resets the counter, so a stream that flaps once and then holds is never
 * parked for the session.
 */
const MAX_FAILURES = 3;
const RETRY_BASE_MS = 2000;

// ── The hub ──────────────────────────────────────────────────────────────────
//
// Every call site used to open its OWN SDK subscription to the same topic. The
// SDK multiplexes them over one EventSource, but each subscribe call still cost
// a POST /api/realtime registration (the POST carries the FULL subscription
// list) plus one CONNECTION_POLL_MS watcher running on its own timer, and on
// the main page two resources were live at cold start — two registrations and
// two watchers for one stream.
//
// The hub holds ONE collection subscription plus a custom subscription per
// open topic on the same connection. Callers join as
// callback bundles and leave when their unsubscribe runs; the last departure
// closes the stream, so an idle page holds no SSE connection, no registrations
// and no watcher at all.
//
// One more job the hub takes over: the SSE connection carries the auth token
// from the moment it was opened, and the server binds the negotiated client id
// to that identity. A token that rotates later (an auth-refresh) would leave
// the stream speaking for an expired session, and nothing in the call sites
// rebinds on a token change with the SAME uid — their effects key on
// `user?.uid`. The hub watches the auth store and rebuilds the stream when the
// token actually changes under live membership.
/** @type {Set<Member>} */
let hubMembers = new Set();
/** @type {Leave} */
let hubUnsubscribe = null;
/** @type {ReturnType<typeof setInterval> | null} */
let hubWatcher = null;
let hubEstablished = false;
// True while the subscribe promise is still negotiating. The guard in
// ensureHub must count it, or two members joining in the same tick would each
// open their own SDK subscription — the very duplication the hub exists to
// prevent — and the first resolved unsubscribe handle would be overwritten and
// leaked.
let hubPending = false;
/** @type {boolean | null} */
let hubLastConnected = null;
let hubGeneration = 0;
/** @type {string | null} */
let hubLastToken = null;
// Circuit-breaker state (see MAX_FAILURES): consecutive failed handshakes
// since the last success, and the parked-until timer.
let hubFailures = 0;
/** @type {ReturnType<typeof setTimeout> | null} */
let hubRetryTimer = null;
let hubCircuitOpen = false;
// Last time ANY bytes arrived on the SSE stream (real signal or keepalive).
// Used by the silent-stream guard in the watcher: a stream that has been
// established for a while but has delivered nothing — not even keepalive —
// is a Cloudflare idle-close / QUIC reset that the SDK is papering over
// with silent reconnects. We count that as dead and park the hub.
let hubLastBytesAt = 0;
// Latest `pb.realtime.isConnected` value read by the watcher. The silent
// check must never park over a sample taken from the previous connection
// generation: during an SDK reconnect it can briefly look false/true while
// server delivery is irrelevant. A false→true transition therefore starts a
// fresh observation window.
/** @type {boolean | null} */
let hubConnectedAtLastCheck = null;

/** @type {State} */
const broadcastState = (connected) => {
  if (connected === hubLastConnected) return;
  hubLastConnected = connected;
  hubMembers.forEach((member) => {
    try { member.onStateChange?.(connected); } catch (e) { console.error(e); }
  });
};

const broadcastDead = () => {
  hubMembers.forEach((member) => {
    try { member.onDead?.(); } catch (e) { console.error(e); }
  });
};

// Parks the hub for the silent-guard path (as opposed to the handshake
// circuit breaker). Unlike the breaker, a silently parked hub MUST come
// back on its own after a delay, so an open page is never permanently stuck
// on polling until the browser is reloaded. closeHub clears the recovery
// timer, so a deliberate final departure cannot resurrect it.
const parkHubSilently = () => {
  if (!hubMembers.size) return;
  // The recovery timeout must survive closeHub() clearing a retry timer
  // scheduled by the failing handshake, but an old timer from another cycle
  // must not resurrect this hub twice. Keep the freshest sender.
  if (hubSilentRecoveryTimer) {
    clearTimeout(hubSilentRecoveryTimer);
    hubSilentRecoveryTimer = null;
  }
  hubCircuitOpen = true;
  const keepMembers = new Set(hubMembers);
  closeHub();
  hubMembers = keepMembers;
  // Re-arm the timer after closeHub() cleared any pre-existing one. The
  // recovery callback is independent of closeHub's generation guard because
  // closeHub() intentionally bumps it; instead, watch membership — the only
  // genuine close is the last member leaving.
  hubSilentRecoveryTimer = setTimeout(() => {
    hubSilentRecoveryTimer = null;
    if (hubMembers.size === 0) return;
    hubCircuitOpen = false;
    ensureHub(true);
  }, SILENT_RETRY_MS);
};

const SILENT_RETRY_MS = 30_000;

// Set by parkHubSilently(); consulted by ensureHub so a parked watch may
// re-establish itself once its delay has expired. It is kept separate from
// hubCircuitOpen: the breaker parks until a genuine open, whereas the silent
// guard parks only for a bounded retry cycle.
/** @type {ReturnType<typeof setTimeout> | null} */
let hubSilentRecoveryTimer = null;

const closeHub = () => {
  // Bump the generation first: a subscription promise that was still
  // negotiating must see itself stale instead of re-opening the stream for
  // members that have already left.
  hubGeneration += 1;
  hubPending = false;
  if (hubWatcher) { clearInterval(hubWatcher); hubWatcher = null; }
  if (hubRetryTimer) { clearTimeout(hubRetryTimer); hubRetryTimer = null; }
  if (hubSilentRecoveryTimer) { clearTimeout(hubSilentRecoveryTimer); hubSilentRecoveryTimer = null; }
  // An empty membership is a fresh start, not a continuation: the next
  // member joins a hub that has never failed, so the failure count earned
  // by a previous session of members does not follow it.
  if (hubMembers.size === 0) hubFailures = 0;
  const unsub = hubUnsubscribe;
  hubUnsubscribe = null;
  hubEstablished = false;
  hubLastConnected = null;
  hubLastBytesAt = 0;
  hubConnectedAtLastCheck = null;
  if (typeof unsub === 'function') {
    Promise.resolve(unsub()).catch((err) => console.warn('[realtime] unsubscribe', err));
  }
};

const ensureHub = (force = false) => {
  if (!canReceiveSignals()) return;
  if (hubEstablished || hubPending || hubUnsubscribe) return;
  // Circuit breaker: after MAX_FAILURES consecutive failed handshakes the
  // hub parks itself and only retries on a genuine open (a new member, or
  // a token rotation), not on every timer tick — otherwise a doomed stream
  // reproduces the exact reconnect storm this guard exists to stop.
  if (hubCircuitOpen && !force) return;
  const generation = hubGeneration;
  hubPending = true;
  hubLastToken = pb.authStore.token;

  try {
    // The SDK sends the Authorization header from the auth store on the realtime
    // connection, so a signed-in member's subscription resolves through the
    // collection's own list rule and a guest's resolves to nothing.
    //
    // `subscribe` returns a Promise in this SDK version, and the unsubscribe it
    // resolves with is the only handle on the stream. Holding it in a module
    // local is what makes a close that arrives first still work: without the
    // holder, "closed before the promise settled" would have no way to close
    // the connection it just opened.
    // The promise resolving IS the connection being up: `subscribe` awaits
    // `connect()`, which resolves its pending connects inside the PB_CONNECT
    // handler, after the client id has been negotiated.
    const pending = pb.collection('realtime_signals').subscribe('*', /** @param {CollectionFrame} frame */ ({ record }) => {
      if (generation !== hubGeneration || !record?.topic) return;
      // ANY bytes prove the stream is carrying. The backend keepalive
      // (presence.heartbeat-keepalive, every 25s) is deliberately NOT forum
      // content: it updates hubLastBytesAt and then is swallowed, never
      // forwarded to members. Real signals update the timestamp AND are
      // forwarded as nudges.
      hubLastBytesAt = Date.now();
      if (record?.topic === 'presence.heartbeat-keepalive') return;
      // Ignore private frames for a previous identity during account changes.
      // PocketBase enforces audience access independently on the server.
      const audience = record.audience_id;
      if (audience && audience !== '*' && audience !== pb.authStore.record?.id) return;
      // The id is a nudge target, not a permission: the client still has to ask
      // `/api/aerun` for anything real, and that request is what enforces access.
      hubMembers.forEach((member) => {
        try { member.onEvent?.(record?.topic, record?.entity_id); } catch (e) { console.error(e); }
      });
    });

    Promise.resolve(pending)
      .then((unsub) => {
        if (generation !== hubGeneration) {
          // The hub was closed (or rebuilt for a new token) while this
          // subscription was still negotiating — close what just opened.
          Promise.resolve(unsub()).catch((err) => console.warn('[realtime] unsubscribe', err));
          return;
        }
        hubPending = false;
        hubUnsubscribe = unsub;
        hubEstablished = true;
        hubFailures = 0;
        hubCircuitOpen = false;
        hubLastBytesAt = Date.now();
        hubConnectedAtLastCheck = false;
        broadcastState(true);
        // Samples the connection in addition to onDisconnect and sees the reconnect
        // it makes on its own. ONE watcher for every member of the hub.
        hubWatcher = setInterval(() => {
          if (hubMembers.size === 0) return;
          const connected = !!pb.realtime?.isConnected;
          if (!connected) {
            broadcastState(false);
            hubConnectedAtLastCheck = false;
            return;
          }
          // Stream is "connected" per the SDK, but has it CARRIED bytes
          // recently? PocketBase v0.40.4 has no keepalive: an idle forum
          // emits nothing, Cloudflare idle-closes at ~100s, and the SDK
          // silently reconnects — from the page's perspective that is a
          // healthy stream that never delivers. The backend keepalive
          // (every 25s) now proves carriage; if we have seen NOTHING
          // (not even keepalive) for SILENT_MS we assume an idle-close /
          // QUIC reset and park the hub into polling instead of storming.
          // A false→true sample is an SDK reconnect, so start a fresh
          // observation window instead of parking over bytes from the
          // previous generation of the connection.
          if (!hubConnectedAtLastCheck) {
            hubLastBytesAt = Date.now();
            hubConnectedAtLastCheck = true;
          }
          // The next genuine member join reopens it (see subscribeToRealtimeSignals).
          if (hubLastBytesAt && Date.now() - hubLastBytesAt > SILENT_MS) {
            console.warn('[realtime-signals] stream silent for >90s (no keepalive, no signal); parking hub into polling');
            broadcastDead();
            parkHubSilently();
            return;
          }
          broadcastState(true);
        }, CONNECTION_POLL_MS);
      })
      .catch((err) => {
        if (generation !== hubGeneration) return;
        hubPending = false;
        // A subscription that cannot even be established is a dead stream, and
        // the grace window in shared-poll will fall back to polling. Reporting it
        // the same way keeps one code path for "no realtime" instead of two.
        if (generation !== hubGeneration || hubMembers.size === 0) return;
        console.warn('[realtime-signals] subscription failed; polling will cover it', err);
        broadcastDead();
        hubFailures += 1;
        // The SDK installs its listener before awaiting the handshake.
        // A rejected subscribe has no unsubscribe handle to return.
        closeHub();
        pb.realtime.unsubscribe('realtime_signals/*').catch((error) => console.warn('[realtime] cleanup', error));
        if (hubFailures >= MAX_FAILURES) {
          hubCircuitOpen = true;
          return;
        }
        // closeHub cancels old retries and advances the generation. Schedule
        // only after it returns, or the first failure cancels its own retry.
        const generationAtFail = hubGeneration;
        hubRetryTimer = setTimeout(() => {
          hubRetryTimer = null;
          if (generationAtFail === hubGeneration && hubMembers.size) ensureHub();
        }, RETRY_BASE_MS * Math.pow(2, hubFailures - 1));
      });
  } catch (err) {
    console.warn('[realtime-signals] could not subscribe; polling will cover it', err);
    broadcastDead();
    closeHub();
  }
};

// An SDK reconnect can complete between two samples of the watcher.
// Record the drop immediately so a brief gap also gets a catch-up read.
pb.realtime.onDisconnect = (subscriptions) => {
  if (!hubEstablished || !subscriptions?.length) return;
  hubConnectedAtLastCheck = false;
  broadcastState(false);
};

// Registered once, at module scope: this module is a singleton, and the store
// keeps no API for unregistering a listener by identity. Only a REAL token
// change under live membership rebuilds the stream — the boot-time saves that
// fire before any caller joined are no-ops, and an onChange that reports the
// same token (profile saves write the record back) is filtered above.
pb.authStore.onChange(() => {
  const token = pb.authStore.token;
  if (token === hubLastToken) return;
  hubLastToken = token;
  if (hubMembers.size === 0) return;
  broadcastState(false);
  closeHub();
  ensureHub(true);
});

/**
 * Subscribes to the signal stream.
 *
 * @param {OnSignal | null} onEvent called for every
 *   delivered signal. Receives the topic and id ONLY — never the record, because
 *   the record is an id and a timestamp and nothing else, and a caller that
 *   renders from it would be rendering from a nudge.
 * @param {Unsubscribe | null} onDead called when the stream is not carrying, so the
 *   caller can fall back to polling.
 * @param {State | null} [onStateChange] called on every
 *   connection TRANSITION — `true` when the stream is established, `false` when
 *   it has dropped. This is what marks realtime healthy, and see the note on the
 *   health contract below for why it is not "an event arrived".
 * @returns {() => void} unsubscribe. Idempotent, and safe to call before the
 *   subscription has settled — that window is exactly when a React effect
 *   cleanup runs, and an unsubscribe that throws there is a crash that only
 *   happens in development.
 */
export const subscribeToRealtimeSignals = (onEvent, onDead, onStateChange) => {
  const member = { onEvent, onDead, onStateChange };
  let cancelled = false;

  hubMembers.add(member);
  // A new member joining a parked hub is a genuine open: the circuit opens
  // only so the hub stops retrying on its own timers — a fresh caller gets
  // one force-retry. Without this a long-lived page whose stream parked
  // during one network blip would never try realtime again.
  if (hubCircuitOpen) hubCircuitOpen = false;
  ensureHub();
  // A caller joining an already-established hub learns its state immediately:
  // the hub's own subscribe promise resolved long ago and will not fire again,
  // so without this the late joiner would never hear that the stream is up.
  // A hub that is still negotiating (or dead) reports through the normal
  // transition paths once its subscription settles or fails.
  if (!canReceiveSignals()) {
    onStateChange?.(false);
  } else if (hubEstablished && hubLastConnected !== null) {
    try { onStateChange?.(hubLastConnected); } catch (e) { console.error(e); }
  }

  return () => {
    // Idempotent: React StrictMode mounts effects twice in development, so this
    // runs on a membership that may already be leaving.
    if (cancelled) return;
    cancelled = true;
    hubMembers.delete(member);
    // The last departure closes the stream. Until then the hub ignores every
    // individual cancel — the SDK subscription belongs to the hub, not to the
    // caller that happened to join first.
    if (hubMembers.size === 0) closeHub();
  };
};

/**
 * Whether this member can receive signals at all.
 *
 * A GUEST cannot, so a guest must not open the stream: the rule would refuse
 * every event, and the connection would sit there looking healthy — which is the
 * exact ambiguity this feature was built to eliminate.
 */
export const canReceiveSignals = () => !!pb.authStore.isValid || !!pb.authStore.token;

// The SDK multiplexes custom topics on the existing EventSource. Only the
// server knows who else has subscribed. Registration does not check or reveal
// existence. Each event is re-authorized by the publisher before dispatch.
/** @type {Map<string, Reader>} */
const readers = new Map();

/** @param {string} id @returns {Reader} */
const openReader = (id) => {
  /** @type {Set<Listener>} */
  const listeners = new Set();
  let generation = 0;
  /** @type {Leave | undefined} */
  let leave;
  /** @type {boolean | undefined} */
  let state;
  /** @type {State} */
  const report = (next) => {
    state = next;
    listeners.forEach((listener) => listener.onStateChange?.(next));
  };
  const disconnect = () => {
    generation++;
    if (leave) Promise.resolve(leave()).catch((err) => console.warn('[topic] leave', err));
    leave = null;
  };
  const offline = () => {
    disconnect();
    report(false);
  };
  /** @param {boolean} connected */
  const connect = async (connected) => {
    if (!connected) return offline();
    const current = ++generation;
    try {
      const unsubscribe = await pb.realtime.subscribe('aerun.topic.' + id, /** @param {TopicFrame} event */ (event) => {
        if (generation !== current || event?.entity_id !== id) return;
        hubLastBytesAt = Date.now();
        listeners.forEach((listener) => listener.onEvent(event.topic, id));
      });
      if (generation !== current) {
        await unsubscribe();
        return;
      }
      leave = unsubscribe;
      report(true);
    } catch (err) {
      if (generation !== current) return;
      pb.realtime.unsubscribe('aerun.topic.' + id).catch((error) => console.warn('[topic] cleanup', error));
      console.warn('[topic] subscription failed, falling back to polling', err);
      offline();
    }
  };
  const stop = subscribeToRealtimeSignals(null, offline, connect);
  return {
    add(listener) {
      listeners.add(listener);
      if (state !== undefined) listener.onStateChange?.(state);
      return () => {
        if (!listeners.delete(listener) || listeners.size) return;
        readers.delete(id);
        disconnect();
        stop();
      };
    },
  };
};

/** @param {string} id @param {OnTopic} onEvent @param {State} [onStateChange] */
export const subscribeToTopicSignals = (id, onEvent, onStateChange) => {
  let reader = readers.get(id);
  if (!reader) {
    reader = openReader(id);
    readers.set(id, reader);
  }
  return reader.add({ onEvent, onStateChange });
};

// Evaluate session state at bind time. A cached resource may outlive login
// and logout. The hub retains listeners while signed out but opens no socket.
/** @type {Refresh} */
export const signalRefresh = (matches) => (onDelivered, onDead, onStateChange) =>
  subscribeToRealtimeSignals((topic, id) => {
    if (matches(topic, id)) onDelivered();
  }, onDead, onStateChange);

/** @param {string} [categoryId] */
export const categoryRefresh = (categoryId) => signalRefresh(
  (topic, id) => topic === 'forum.category' && (!categoryId || categoryId === id)
);

/** @type {TopicRefresh} */
export const topicRefresh = (topicId, matches) => (onDelivered, _onDead, onStateChange) =>
  subscribeToTopicSignals(topicId, (kind) => {
    if (matches(kind)) onDelivered();
  }, onStateChange);

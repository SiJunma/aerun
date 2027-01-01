// @ts-check
/** @import * as P from '../contracts/rtdb-presence' */
/** @import { Unsubscribe, Subscriber } from '../contracts/shared-poll' */
import { sendApi } from './pocketbase';
import { createSharedPoll } from './shared-poll';
import { signalRefresh } from './realtime-signals';
import { toMillis } from '../utils/dates';

/** @type {ReturnType<typeof setInterval> | null} */
let heartbeatTimer = null;
/** @type {P.Active} */
let currentActiveCharacter = null;
let lastActivityAt = 0;
/** @type {P.Online[]} */
let cachedOnlineUsers = [];
/** @type {P.Visitor[]} */
let cachedGuests = [];

// The client's last-activity clock, shared by the member and guest
// heartbeats. AuthProvider writes it on every click/keypress (and on the
// login/wake/sign-out transitions); this module only reads it. last_active_at
// is what the server counts 15 minutes from — a heartbeat tick without a
// newer click must not move it.
/** @param {number} ts */
export const setLastActivityAt = (ts) => {
  lastActivityAt = Number(ts) || Date.now();
};

/** @type {Set<P.UsersListener>} */
const onlineSubscribers = new Set();
/** @type {Set<P.GuestsListener>} */
const guestSubscribers = new Set();

/** @type {P.UsersListener} */
const notifyOnlineSubscribers = (users) => {
  cachedOnlineUsers = users;
  onlineSubscribers.forEach(cb => {
    try { cb(users); } catch { /* one bad subscriber must not starve the rest */ }
  });
};

/** @type {P.GuestsListener} */
const notifyGuestSubscribers = (guests) => {
  cachedGuests = guests;
  guestSubscribers.forEach(cb => {
    try { cb(guests); } catch { /* one bad subscriber must not starve the rest */ }
  });
};

// parseLastSeen normalises the server's date string into milliseconds. The stats
// panel drops guests outside its own window, so a value it cannot parse must
// never look like "seen just now".
//
// It is `toMillis`, not a second implementation of it. This one existed on its
// own and fed `Date.parse` the PocketBase space form RAW — "2026-10-04 16:50:00Z"
// with a space where ISO 8601 requires "T". That format is not one the spec makes
// a parser accept: an engine that ignores the trailing Z reads it as LOCAL time
// and shifts the instant by the whole UTC offset, which for a live heartbeat
// (~now) lands the value in the FUTURE — the online list claiming somebody was
// last seen ahead of the clock. V8 happens to honour the Z, so this hides in
// Chrome and bites elsewhere, which is the worst shape a date bug can have.
/** @param {string} value @returns {number} */
const parseLastSeen = (value) => toMillis(value);

/** @param {P.Snapshot} presence */
const handlePresenceSnapshot = (presence) => {
  if (!presence) return;
  if (Array.isArray(presence.users)) {
    const list = presence.users.map(u => ({
      id: u.id,
      nickname: u.nickname || 'User',
      avatar_url: u.avatar_url || '',
      role: u.role || 'player',
      post_count: u.post_count || 0,
      status_line: u.status_line || '',
      signature: u.signature || '',
      active_character: u.active_character || null,
      // The server sends the real time of the member's last heartbeat. It used
      // to omit the field, and this line then substituted Date.now() — so every
      // connected member was reported as "seen this exact second" regardless of
      // when they actually last beat, and a value nobody measured was presented
      // as a measurement. 0 now means "unknown", which is honest: the members
      // table falls through to the durable users.last_seen for an answer.
      last_seen: parseLastSeen(u.last_seen)
    }));
    notifyOnlineSubscribers(list);
  }
  if (Array.isArray(presence.guests)) {
    const list = presence.guests.map(guest => ({
      id: guest.id,
      last_seen: parseLastSeen(guest.last_seen)
    }));
    notifyGuestSubscribers(list);
  }
};

// Snapshot seeding: ONE shared GET /api/aerun/status loop serves every presence
// consumer, and heartbeat responses feed the same caches, so the poll only covers
// the gaps between beats and there is never more than one fetch in flight.
//
// The banner used to run a SECOND, independent 25-second loop against this same
// endpoint to decide whether to show its "connection lost" strip. Two clocks, one
// endpoint, for one piece of information — so the status snapshot is a shared
// resource now, and the banner is simply another subscriber. Its failure signal
// is delivered alongside the value, which is what lets it keep working.
//
// The online composition changes on events, not on a clock: a join, a TTL
// eviction, a rename or an admin delete/ban all publish presence.update,
// and this poll re-reads /api/aerun/status on that nudge instead of waiting
// for the next 20-second tick. Visitors who cannot receive signals (guests)
// keep polling — the same degradation as every other shared-poll resource.
const statusPoll = createSharedPoll({
  name: 'status',
  fetch: async () => {
    /** @type {P.Status} */
    const res = await sendApi('/api/aerun/status');
    if (res?.presence) handlePresenceSnapshot(res.presence);
    return res;
  },
  intervalMs: 20000,
  initialValue: null,
  // A restart within the freshness window (subscriber count 0→1) hands the
  // cached snapshot instead of paying a second identical GET. ConnectionStatusBanner
  // and AuthProvider's subscribeToOnlineUsers both subscribe; the last one to
  // leave stops the poll, and the next mount — navigation, a provider
  // re-render — restarts it inside a second. Without this the network log
  // showed a /status pair on every page open.
  restartFreshMs: 30_000,
  realtime: signalRefresh((topic) => topic === 'presence.update'),
});

// The loop is reference-counted by the shared resource itself: the first
// subscriber starts it, the last one to leave stops it.
//
// ConnectionStatusBanner subscribes directly to statusPoll.subscribe (not
// through startStatusPolling), so stopStatusPollingIfIdle is only a partial
// view — but it is the second stop that used to race the first: the two
// subscriber sets drain independently, and whichever unsubscribes first
// called stopIfIdle() while the other still held a statusPoll subscription.
// That stopped the shared loop under a live subscriber, and the next
// subscribe started it again — the second /status GET in every screenshot.
/** @type {Unsubscribe | null} */
let _statusPollUnsub = null;

const startStatusPolling = () => {
  if (!_statusPollUnsub) {
    _statusPollUnsub = statusPoll.subscribe(() => {});
  }
};

const stopStatusPollingIfIdle = () => {
  if (onlineSubscribers.size > 0 || guestSubscribers.size > 0) return;
  if (_statusPollUnsub) {
    _statusPollUnsub();
    _statusPollUnsub = null;
  }
  // The banner's own subscription may still be live; this is only the
  // presence-module half of the reference count.
};

// Lets the connection banner ride the presence snapshot instead of polling
// `/api/aerun/status` a second time. `onStatus` receives (snapshot, error).
/** @param {Subscriber<P.Status>} onStatus */
export const subscribeToStatus = (onStatus) => statusPoll.subscribe(onStatus);

// An out-of-band read of the same resource, for the browser's `online` event —
// "the network just came back" is worth a read now rather than at the next tick.
export const probeStatus = () => statusPoll.refresh();

const MEMBER_HEARTBEAT_MS = 60000;

// Latest heartbeat flight: two beats arriving while one is already in the
// air (initRtdbPresence's immediate beat + a setRtdbOnline/recordActivity
// beat + a 60s tick landing on top of a slow response) must not stack two
// identical POSTs. The flight is cleared on settle, so a later beat always
// goes out — this is single-flight, not a lock.
/** @type {Promise<void> | null} */
let _heartbeatFlight = null;

/** @param {P.Active} [character] */
const sendHeartbeat = async (character = null) => {
  if (_heartbeatFlight) return _heartbeatFlight;
  const flight = (async () => {
    try {
      /** @type {P.BeatReply} */
      const res = await sendApi('/api/aerun/presence/heartbeat', /** @satisfies {{method: 'POST', body: P.ClientBeat}} */ ({
        method: 'POST',
        body: {
          active_character: character || currentActiveCharacter || null,
          // The moment of the last click, not the moment of this tick: the
          // server counts the 15-minute online window from here, so a tick
          // must never refresh it on its own.
          last_active_at: lastActivityAt || Date.now(),
          // Whether the tab was visible when this beat was sent. The
          // server counts the "push when not in focus" setting from the
          // last beat that reported a visible tab — a hidden tab's beats
          // never refresh it, so focus ages out on its own.
          focused: typeof document !== 'undefined' && document.visibilityState === 'visible'
        }
      }));
      if (res?.presence) {
        handlePresenceSnapshot(res.presence);
      }
    } catch {
      // Non-fatal presence heartbeat failure: the caller keeps its optimistic
      // local state and the next 30s tick retries.
    }
  })();
  _heartbeatFlight = flight;
  flight.finally(() => {
    if (_heartbeatFlight === flight) _heartbeatFlight = null;
  });
  return flight;
};

/**
 * Initializes presence tracking for an authenticated user.
 *
 * Sends ONE heartbeat on mount, then keeps presence alive with a passive
 * heartbeat every MEMBER_HEARTBEAT_MS while the tab is open. Presence is also
 * refreshed on explicit user activity (clicks / key presses) — see the
 * `onUserInteraction` listeners in AuthProvider, which call `recordActivity`
 * → `setRtdbOnline`. The interval is transport only: every beat carries
 * last_active_at (the last click), so a tab that merely stays open does NOT
 * keep the member "online" — the server ages them out presenceTTL after
 * the last click, exactly like a closed tab (§1 п.1).
 */
/**
 * A tab coming back into focus — and a tab going away — are the moments the
 * server's focus clock matters most: beat at once in both directions
 * instead of waiting for the next 60s tick. The beat itself is NOT gated
 * on visibility: a hidden tab keeps beating (its beats carry focused:
 * false), so the member stays present in the online list while focus
 * alone ages out. Module-level so a re-init can never stack two
 * listeners.
 */
const onMemberVisibilityChange = () => {
  sendHeartbeat(currentActiveCharacter);
};

/** @param {string} uid @param {unknown} profile @param {string | null} [activeCharacter] */
export const initRtdbPresence = (uid, profile, activeCharacter = null) => {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  if (!uid) return () => {};

  currentActiveCharacter = activeCharacter;
  sendHeartbeat(activeCharacter);

  heartbeatTimer = setInterval(() => {
    sendHeartbeat(currentActiveCharacter);
  }, MEMBER_HEARTBEAT_MS);

  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onMemberVisibilityChange);
    document.addEventListener('visibilitychange', onMemberVisibilityChange);
  }

  return () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onMemberVisibilityChange);
    }
  };
};

/**
 * Updates the active mask/character in presence tracking.
 */
/** @param {string} uid @param {P.CharacterInput} character */
export const updateRtdbActiveCharacter = async (uid, character) => {
  // The SERVER resolves the mask (id -> name/avatar, owner-checked) — the
  // client only needs to name the id. An object is still accepted for
  // compatibility.
  currentActiveCharacter = typeof character === 'string'
    ? character
    : character ? {
      id: character.id || character._id,
      name: character.name || '',
      avatar_url: character.avatar_url || ''
    } : null;
  await sendHeartbeat(currentActiveCharacter);
};

/** @param {string} uid @param {unknown} profile @param {string | null} [activeCharacter] */
export const setRtdbOnline = async (uid, profile, activeCharacter = null) => {
  currentActiveCharacter = activeCharacter;
  await sendHeartbeat(activeCharacter);
  // Waking up from idle: the timer may have been stopped by setRtdbOffline,
  // and a member who just clicked again must get a FULL heartbeat cycle.
  // Without this restart the tab would beat no more, and the member would
  // vanish from the online list 2 minutes after waking (§5.1).
  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(() => {
      sendHeartbeat(currentActiveCharacter);
    }, MEMBER_HEARTBEAT_MS);
  }
};

/**
 * Stops the heartbeat, and on an explicit logout LEAVES.
 *
 * The two arguments were both ignored (`_uid`, `_isLogout`), which is why the
 * legacy contract "the last action is what counts" only appeared to hold: the
 * final beat happened to be close enough to the sign-out click that the durable
 * `last_seen` was roughly right. It was right by luck, not by design.
 *
 * It used to send a final HEARTBEAT, which is exactly backwards. The heartbeat
 * handler writes `onlineMembers[e.Auth.Id]` with LastSeen=now, so signing out
 * re-REGISTERED the account as online: it stayed in "Online now" for the whole
 * presenceTTL (75s), and every other browser polling /status counted a
 * signed-OUT member as present, because the server genuinely still listed them.
 * Guests never had this bug — they leave through /presence/guest/leave, which
 * removes the row instead of refreshing it. Members needed the same call, so
 * they have one now: /presence/leave deletes the presence row AND writes the
 * durable users.last_seen, in one request, while the token is still valid.
 *
 * `isLogout` distinguishes the two callers on purpose. Idle timeout is not a
 * departure: the user is still there, just inactive, and the next interaction
 * re-establishes presence through `recordActivity`. Announcing a departure there
 * would drop a member who is merely thinking out of the online list, and would
 * stamp their durable `last_seen` at a moment they are demonstrably still here.
 */
/** @param {string} uid */
export const setRtdbOffline = async (uid, isLogout = false, { skipServerLeave = false } = {}) => {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  // Deliberately BEFORE the authStore is cleared by the caller: this is the only
  // moment the request is still authenticated, so a leave sent later would 401.
  // A failure here must not block the sign-out itself, so it is swallowed —
  // the cost of skipping it is a presence row that ages out on its own after
  // presenceTTL (15 minutes), not a stuck session.
  //
  // `skipServerLeave` is for the paths where the SERVER already removed the
  // account from the online map (admin ban/delete evict server-side and
  // publish presence.update): the client call would be refused by the gate
  // anyway (a banned/deleted caller is admitted nowhere), so those paths
  // pass it and only the local heartbeat stop above runs. Every other
  // logout — explicit sign-out, maintenance eviction — goes through the
  // server leave; the route is ungated for exactly this caller (see run.go).
  if (isLogout && uid && !skipServerLeave) {
    try {
      await sendApi('/api/aerun/presence/leave', { method: 'POST', body: {} });
    } catch {
      // Best-effort, like every other presence write: the cost of skipping
      // it is a presence row that ages out on its own, never a stuck session.
    }
  }
};

/**
 * Subscribes to the list of currently online users.
 *
 * Reads the shared presence cache instead of opening its own listener: the
 * current cache is delivered immediately, and the shared /api/aerun/status poll
 * starts (or is already running) so the first snapshot lands right away. Every
 * later snapshot — poll tick or heartbeat response — re-delivers through
 * notifyOnlineSubscribers.
 */
/** @param {P.UsersListener} callback */
export const subscribeToOnlineUsers = (callback) => {
  onlineSubscribers.add(callback);
  startStatusPolling();
  // Immediate delivery of the last snapshot; a throwing subscriber is isolated.
  try { callback(cachedOnlineUsers); } catch { /* reported, not fatal */ }

  return () => {
    onlineSubscribers.delete(callback);
    stopStatusPollingIfIdle();
  };
};

/** @param {string} uid @param {(online: boolean) => void} callback */
export const subscribeToUserOnlineStatus = (uid, callback) => {
  if (!uid) {
    callback(false);
    return () => {};
  }

  // Derived from the online-user cache: false until the first snapshot lands,
  // then re-evaluated on every snapshot.
  return subscribeToOnlineUsers((users) => {
    callback(users.some(u => u.id === uid));
  });
};

/** @param {(statuses: P.StatusMap) => void} callback */
export const subscribeToRtdbStatuses = (callback) =>
  subscribeToOnlineUsers((users) => {
    /** @type {P.StatusMap} */
    const map = {};
    users.forEach(u => {
      map[u.id] = {
        state: 'online',
        nickname: u.nickname,
        last_seen: u.last_seen
      };
    });
    callback(map);
  });

/**
 * "Visited today" is NOT this subscription.
 *
 * This used to exist as `subscribeToDailyActiveUsers`, a one-line alias of
 * subscribeToOnlineUsers, and the stats panel called it for the "Visited today"
 * row. That made the panel print the connected-now members twice under two
 * different labels, and it made the number change meaning with the label: the
 * "today" row could never show anybody who had already left, which is most of
 * the people a day is made of.
 *
 * The daily list is a different clock with a different source — the durable
 * users.last_seen column over a 24h window — so it is served by
 * GET /api/aerun/forum-stats as stats.dailyActiveUsers and read through the
 * forum state, not through live presence. Presence cannot answer it at all:
 * this map is windowed to presenceTTL and is empty after a restart.
 */

// Guest presence (anonymous visitors).
//
// A guest has no account to heartbeat with, so the browser generates an opaque
// per-browser id (kept in localStorage by AuthProvider) and the backend stores
// one `guest_presence` row per id. The contract mirrors the legacy RTDB node:
// a beat refreshes `last_seen`, a leave removes the row, and the counter reads
// the rows seen inside the last 15 minutes.
//
// Two deliberate differences from the RTDB implementation:
//   - a 60s heartbeat replaces the one-shot write plus `onDisconnect()`, because
//     HTTP has no server-side disconnect event to hook;
//   - unsubscribing only stops the timer and the listeners. It does not delete
//     the row: the unsubscribe runs again on every effect re-run (twice under
//     React StrictMode in dev), and a delete racing the next beat would drop a
//     live visitor for a whole interval. Only an explicit login (which turns
//     the visitor into a member) removes the row.
//   - closing the tab does NOT remove the row. A closed tab is counted for
//     exactly 15 minutes after its last click, identically to a tab left
//     open (§1 п.1) — the row ages out of the server window by itself, so
//     there is no pagehide beacon to send.
const GUEST_HEARTBEAT_MS = 60 * 1000;

/** @type {ReturnType<typeof setInterval> | null} */
let guestHeartbeatTimer = null;
/** @type {Unsubscribe | null} */
let guestDetachListeners = null;

// Single-flight for the guest beat, symmetric with sendHeartbeat's: an init
// beat, a visibility-change beat and a 60s tick must not stack POSTs.
/** @type {Promise<void> | null} */
let _guestFlight = null;

/** @param {string} guestId */
const sendGuestHeartbeat = async (guestId) => {
  if (_guestFlight) return _guestFlight;
  const flight = (async () => {
    try {
      /** @type {P.BeatReply} */
      const res = await sendApi('/api/aerun/presence/heartbeat', /** @satisfies {{method: 'POST', body: P.GuestBeat}} */ ({
        method: 'POST',
        body: { guest_id: guestId, last_active_at: lastActivityAt || Date.now() }
      }));
      if (res?.presence) {
        handlePresenceSnapshot(res.presence);
      }
    } catch {
      // Non-fatal: presence is best effort and the next beat retries.
    }
  })();
  _guestFlight = flight;
  flight.finally(() => {
    if (_guestFlight === flight) _guestFlight = null;
  });
  return flight;
};

const stopGuestHeartbeat = () => {
  if (guestHeartbeatTimer) {
    clearInterval(guestHeartbeatTimer);
    guestHeartbeatTimer = null;
  }
  if (guestDetachListeners) {
    guestDetachListeners();
    guestDetachListeners = null;
  }
};

/**
 * Subscribes to the active guests as [{ id, last_seen }] with last_seen in
 * milliseconds — the shape the stats panel filters on. Same cache + shared
 * status poll as subscribeToOnlineUsers, through the guest subscriber set.
 */
/** @param {P.GuestsListener} callback */
export const subscribeToActiveGuestsRtdb = (callback) => {
  guestSubscribers.add(callback);
  startStatusPolling();
  // Immediate delivery of the last snapshot; a throwing subscriber is isolated.
  try { callback(cachedGuests); } catch { /* reported, not fatal */ }

  return () => {
    guestSubscribers.delete(callback);
    stopStatusPollingIfIdle();
  };
};

/**
 * Starts presence tracking for an anonymous visitor and returns its unsubscribe.
 * Idempotent: a second call replaces the previous registration.
 */
/** @param {string} guestId */
export const initRtdbGuestPresence = (guestId) => {
  stopGuestHeartbeat();
  if (!guestId) return () => {};

  const beat = () => { sendGuestHeartbeat(guestId); };
  const onVisibilityChange = () => {
    // Coming back to a tab is the most likely moment for the row to be stale.
    if (document.visibilityState === 'visible') beat();
  };

  beat();
  guestHeartbeatTimer = setInterval(beat, GUEST_HEARTBEAT_MS);
  document.addEventListener('visibilitychange', onVisibilityChange);
  guestDetachListeners = () => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };

  return () => {
    stopGuestHeartbeat();
  };
};

/**
 * Removes guest presence: called when a visitor logs in (they are a member from
 * then on) and when a tab is closed for good.
 */
/** @param {string} guestId */
export const removeRtdbGuestPresence = async (guestId) => {
  stopGuestHeartbeat();
  if (!guestId) return;
  try {
    await sendApi('/api/aerun/presence/guest/leave', {
      method: 'POST',
      body: { guest_id: guestId }
    });
  } catch {
    // If this never lands, the row ages out of the server window by itself.
  }
};

/** @param {string} _uid */
export const recordActivity = async (_uid) => {
  await sendHeartbeat();
};

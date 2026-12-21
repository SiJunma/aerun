/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { pb, sendApi } from '../api/pocketbase';
import LoadingPreloader from '../components/common/LoadingPreloader';
import {
  apiMarkAllTopicsRead,
  apiRecordAllTopicVisits,
  refreshUnreadTopics,
  subscribeToEffectivePermissions,
  subscribeToReadMap,
  recordTopicVisit as apiRecordTopicVisit,
  normalizeUserProfile,
  fetchUserProfile,
  invalidateUserProfileCache,
  migrateLegacyReadMap
} from '../api/auth-resources';
import {
  initRtdbPresence,
  setRtdbOnline,
  updateRtdbActiveCharacter,
  setRtdbOffline,
  subscribeToOnlineUsers,
  initRtdbGuestPresence,
  removeRtdbGuestPresence,
  setLastActivityAt
} from '../api/rtdb-presence';
import { subscribeToUnreadCounts, refreshUnreadCounts } from '../api/dms';
import { subscribeToRealtimeSignals, canReceiveSignals } from '../api/realtime-signals';
import { makeStorageKey, migrateLegacyGuestStorage } from '../utils/storageScope';
import { isEligibleCarriedTheme } from '../utils/carriedTheme';
import { fetchSecuredMainPageData, INHERIT_ROLES } from '../api/categories';
import { subscribeToRoles, getGlobalSettings } from '../api/admin';
import { fetchGateBootstrap, isAdmittedClient } from '../api/gate';
import { DESIGN_READY_EVENT, DesignProvider, adoptGuestTheme } from './DesignProvider';
import { planGuestThemeAdoption } from '../utils/designForce';
import { clearAllCodePreviews } from '../utils/codePreview';
import { CHIEF_ADMIN_ID, PERMISSIONS, DEFAULT_ROLES, normalizePermissions, isChiefAdmin } from '../constants/permissions';

export const AuthContext = createContext();
const FORUM_REFRESH_COOLDOWN_MS = 5 * 60 * 1000;

export const useAuth = () => useContext(AuthContext);

const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

// Sprint 6 no-flash budget. The preloader holds the app until the active
// design has been resolved, its CSS injected and document.fonts settled;
// this is only the fail-open ceiling for a slow/broken font or design
// fetch, never the normal completion path.
const DESIGN_READY_TIMEOUT_MS = 5000;

// confirmedProfilePatch is what a CONFIRMED profile save writes back into the
// auth store snapshot, and nothing else.
//
// WHY IT IS A FUNCTION AND WHY IT IS NARROW. The snapshot is what a reload
// replays, so a confirmed field missing here is a field that silently reverts;
// but a field present here that the server never confirmed is a field persisted
// as if it were stored state. `avatar_url` reaches the patch ONLY through
// `body` — which handleSaveProfileTab fills from the STAGED remote URL, never
// from the account form: the form carries the RESOLVED absolute URL, and
// writing that over the stored file path is what this indirection exists to
// prevent. The server validates the staged URL before storing it, so the
// value in `body` is the value the database holds.
//
// It is exported so a test can execute it: a regex can tell that a field name is
// mentioned, but only running it can tell that the confirmed fields are present
// AND the unconfirmed ones are absent.
export const confirmedProfilePatch = ({ body, nickname, savedSettings }) => {
  const patch = { ...(body || {}) };
  if (nickname) patch.nickname = nickname;
  if (savedSettings) patch.settings = savedSettings;
  return patch;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [settings, setSettings] = useState({
    forumName: 'Aerun Forum',
    maintenanceMode: false,
    whitelistMode: false,
    registrationEnabled: true,
    requireApproval: false,
    postsPerPage: 20,
    topicsPerPage: 20,
    maxPostsPerTopic: 1000,
    enableEconomy: false,
    enableRewards: false,
    enableAchievements: false
  });
  const [loading, setLoading] = useState(true);
  const [emailUnverified, setEmailUnverified] = useState(false);
  const [pendingEmail, setPendingEmail] = useState('');
  const [isPendingApproval, setIsPendingApproval] = useState(false);
  // The session restore has settled: until this flips, every effect keyed on
  // identity must wait. Firing them earlier means they run in the GUEST phase of
  // a returning member — a guest heartbeat, a guest /me resource and a guest
  // forum read that the member phase then has to duplicate or cancel.
  const [restored, setRestored] = useState(false);
  // Gate admission (Sprint 2). null = bootstrap not decided yet — nothing
  // may render the gate/full branch and no forum read may fire. true =
  // behind the wall: ONLY the /gate bootstrap ran; full settings, forum
  // state, presence, unread and realtime subscriptions all stay off.
  // false = admitted: the full init (existing behaviour, unchanged).
  const [gateMode, setGateMode] = useState(null);
  // The fetched /gate payload, kept for the gate pages (Sprint 3/4 render
  // from it: forum name, design card, gatePages config, providers).
  const [gate, setGate] = useState(null);
  // Mirror of gateMode for callbacks/effects that must read the latest
  // value without re-subscribing (presence beat, recordActivity guards).
  const gateModeRef = useRef(null);
  gateModeRef.current = gateMode;
  const gateRef = useRef(null);
  gateRef.current = gate;
  // Latest-settings mirror for callbacks that must read the flags without
  // re-subscribing (the sign-in interstitial reads the boot snapshot here
  // instead of closing over a stale `settings`).
  const settingsRef = useRef(null);
  settingsRef.current = settings;

  // Refresh the unread counters right away, with NO debounce of our own.
  // The 250ms debounce that used to stand here pushed the mark-read refresh
  // outside shared-poll's own 250ms coalesce window, so one action paid for
  // two GET /me/unread-counts: the signal-driven one and this one, 250ms+
  // apart. Both resources coalesce on their own — refreshUnreadCounts goes
  // through the shared dm-unread resource's requestRefresh, refreshUnreadTopics
  // through each unread-topics poll's refresh — so rapid successive reads
  // (markTopicRead after a reply, then markAllRead, then notification
  // mark-read) still collapse into a single network request each.
  const refreshUnreadCountersNow = useCallback((uid) => {
    if (!uid) return;
    refreshUnreadCounts(uid);
    refreshUnreadTopics();
  }, []);

  // canPostGlobally mirrors the backend's AccessContext.CanPostGlobally():
  // staff always pass; everyone else needs active status AND a confirmed email.
  const canPostGlobally = useMemo(() => {
    if (!profile) return false;
    const roleId = profile.role || 'player';
    const isStaffRole = roleId === 'root' || roleId === 'admin' || roleId === 'moderator';
    if (isStaffRole) return true;
    return profile.status === 'active' && profile.verified === true;
  }, [profile]);
  const [readMap, setReadMap] = useState({});
  const [readMapReady] = useState(true);
  const [categories, setCategories] = useState([]);
  const categoriesRef = useRef(categories);
  useEffect(() => {
    categoriesRef.current = categories;
  }, [categories]);
  // The folders the index renders categories inside. They come from the SAME read
  // as the categories (forum-index), so the two can never disagree about which
  // group a category belongs to.
  const [categoryGroups, setCategoryGroups] = useState([]);
  const [forumStateLoading, setForumStateLoading] = useState(true);
  const [forumStateError, setForumStateError] = useState(null);
  const [forumStats, setForumStats] = useState(null);
  const [dailyActiveUsers, setDailyActiveUsers] = useState([]);
  // SERVER STATE, fed by the unread-counters subscription below.
  //
  // This was `const [unreadTopicsCount] = useState(0)` — destructured with no
  // setter, so it was permanently 0. Every consumer rendered accordingly and none
  // of them looked wrong: the navbar badge was absent, the tab title showed no
  // number, and the "mark all read" button on /new-replies was disabled forever
  // because its guard was `unreadTopicsCount === 0`. Three screens, one missing
  // setter, nothing red anywhere.
  const [unreadTopicsCount, setUnreadTopicsCount] = useState(0);
  // What the SERVER says this caller may do, straight from /me.
  //
  // It is deliberately NOT read out of `profile`. The profile is the caller's own
  // row, which carries the role; the effective permission set is that role narrowed
  // by account status, and only the command layer knows the narrowing. Keeping them
  // in one place is what lets `GET /roles` stop publishing the matrix.
  // The projection is tagged with the uid it was answered FOR. A bare array
  // has no owner, so after an identity change (guest → admin sign-in) the
  // previous holder's answer — guest rights, or an empty array — sat in
  // state labelled as the NEW user's, and the maintenance eviction effect
  // below read it as "signed in, not an admin" and signed the admin out
  // (the empty-array guard only covers the instant before the FIRST answer,
  // not a stale non-empty one). Every writer stamps the uid it asked about;
  // readers compare it against the live user before trusting the list.
  const [effectivePermissions, setEffectivePermissions] = useState({
    uid: null,
    permissions: [],
  });
  // Whether the /me permission projection has ANSWERED for the current
  // identity at least once. Distinct from `permissions.length`: a
  // projection that answered [] is a real answer, while "never asked"
  // must not be read as "no rights" by a route gate. ProtectedRoute
  // waits on this for requirePermission routes — before the answer a
  // custom role's rights are invisible to the client (the public
  // /roles payload carries no permissions), so gating on the fallback
  // bounced a legitimate designer off a cold deep link to /themes
  // (and the sandbox) before /me landed. See check-themes-hub.
  const [permissionsReady, setPermissionsReady] = useState(false);
  const applyEffectivePermissions = useCallback((uid, permissions) => {
    setEffectivePermissions({ uid: uid || null, permissions: permissions || [] });
    setPermissionsReady(true);
  }, []);
  // The STORED role, from the same /me projection the permissions above ride
  // on — one poll, both halves of "who is this caller". The profile row is a
  // server read too, but a boot-time one: a role a moderator changed in
  // another session arrives here within the poll's interval, which the
  // profile alone cannot do.
  const [meRole, setMeRole] = useState('');
  // Whether any design card is assigned to this account, from the same
  // /me projection: the navbar offers the designer hub (/themes) only
  // then — the route alone is undiscoverable for a hired designer.
  const [hasAssignedDesigns, setHasAssignedDesigns] = useState(false);
  const [dmUnread, setDmUnread] = useState({ total: 0, conversations: {}, topics: 0 });
  const [activeDmConvId, setActiveDmConvId] = useState(null);
  const [isMarkingAllRead, setIsMarkingAllRead] = useState(false);
  const [roles, setRoles] = useState(DEFAULT_ROLES);
  const [authError] = useState(null);
  const [activeUsers, setActiveUsers] = useState([]);
  const activeUserIds = useMemo(() => new Set(activeUsers.map(u => u.id)), [activeUsers]);

  const lastActivityRef = useRef(Date.now());
  const isRtdbOnlineRef = useRef(true);
  const lastPushTimeRef = useRef(0);
  const lastOptimisticForumUpdateRef = useRef(0);
  const forumRefreshTimersRef = useRef(new Set());
  const lastForumRefreshTimeRef = useRef(0);
  const readMapRef = useRef({});
  readMapRef.current = readMap;
  const inFlightTopicVisitsRef = useRef(new Map());
  // The last read cursor each topic was pinned to by a COMPLETED server write,
  // keyed by `uid:topicId` — read state is per-account, so keying by uid keeps
  // a shared-machine account switch from suppressing the new member's write.
  const recordedTopicReadCursorsRef = useRef(new Map());
  // The same latest-value mirror for profile: presence and recordActivity
  // read it so they do not depend on the whole profile object (a new identity
  // on every refreshOwnProfile write re-beat presence twice per cold start).
  const profileRef = useRef(null);
  profileRef.current = profile;

  // getOrCreateGuestId returns the opaque per-browser visitor id used for
  // anonymous presence. It is generated once (the legacy generator: a random
  // base36 part plus a timestamp) and lives in localStorage; the backend only
  // ever sees this id and a timestamp.
  //
  // "Once" is the load-bearing word, and localStorage cannot enforce it. Two
  // tabs of the same browser share one storage area but run independent
  // JavaScript, so a get-then-set here is a race: both tabs can read `null`,
  // both mint an id, and the second write overwrites the first. Each tab then
  // beats with the id IT generated, and the forum counts one person as two
  // guests — which is exactly what a two-tab logout used to produce.
  //
  // Re-reading after the write makes both tabs converge on whichever value
  // ended up stored, instead of each keeping its own.
  const getOrCreateGuestId = useCallback(() => {
    const stored = localStorage.getItem(makeStorageKey('guest_id', 'guest'));
    if (stored) return stored;

    const candidate = Math.random().toString(36).substring(2) + Date.now().toString(36);
    localStorage.setItem(makeStorageKey('guest_id', 'guest'), candidate);
    return localStorage.getItem(makeStorageKey('guest_id', 'guest')) || candidate;
  }, []);

  // The caller's OWN profile: the shared normalizer plus the mailbox fallback.
  //
  // It is one function because two sources feed it — the auth store snapshot and
  // the row read from the server — and they must produce the same shape. A
  // profile that differed only by the fallback would re-seed the Settings form
  // on every single boot.
  const toOwnProfile = useCallback((rec) => ({
    ...normalizeUserProfile({ ...rec }),
    // Only the caller's OWN record falls back to the mailbox name and then to
    // a literal — the normalizer stays neutral about nicknames so a public
    // profile never renders one derived from an email address.
    nickname: rec.nickname || rec.email?.split('@')[0] || 'User'
  }), []);

  // Re-read the caller's row from the server, because the auth store is a
  // SNAPSHOT: PocketBase restores it from localStorage on every boot and nothing
  // refreshes it, while every profile command writes through /api/aerun. So the
  // app answered with whatever the row held at sign-in — rename yourself,
  // reload, and the Settings inputs are back to the old name.
  //
  // The snapshot still renders immediately (on a cold paint it is all there is);
  // this corrects it a moment later, and it is also what converges a profile
  // renamed somewhere else — another device, or an admin.
  // One refresh per account at a time.
  //
  // The auth store fires onChange more than once at boot (and again on the
  // write-back below), and the PocketBase SDK keeps a single in-flight request
  // per request key — a second `getOne` for the same record ABORTS the first.
  // Asking on every change therefore meant each ask cancelled the one before it,
  // and every cancellation surfaced as "own profile refresh failed" in the
  // console while the profile on screen was correct. A second caller now joins
  // the request already in flight instead of starting a rival one.
  const ownProfileRefreshRef = useRef({ uid: null, promise: null });

  const refreshOwnProfile = useCallback(async (uid) => {
    if (!uid) return;
    const pending = ownProfileRefreshRef.current;
    if (pending.promise && pending.uid === uid) return pending.promise;

    const promise = (async () => {
      try {
        const fresh = await fetchUserProfile(uid);
        // Signing out, or switching accounts, while this is in flight must not hand
        // the answer to a session that no longer exists. A cancelled duplicate
        // also lands here as null — that is the SDK working, not a failed read.
        if (!fresh || pb.authStore.record?.id !== uid) return;
        setUser(prev => (prev && prev.uid === uid
          ? {
              ...prev,
              displayName: fresh.nickname || prev.displayName,
              photoURL: fresh.avatar_url || prev.photoURL
            }
          : prev));
        setProfile(prev => ({
          ...toOwnProfile(fresh),
          settings: prev?.settings,
          // `last_selected_character_id` is a private field the `/api/aerun/users/{id}`
          // profile DTO deliberately does not return, so a server profile refresh
          // must not wipe the mask the author chose. It survives in the auth store
          // snapshot (kept in step with the DB by `setLastSelectedMask`) and is the
          // value the reply/topic "Post as…" pickers read back on reload.
          last_selected_character_id: pb.authStore.record?.last_selected_character_id ?? ''
        }));
      } catch (err) {
        // Everything that reaches here is a real failure: fetchUserProfile already
        // answers null for a cancellation. The snapshot is on screen regardless, so
        // this degrades to the older name and never to a blank header or a
        // signed-out member — but the diagnostic stays, because this is the only
        // place the app can learn that its own profile is drifting from the server.
        console.warn('[AuthProvider] own profile refresh failed:', err);
      }
    })().finally(() => {
      if (ownProfileRefreshRef.current.promise === promise) {
        ownProfileRefreshRef.current = { uid: null, promise: null };
      }
    });

    ownProfileRefreshRef.current = { uid, promise };
    return promise;
  }, [toOwnProfile]);

  // Signature of the last sync: if the auth store record has not changed, a
  // repeat sync must not mint new state objects and restart every subscriber.
  // The auth store fires onChange twice on boot (once from authRefresh's
  // internal save, once from the .then after restoreSession), and every field
  // written back through authStore.save() flows through here too — so the list
  // below must cover everything the UI reads off the record: identity and
  // status (user/profile), theme and the whole settings blob, and the mask,
  // whose save in setLastSelectedMask relies on onChange rebuilding profile.
  const lastSyncedSignatureRef = useRef(null);

  // Initialize Auth State from PocketBase authStore
  const syncUserFromAuthStore = useCallback(() => {
    const rec = pb.authStore.record;
    const signature = rec
      ? [
          rec.id,
          rec.verified,
          rec.role,
          rec.status,
          rec.nickname,
          rec.email,
          rec.pending_email,
          rec.avatar_url,
          rec.last_selected_character_id,
          JSON.stringify(rec.settings ?? null)
        ].join('|')
      : 'guest';
    if (signature === lastSyncedSignatureRef.current) {
      return; // idempotent sync: nothing changed, so leave the state alone
    }
    lastSyncedSignatureRef.current = signature;

    if (pb.authStore.isValid && rec) {
      const u = {
        uid: rec.id,
        id: rec.id,
        email: rec.email,
        displayName: rec.nickname || rec.email?.split('@')[0],
        photoURL: rec.avatar_url || '',
        providerData: [{ providerId: 'password' }]
      };
      setUser(u);
      setProfile(toOwnProfile(rec));
      setEmailUnverified(rec.verified === false);
      setPendingEmail(rec.pending_email || '');
      setIsPendingApproval(rec.status === 'pending');
      // …and the snapshot is corrected against the server, so nothing here is
      // read-only for the rest of the session. Behind the wall that refresh
      // is a forum read (GET /users/{id}) the gate refuses — the one-shot
      // /me at bootstrap already answered who this caller is.
      if (gateModeRef.current !== true) refreshOwnProfile(rec.id);
    } else {
      setUser(null);
      setProfile(null);
      setEmailUnverified(false);
      setPendingEmail('');
      setIsPendingApproval(false);
    }
    // Idempotent: repeating the same set is a no-op, so late onChange events
    // after the first sync cannot re-gate the effects below.
    setRestored(true);
  }, [toOwnProfile, refreshOwnProfile]);

  useEffect(() => {
    // Restore a possibly-expired session before syncing identity. Without this,
    // a returning member's stale token makes `isValid` false, so no
    // Authorization header is sent and the backend answers /api/aerun/me as a
    // guest — heartbeats, notifications and the online list all break.
    const restoreSession = async () => {
      if (pb.authStore.record) {
        try {
          await pb.collection('users').authRefresh();
        } catch (refreshErr) {
          // Auto-cancelled requests say NOTHING about the session: a Vite HMR
          // remount fires a second authRefresh and the SDK aborts the
          // in-flight first one (ClientResponseError 0 / AbortError). The
          // newer instance re-runs this refresh — clearing the store here
          // logged members out on every hot reload.
          if (refreshErr?.isAbort || refreshErr?.status === 0) {
            return;
          }
          // Dead session: tokenKey rotated or account deleted. Never re-send a
          // stale token; clear so subsequent /me reads land as an honest guest.
          console.warn('[AuthProvider] session refresh failed; clearing stale store', refreshErr);
          pb.authStore.clear();
        }
      }
    };
    void restoreSession().then(syncUserFromAuthStore);

    const unsubAuth = pb.authStore.onChange(() => {
      syncUserFromAuthStore();
    });

    // Multi-tab sync. All tabs of one browser share localStorage, so a
    // login or logout in one tab changes the auth store the other tabs are
    // sitting on. The `storage` event fires in every OTHER tab when the
    // key changes; without this listener a tab left open kept beating as a
    // member after the account had been signed out of the browser (or kept
    // beating as a guest after a login), until it was reloaded (§1 п.4).
    const onStorage = (event) => {
      if (event.key === 'pocketbase_auth') {
        syncUserFromAuthStore();
      }
    };
    window.addEventListener('storage', onStorage);

    // The belt to the storage event's braces: a tab that was hidden while
    // another tab signed in or out re-syncs its identity on becoming
    // visible again, so it never keeps beating in the old role until the
    // next storage event that may never come (§1 п.4).
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncUserFromAuthStore();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Gate bootstrap FIRST (Sprint 2): one /gate read decides admission.
    // A caller behind the wall must never trigger the full snapshot fetch
    // (the server would 403 it now — and a retry loop is worse than not
    // asking), so the /settings + /roles subscriptions start only once
    // admission is known. Failure of the bootstrap REQUEST itself falls
    // back to the full subscription: a dead /gate route must not brick an
    // open forum, and the full path is what every older server speaks.
    let unsubSettings = () => {};
    let unsubRoles = () => {};
    let cancelled = false;
    const startFullInit = () => {
      if (cancelled) return;
      unsubSettings = getGlobalSettings(data => {
        if (data) setSettings(prev => ({ ...prev, ...data }));
      });
      unsubRoles = subscribeToRoles(r => {
        if (r && r.length > 0) setRoles(r);
      });
    };
    startFullInitRef.current = startFullInit;
    (async () => {
      let boot = null;
      try {
        boot = await fetchGateBootstrap();
      } catch (err) {
        console.warn('[AuthProvider] gate bootstrap failed; falling back to full settings', err);
      }
      if (cancelled) return;
      if (!boot) {
        setGateMode(false);
        startFullInit();
        return;
      }
      setGate(boot);
      // The design card rides the bootstrap so gate pages paint in the
      // forum design; keep it in settings.activeDesign until the full
      // snapshot (with its own card) replaces it after admission.
      if (boot.activeDesign) {
        setSettings(prev => ({ ...prev, activeDesign: boot.activeDesign }));
        // No announce here any more: DesignProvider is mounted around
        // the preloader (see the return below), so it injects the
        // bootstrap card's CSS/JS itself and dispatches
        // DESIGN_READY_EVENT after its own fonts settle — the single
        // dispatcher the preloader release waits on. (Post-verification
        // brief: the previous self-announce fired before any CSS
        // injection, so the preloader released into a font/background
        // swap after first paint.)
      }
      // One /me read when the wall is up (or maintenance on) and a session
      // exists: admission for a signed-in caller needs their status +
      // permissions, which the auth-store snapshot alone cannot vouch
      // for (it can be stale about a ban/approval that landed elsewhere).
      // A guest needs no /me — the bootstrap says it all.
      let admitted;
      if (boot.whitelistMode || boot.maintenanceMode) {
        const rec = pb.authStore.record;
        if (rec?.id) {
          let me = null;
          try {
            me = await sendApi('/api/aerun/me');
          } catch {
            me = null;
          }
          if (cancelled) return;
          admitted = isAdmittedClient({
            gate: boot,
            status: me?.status || rec.status || '',
            permissions: me?.permissions || [],
          });
          if (me) {
            applyEffectivePermissions(rec.id, me.permissions || []);
            setMeRole(me.role || '');
            setHasAssignedDesigns(me.has_assigned_designs === true);
          }
        } else {
          admitted = isAdmittedClient({ gate: boot });
        }
      } else {
        // Open forum, no maintenance: everyone is admitted (pending
        // spectates). Banned/deleted still are not — the snapshot status
        // is enough for that one bit, and /me would only repeat it.
        const rec = pb.authStore.record;
        const status = rec?.status || '';
        admitted = !(status === 'banned' || status === 'deleted');
      }
      if (cancelled) return;
      setGateMode(!admitted);
      if (admitted) startFullInit();
    })();

    // Finish the preloader (Sprint 6): DesignProvider dispatches
    // DESIGN_READY_EVENT only after it has resolved the active design,
    // injected/removed its CSS+JS nodes and awaited document.fonts.ready.
    // The 5000ms timer below is not a second success path — it is the
    // fail-open ceiling for a unavailable design/font request. Either way
    // the cleanup removes both the listener and the timer.
    let designTimer = null;
    const finishLoading = () => {
      if (cancelled) return;
      window.removeEventListener(DESIGN_READY_EVENT, finishLoading);
      if (designTimer) clearTimeout(designTimer);
      setLoading(false);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(DESIGN_READY_EVENT, finishLoading);
      designTimer = setTimeout(() => {
        if (cancelled) return;
        console.warn('[AuthProvider] design/fonts were not ready within 5000ms; rendering fail-open');
        finishLoading();
      }, DESIGN_READY_TIMEOUT_MS);
    } else {
      setLoading(false);
    }

    return () => {
      cancelled = true;
      unsubAuth();
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener(DESIGN_READY_EVENT, finishLoading);
      if (designTimer) clearTimeout(designTimer);
      unsubSettings();
      unsubRoles();
    };
  }, [syncUserFromAuthStore, applyEffectivePermissions]);

  // Effective permissions, for every visitor INCLUDING a signed-out one.
  //
  // The guest case is the point, not an afterthought: it is the half that let the
  // permission matrix stay public. `fetchUserProfile` needs a uid, so a guest never
  // had an answer of its own and the gate had to reach into the role registry for
  // one — which meant every caller, guest included, had to be told every role's
  // permissions. `/me` answers it for a guest too, so this subscription is what
  // makes the fallback in hasPermission unreachable in normal operation.
  useEffect(() => {
    // Wait for the session restore: subscribing as 'guest' before the restore
    // settles is what made a returning member read /me twice (guest resource,
    // then the member one).
    if (!restored) return;
    // Behind the wall the ONE-SHOT /me at bootstrap already answered; a
    // 30s poll from the wall serves nobody and its guest branch would
    // re-decide admission the gate already settled.
    // `!== false` also holds the null window (bootstrap in flight).
    if (gateMode !== false) return;
    const unsubscribe = subscribeToEffectivePermissions(user?.uid, (me) => {
      // null is the "not asked yet" value from the poll: keep whatever the
      // previous state was rather than locking every control.
      if (!me) return;
      // Stamped with the uid the poll asked about: a late answer for the
      // PREVIOUS identity (guest poll settling after a sign-in) must not
      // land as the new user's rights — the maintenance effect reads this
      // projection as the signed-in user's own answer.
      applyEffectivePermissions(user?.uid || null, me.permissions || []);
      setMeRole(me.role || '');
      setHasAssignedDesigns(me.has_assigned_designs === true);
    });
    return unsubscribe;
  }, [user?.uid, restored, gateMode, applyEffectivePermissions]);

  // Legacy localStorage migration: once the session is settled and we have a uid,
  // move any data from the old unscoped key `aerun_readmap_${uid}` onto the new
  // scoped key `aerun_readmap_${scope}_${uid}`, then delete the old key. Runs
  // once per (uid, scope); phantom offsets are neutralized later by Effect 15's
  // loadedPage guard + offset clamp and by markTopicRead's isTopicEnd exemption.
  useEffect(() => {
    if (!restored || !user?.uid) return;
    migrateLegacyReadMap(user.uid);
  }, [restored, user?.uid]);

  // One transition into full init (Sprint 2 step 4): a caller who was
  // behind the wall at boot (guest on /login, pending on /pending) and
  // gets admitted by a login/approval must enter the SAME full init as a
  // cold open forum — full settings subscription included — without a
  // reload and without re-fetching /gate. Re-deciding from the live
  // identity + the cached bootstrap keeps one code path for boot and for
  // the transition; startFullInitRef is the mount effect's starter.
  const startFullInitRef = useRef(null);
  useEffect(() => {
    if (gateMode !== true) return;
    const boot = gateRef.current;
    if (!boot) return;
    const admitted = isAdmittedClient({
      gate: boot,
      status: profile?.status || '',
      // Only THIS user's projection answers admission; a stale one (guest
      // poll from before the sign-in) must not decide an admin out.
      permissions:
        effectivePermissions.uid === user?.uid && effectivePermissions.permissions.length
          ? effectivePermissions.permissions
          : undefined,
    });
    if (!admitted) return;
    setGateMode(false);
    startFullInitRef.current?.();
  }, [gateMode, user?.uid, profile?.status, effectivePermissions]);

  // Legacy guest-storage migration: once the session has settled, copy any
  // values left under the old unscoped keys (guest_id, guest_theme, language,
  // auth_error, pending_*, banned_logout, deleted_logout, …) onto the new
  // scoped keys `aerun_<scope>_<prefix>_guest`, then delete the old keys.
  // Runs for guests and members alike; safe to repeat — missing keys are
  // skipped and already-scoped keys are left alone.
  useEffect(() => {
    if (!restored) return;
    migrateLegacyGuestStorage();
  }, [restored]);

  // Presence and DM subscriptions. A signed-in visitor beats as a member; an
  // anonymous one beats as a guest so the stats panel can count them.
  //
  // guestPresenceStartedRef records whether THIS session actually opened a
  // guest presence: without it, a returning member whose browser still holds a
  // guest_id from an earlier guest session sent POST /presence/guest/leave on
  // every page load, announcing a departure that never happened here.
  const guestPresenceStartedRef = useRef(false);
  useEffect(() => {
    if (!restored) return;
    // No presence behind the wall at all (plan, decision 3): no member
    // beat, no guest beat, no anonymous counter. The server refuses both
    // anyway; not sending is the client half of the same rule. The guard
    // is `!== false`, not `=== true`: while the bootstrap is still in
    // flight (gateMode null) restored effects must not beat either —
    // the first heartbeat would land behind the wall.
    if (gateMode !== false) return;
    if (user?.uid) {
      // A member beats as a member. The profile may still be null while the
      // first /me read is in flight — that must NOT fall through to the
      // guest branch (the init race of §3.1: a signed-in member opening a
      // guest row). initRtdbPresence needs only the uid; the profile is
      // re-read from the ref on every later beat.
      guestPresenceStartedRef.current = false;
      return initRtdbPresence(user.uid, profileRef.current, profileRef.current?.last_selected_character_id || null);
    }
    guestPresenceStartedRef.current = true;
    return initRtdbGuestPresence(getOrCreateGuestId());
  }, [user?.uid, restored, getOrCreateGuestId, gateMode]);

  // Guest principal bootstrap: the server pins a stable guest identity to
  // this browser through an HttpOnly capability cookie
  // (POST /api/aerun/guest/principal, sets aerun_guest_cap). Guest posts
  // and topics are stamped with that principal at creation, and every
  // premoderation read path matches the author's OWN unapproved rows
  // through it — without the cookie the stamp is empty and a guest
  // author's pending post vanishes on the first server re-read (the
  // optimistic card flashes, then the feed drops it). The endpoint is a
  // no-op when a valid cookie already exists (never re-issued), so this
  // fires once per mount and is safe to repeat. Guests only, and only
  // when the forum is open: behind the wall the server refuses the call,
  // and asking would just be noise. Best-effort — a failure must never
  // block the forum; the post simply stays invisible to its author
  // until approval, exactly as it did before this bootstrap existed.
  useEffect(() => {
    if (!restored) return;
    if (gateMode !== false) return;
    if (user?.uid) return;
    let cancelled = false;
    (async () => {
      try {
        await sendApi('/api/aerun/guest/principal', {
          method: 'POST',
          body: {},
        });
      } catch {
        if (!cancelled) {
          console.warn('[AuthProvider] guest principal bootstrap failed — guest pending posts will not stay visible in-session');
        }
      }
    })();
    return () => { cancelled = true; };
  }, [user?.uid, restored, gateMode]);

  // Logging in ends the guest session: the guest_presence row goes, so a visitor
  // who registers or signs in is never counted as a guest (the heartbeat
  // switches to the member path).
  //
  // The STORED ID STAYS. Deleting it here was what made the second symptom: the
  // id is per-browser, but each tab called getOrCreateGuestId on its own logout,
  // so after a sign-out every open tab found `null` and minted a fresh identity.
  // Two tabs meant two guests for one person — and worse, the ids drifted apart,
  // so logging back in removed ONE row while the other tab's row survived and the
  // counter still read two.
  //
  // Keeping the id makes the row, not the key, the unit of a guest session: a
  // sign-in deletes the row and a later sign-out recreates the same one. That is
  // the same shape the member path uses after /presence/leave.
  //
  // ONLY ON THE TRANSITION, which is what this used to get wrong. Keyed on
  // `user?.uid` alone, the effect fires on the FIRST page load of an already
  // signed-in member too — authStore is restored synchronously on mount, so
  // `user.uid` is populated before the first effect run and there is no
  // guest→member transition to react to. That sent `POST /presence/guest/leave`
  // on every ordinary page view of the forum: a request announcing a departure
  // that never happened, which also stops the guest heartbeat that would have
  // kept a second tab of the same browser counted. The guard is the PREVIOUS
  // uid, so the effect runs only where the identity actually changed.
  const previousUidRef = useRef(undefined);
  useEffect(() => {
    // Wait for the session restore. Until then a returning member's uid is not
    // set, and treating the post-restore sync as a guest→member transition
    // would announce a departure that never happened; the first observation
    // AFTER the restore is a mount, not a transition.
    if (!restored) return;
    const uid = user?.uid;
    const previousUid = previousUidRef.current;
    previousUidRef.current = uid;

    // First observation is a mount, not a transition: whatever the identity is,
    // it did not change under us.
    if (previousUid === undefined) return;

    if (!uid || uid === previousUid) return;
    // Only remove a guest presence THIS session actually started — a stale
    // guest_id in localStorage from an earlier visit is not a live guest row.
    if (!guestPresenceStartedRef.current) return;
    const guestId = localStorage.getItem(makeStorageKey('guest_id', 'guest'));
    if (!guestId) return;
    removeRtdbGuestPresence(guestId);
  }, [user?.uid, restored]);

  useEffect(() => {
    // The online list is forum data: behind the wall there is no one to
    // list and /status no longer carries presence for this caller.
    // `!== false` also holds the null window (bootstrap in flight).
    if (gateMode !== false) return undefined;
    return subscribeToOnlineUsers(setActiveUsers);
  }, [gateMode]);

    // ONE counters subscription feeds four pieces of state: the DM totals, the
    // per-conversation detail TitleProvider also wants, the unread-topic badge, and
    // the unread-notification badge.
  //
  // They arrive together because they are ONE request (`/me/unread-counts`), and
  // splitting them would mean either a second request for state the first response
  // already carried, or two subscribers to one resource — which is the same
  // duplicate this module was built to make impossible.
  useEffect(() => {
    // Behind the wall there are no counters to read (and /me/unread-counts
    // is the caller's own data the gate does not serve in this mode).
    // `!== false` also holds the null window (bootstrap in flight).
    if (gateMode !== false || !user?.uid) {
      setDmUnread({ total: 0, conversations: {}, topics: 0, notifications: 0 });
      setUnreadTopicsCount(0);
      return;
    }
    return subscribeToUnreadCounts(user.uid, (counts) => {
      setDmUnread(counts);
      setUnreadTopicsCount(counts.topics || 0);
    });
  }, [user?.uid, gateMode]);

  // Readmap subscription
  useEffect(() => {
    if (user?.uid) {
      return subscribeToReadMap(user.uid, map => {
        setReadMap(map || {});
      });
    } else {
      setReadMap({});
    }
  }, [user?.uid]);

  // Activity tracking. The 15-minute rule is one rule for members AND
  // guests: a visitor counts as online exactly IDLE_TIMEOUT_MS after their
  // last click/keypress, whether the tab is open or closed (§1 п.1). The
  // click itself is the only thing that extends presence — heartbeat ticks
  // are transport and never move last_active_at.
  const recordActivity = useCallback(() => {
    const now = Date.now();
    lastActivityRef.current = now;
    // The shared clock both heartbeats read (member and guest).
    setLastActivityAt(now);
    if (user?.uid && profileRef.current) {
      const PUSH_INTERVAL_MS = 2 * 60 * 1000;
      if (!isRtdbOnlineRef.current || (now - lastPushTimeRef.current >= PUSH_INTERVAL_MS)) {
        isRtdbOnlineRef.current = true;
        lastPushTimeRef.current = now;
        setRtdbOnline(user.uid, profileRef.current, profileRef.current?.last_selected_character_id || null).catch(() => {});
      }
    }
  }, [user?.uid]);

  useEffect(() => {
    // NO identity gate here. The old `if (!user?.uid || !profile) return`
    // meant a guest's clicks were never tracked at all, so a guest stayed
    // counted long after they stopped doing anything (the phantom-guest
    // factor of §3.1). Guests age out by the same 15-minute click clock as
    // members; the server window does the counting, the client only reports
    // the last click.
    const interval = setInterval(() => {
      const now = Date.now();
      const idleTime = now - (lastActivityRef.current || now);
      if (idleTime >= IDLE_TIMEOUT_MS && isRtdbOnlineRef.current) {
        isRtdbOnlineRef.current = false;
        // Idle is not a departure: no leave call, the member simply stops
        // beating and the server expires them presenceTTL after the last
        // click, writing that exact moment to users.last_seen.
        if (user?.uid) {
          setRtdbOffline(user.uid, false).catch(() => {});
        }
      }
    }, 15000);

    let throttleTimer = null;
    const onUserInteraction = () => {
      if (!throttleTimer) {
        recordActivity();
        throttleTimer = setTimeout(() => { throttleTimer = null; }, 10000);
      }
    };

    window.addEventListener('click', onUserInteraction, { passive: true });
    window.addEventListener('keydown', onUserInteraction, { passive: true });

    return () => {
      clearInterval(interval);
      if (throttleTimer) clearTimeout(throttleTimer);
      window.removeEventListener('click', onUserInteraction);
      window.removeEventListener('keydown', onUserInteraction);
    };
  }, [user?.uid, recordActivity]);

  // finalizeProviderSignIn applies the Sprint 5 pending-identity steps
  // (nickname, admin message, theme/language seed) after ANY provider
  // sign-in — OAuth2 through PocketBase or Telegram through our own
  // endpoint. The steps are provider-independent by design: the account
  // already exists by the time they run, and the server fences each one
  // (freshness window, stored-state checks) on its own terms.
  const finalizeProviderSignIn = useCallback(async () => {
    const isRegistering = sessionStorage.getItem(makeStorageKey('is_registering', 'guest')) === 'true';
    const pendingNickname = sessionStorage.getItem(makeStorageKey('pending_nickname', 'guest'));
    if (isRegistering && pendingNickname && pendingNickname.trim()) {
      try {
        await sendApi('/api/aerun/me/nickname', {
          method: 'PATCH',
          body: { nickname: pendingNickname.trim() }
        });
        await pb.collection('users').authRefresh().catch(() => {});
      } catch (nickErr) {
        console.warn('[loginWithGoogle] could not apply pending nickname', nickErr);
      }
    }
    // Deliver the step-1 “message to the admin” for a registration that
    // went through a provider. The email path carries this in the register
    // call; OAuth creates the account inside PocketBase, so the pending
    // message used to be discarded here. Sprint 5 posts it exactly once
    // (server-side freshness + flag) and never lets a failure block entry.
    if (isRegistering) {
      const pendingMessage = sessionStorage.getItem(makeStorageKey('pending_message', 'guest'));
      if (pendingMessage && pendingMessage.trim()) {
        try {
          await sendApi('/api/aerun/auth/registration-message', {
            method: 'POST',
            body: { message: pendingMessage.trim() }
          });
        } catch (messageErr) {
          console.warn('[loginWithGoogle] could not deliver pending registration message', messageErr);
        }
      }
    }
    // One-time seed for a brand-new Google account (same contract as the
    // email path): the OAuth flow has no settings body, so the guest-side
    // theme/language snapshotted before the redirect are applied here — but
    // ONLY when the account holds neither key yet. A returning member's
    // stored choices are never touched.
    if (isRegistering) {
      try {
        await pb.collection('users').authRefresh().catch(() => {});
        const stored = pb.authStore.record?.settings || {};
        const seed = {};
        const pendingTheme = sessionStorage.getItem(makeStorageKey('pending_theme', 'guest')) || '';
        const pendingLang = sessionStorage.getItem(makeStorageKey('pending_language', 'guest')) || '';
        // A carried custom theme seeds the fresh account only while it is
        // eligible (brief §2): builtin always, custom only while custom
        // choice is allowed and the design is active and listed. Fail-open
        // inside the check — an unverifiable theme seeds as-is.
        if (pendingTheme && stored.theme === undefined) {
          const eligible = await isEligibleCarriedTheme(pendingTheme, settings);
          if (eligible) seed.theme = pendingTheme;
        }
        if (pendingLang && stored.language === undefined) seed.language = pendingLang;
        if (Object.keys(seed).length > 0) {
          try {
            await sendApi('/api/aerun/me/settings', {
              method: 'PUT',
              body: { ...stored, ...seed }
            });
          } catch (seedErr) {
            console.warn('[loginWithGoogle] could not seed settings', seedErr);
          }
          await pb.collection('users').authRefresh().catch(() => {});
        }
      } finally {
        sessionStorage.removeItem(makeStorageKey('pending_theme', 'guest'));
        sessionStorage.removeItem(makeStorageKey('pending_language', 'guest'));
      }
    }
    sessionStorage.removeItem(makeStorageKey('is_registering', 'guest'));
    sessionStorage.removeItem(makeStorageKey('pending_nickname', 'guest'));
    sessionStorage.removeItem(makeStorageKey('pending_message', 'guest'));
    // Clean up any previous guest presence when a new user logs in
    const guestId = localStorage.getItem(makeStorageKey('guest_id', 'guest'));
    if (guestId) {
      removeRtdbGuestPresence(guestId);
    }
    syncUserFromAuthStore();
  }, [syncUserFromAuthStore, settings]);

  // THE SIGN-IN INTERSTITIAL (owner ruling 2026-12-10).
  //
  // Runs in the same tick the credentials land (right after
  // syncUserFromAuthStore in every login entry point), BEFORE any render
  // could paint member chrome: a banned account, and during maintenance a
  // non-admin account, is evicted immediately —
  //   banned:            logout + banned_logout flag + ban details, so the
  //                      next mount shows the modal (wall off) or lands on
  //                      /banned with the details already in storage;
  //   maintenance, wall off, non-admin:
  //                      logout + maintenance_logout flag (the modal);
  //   maintenance, wall on, non-admin:
  //                      logout + maintenance_wall flag (the page, which
  //                      already carries the explanation; the flag arms
  //                      the one-shot modal on top of it).
  // Admins (ADMIN_ACCESS) pass everywhere; guests never reach this (no
  // session). The /me read is the authority — the auth-store snapshot can
  // be stale about a ban that landed elsewhere — and it is the ONLY read:
  // every forum endpoint stays untouched until admission is decided.
  //
  // The eviction effects below remain as the mid-session backstop (an
  // admin bans / maintenance starts while the member sits on the forum);
  // they only run while a session genuinely exists, so a discarded sign-in
  // never re-fires them.
  //
  // `logout` is declared BELOW this callback, so the eviction goes through
  // a ref mirror (logoutRef, assigned right after logout's declaration) —
  // referencing the const here hits the temporal dead zone on first render
  // ("Cannot access 'logout' before initialization"), the same trap the
  // maintenance effect already dodges for hasPermission.
  const logoutRef = useRef(null);
  const enforceSignInInterstitial = useCallback(async () => {
    const rec = pb.authStore.record;
    if (!rec?.id) return;
    let me = null;
    try {
      me = await sendApi('/api/aerun/me');
    } catch {
      me = null;
    }
    // The token may have been cleared by a concurrent sign-out while /me
    // was in flight; never evict (or clear flags for) a session that is
    // no longer the one we read.
    if (pb.authStore.record?.id !== rec.id) return;
    const status = me?.status || rec.status || '';
    // A failed /me read (`me === null`) is UNKNOWN, not "no rights": the
    // fallback `me?.permissions || []` used to read a network hiccup as a
    // signed-in non-admin and sign ADMINS out during maintenance (the
    // reported ejection). Only an answered read may judge admin-ness; an
    // unanswered one leaves the decision to the poll that follows, whose
    // owner-tagged projection the eviction effect waits for.
    const permissionsKnown = me !== null && Array.isArray(me.permissions);
    const permissions = permissionsKnown ? me.permissions : [];
    const isAdminAccess = Array.isArray(permissions) && permissions.includes(PERMISSIONS.ADMIN_ACCESS);
    // Publish the projection NOW, in the login tick, tagged with THIS
    // user's uid: the mid-session maintenance effect below reads it, and
    // until the poll subscription answers it must say whose answer it is —
    // an untagged guest answer was read as the admin's own (see the state
    // declaration). Same one-shot shape as the bootstrap read at boot.
    if (me) {
      applyEffectivePermissions(rec.id, me.permissions || []);
      setMeRole(me.role || '');
      setHasAssignedDesigns(me.has_assigned_designs === true);
    }
    const boot = gateRef.current;
    const maintenanceOn = boot?.maintenanceMode ?? settingsRef.current?.maintenanceMode;
    const whitelistOn = boot?.whitelistMode ?? settingsRef.current?.whitelistMode;

    if (status === 'banned') {
      try {
        sessionStorage.setItem(makeStorageKey('banned_logout', 'guest'), 'true');
        sessionStorage.setItem(makeStorageKey('ban_details', 'guest'), JSON.stringify({
          reason: me?.banReason || rec.ban_reason || '',
          until: me?.banUntil || rec.ban_until || '',
        }));
      } catch { /* private mode: the page/modal still explain generically */ }
      await logoutRef.current?.(true);
      return;
    }
    // The ban above judges from the snapshot status too, so a failed /me
    // cannot hide it; the maintenance branch judges ADMIN-ness, which only
    // /me can answer — an unanswered read must not evict (see above).
    if (maintenanceOn && permissionsKnown && !isAdminAccess) {
      try {
        if (whitelistOn) {
          sessionStorage.setItem(makeStorageKey('maintenance_wall', 'guest'), 'true');
        } else {
          sessionStorage.setItem(makeStorageKey('maintenance_logout', 'guest'), 'true');
        }
      } catch { /* private mode */ }
      // A maintenance eviction is a real departure: the server leave runs
      // (the route is ungated — this caller is precisely the one the gate
      // refuses), so the account leaves "online now" with the session.
      await logoutRef.current?.();
    }
  }, [applyEffectivePermissions]);

  // loginWithProvider signs in through any PocketBase OAuth2 provider in
  // the catalog (Sprint 7). Telegram is NOT one — it has no PocketBase
  // provider and goes through loginWithTelegram below.
  const loginWithProvider = useCallback(async (providerId) => {
    const authData = await pb.collection('users').authWithOAuth2({ provider: providerId });
    await finalizeProviderSignIn();
    await enforceSignInInterstitial();
    return authData;
  }, [finalizeProviderSignIn, enforceSignInInterstitial]);

  const loginWithGoogle = useCallback(async () => loginWithProvider('google'), [loginWithProvider]);

  // loginWithTelegram completes a Telegram Login Widget sign-in: the
  // widget payload goes to our endpoint (hash verified server-side), the
  // returned token lands in the auth store, and the SAME finalize as
  // OAuth applies the pending identity steps.
  const loginWithTelegram = useCallback(async (widgetData) => {
    const res = await sendApi('/api/aerun/auth/telegram', {
      method: 'POST',
      body: widgetData,
    });
    if (!res?.token) {
      throw new Error('Telegram sign-in did not return a session token');
    }
    pb.authStore.save(res.token, res.record || null);
    await finalizeProviderSignIn();
    await enforceSignInInterstitial();
    return res;
  }, [finalizeProviderSignIn, enforceSignInInterstitial]);

  const registerWithEmail = useCallback(async (email, password, nickname = '', adminMessage = '', initialSettings = {}) => {
    const res = await sendApi('/api/aerun/auth/register', {
      method: 'POST',
      body: {
        email,
        password,
        nickname: nickname.trim() || email.split('@')[0],
        admin_message: adminMessage || '',
        // Guest-side seed: what the forum shows right now (theme/language).
        // Server whitelists both keys; anything else is ignored server-side.
        theme: initialSettings?.theme || '',
        language: initialSettings?.language || ''
      }
    });
    const authData = await pb.collection('users').authWithPassword(email, password);
    // Clean up any previous guest presence when a new user registers
    const guestId = localStorage.getItem(makeStorageKey('guest_id', 'guest'));
    if (guestId) {
      removeRtdbGuestPresence(guestId);
    }
    syncUserFromAuthStore();
    // Surface the server's mail verdict (mail_sent / mail_error) alongside the
    // auth payload, so the registration form can say "account created, but the
    // letter was not sent" instead of pretending.
    return { ...authData, mailSent: res?.mail_sent === true, mailError: res?.mail_error || '' };
  }, [syncUserFromAuthStore]);

  const loginWithEmail = useCallback(async (email, password) => {
    const authData = await pb.collection('users').authWithPassword(email, password);
    // Clean up any previous guest presence when a new user logs in
    const guestId = localStorage.getItem(makeStorageKey('guest_id', 'guest'));
    if (guestId) {
      removeRtdbGuestPresence(guestId);
    }
    syncUserFromAuthStore();
    // Sign-in interstitial (owner ruling 2026-12-10): a banned account is
    // evicted HERE, in the same tick the credentials land — never after a
    // render as a member. syncUserFromAuthStore already published the
    // banned profile to state (and kicked refreshOwnProfile); the effect
    // below would catch it a render later, but by then the forum shell
    // could already have painted member chrome off the auth store. The
    // eviction effects stay as the mid-session backstop.
    await enforceSignInInterstitial();
    return authData;
  }, [syncUserFromAuthStore, enforceSignInInterstitial]);

  const resetPassword = useCallback(async (email) => {
    return await pb.collection('users').requestPasswordReset(email);
  }, []);

  // Sends (or re-sends) the verification mail through the honest server command
  // POST /api/aerun/auth/resend-verification — NOT through PocketBase's native
  // request-verification endpoint, which answers 204 even when the mail stack
  // is off (the guard aborts the send after the status is decided), so a UI
  // built on it claims "sent" while nothing left the server. The command
  // answers mail_sent=true only after a real send, 503 when mail is disabled,
  // and {verified:true} when there is nothing left to send.
  const resendVerificationEmail = useCallback(async () => {
    const res = await sendApi('/api/aerun/auth/resend-verification', { method: 'POST', body: {} });
    if (res?.verified) {
      setEmailUnverified(false);
      return res;
    }
    if (res?.mail_sent !== true) {
      throw new Error(res?.mail_error || 'Email delivery is disabled on this server');
    }
    return res;
  }, []);

  // Re-reads the caller's verification flag: refresh the auth record (which
  // updates `verified` when the token link was already clicked), then correct
  // the unverified flag. Returns true when the account is now verified.
  // The pending email rides along: the same refresh is how the banner learns
  // a change was just requested (SecurityTab calls this after a pending
  // request) or confirmed elsewhere.
  const checkVerificationStatus = useCallback(async () => {
    try {
      const authData = await pb.collection('users').authRefresh();
      const verified = authData?.record?.verified !== false;
      setEmailUnverified(!verified);
      setPendingEmail(authData?.record?.pending_email || '');
      if (verified && authData?.record) {
        setProfile(toOwnProfile(authData.record));
        setIsPendingApproval(authData.record.status === 'pending');
      }
      return verified;
    } catch (err) {
      // A stale/expired session cannot be refreshed — re-sync from whatever
      // the store still holds rather than leaving the banner stuck.
      syncUserFromAuthStore();
      throw err;
    }
  }, [syncUserFromAuthStore, toOwnProfile]);

  // `skipPresenceCleanup` keeps its historical meaning for the ban/delete
  // evictions: skip the SERVER leave (the admin command already evicted
  // the account server-side), but still stop the local heartbeat — the
  // emergency sign-outs used to skip this too, and the tab kept beating
  // as a member after the session was gone.
  const logout = useCallback(async (skipPresenceCleanup = false) => {
    const uid = user?.uid;
    if (uid) {
      // SIGN-OUT THEME ADOPTION (session continuity): the just-ended session's
      // theme becomes the guest choice BEFORE the auth store is cleared, so
      // DesignProvider's guest target is already the adopted theme when the
      // profile falls null — sign-out changes nothing on screen (no null
      // window, no default-card fetch, no flash). This cannot live in a
      // ThemeProvider effect: the render-time theme sync there resets its
      // prevThemeSource state during the very render that clears the profile,
      // so a post-commit effect reading that state finds null and the
      // adoption never fires (the reported desync: palette kept the member's
      // theme while header/background/CSS fell to the forum default). The
      // member theme is read off the live profile state — the same source
      // ThemeProvider's serverTheme derives from — with the auth-store
      // snapshot as the fallback when state has not caught up. The decision
      // (adopt / already-stored / nothing) is the shared pure one in
      // designForce.js, and the write+event is adoptGuestTheme's, so the
      // ThemeProvider backstop effect below makes the identical call for the
      // paths logout() never sees. Best-effort by construction: storage or
      // event failures must never block the sign-out itself.
      try {
        const memberTheme = profileRef.current?.settings?.theme
          || pb.authStore.record?.settings?.theme
          || null;
        const { adopted, changed } = planGuestThemeAdoption({
          memberTheme,
          storedGuestTheme: localStorage.getItem(makeStorageKey('guest_theme', 'guest')),
          defaultDesignId: settingsRef.current?.defaultDesignId,
          allowUserCustomDesign: settingsRef.current?.allowUserCustomDesign,
          designForceEnabled: settingsRef.current?.designForceEnabled,
          designForceVersion: settingsRef.current?.designForceVersion,
          storedForceVersion: (() => {
            try {
              return Number(localStorage.getItem(makeStorageKey('guest_theme_force_version', 'guest'))) || 0;
            } catch {
              return 0;
            }
          })(),
        });
        if (adopted && changed) {
          adoptGuestTheme(adopted, settingsRef.current?.designForceVersion);
        }
      } catch {
        // localStorage недоступен — усыновление не должно блокировать разлогин.
      }
      // The sign-out click is the last activity: stamp last_seen with it
      // (instant update on logout, §1 п.3), before the leave call goes out.
      // The leave itself is best-effort inside setRtdbOffline and always
      // runs before the authStore is cleared below — an emergency eviction
      // (maintenance) is a presence departure like any sign-out.
      const now = Date.now();
      lastActivityRef.current = now;
      setLastActivityAt(now);
      await setRtdbOffline(uid, true, { skipServerLeave: skipPresenceCleanup });
    }
    // Live code previews are an admin tool stored in localStorage: they must
    // not survive sign-out and apply (JS included) to the guest session in
    // this browser. Cleared unconditionally — a guest has no preview to keep.
    clearAllCodePreviews();
    // No cache to wipe here any more. The DM local cache existed so one member's
    // private messages could not be read by the next person to sign in on this
    // browser; with it gone, sign-out leaves nothing of the conversation behind.
    pb.authStore.clear();
    syncUserFromAuthStore();
  }, [user?.uid, syncUserFromAuthStore]);
  logoutRef.current = logout;

  // updateSettings saves `users.settings`, and returns the object the SERVER
  // ended up storing.
  //
  // The command is a wholesale replace (PUT /me/settings — deliberate, so a
  // partial body yields a partial state rather than an invisible merge). That
  // contract only holds if the client sends the WHOLE object, and the account
  // form does not: it enumerates theme, language, signature, notifications…
  // and knows nothing about the rest. So the body is merged over the settings
  // this profile actually holds, and the authoritative result is returned
  // rather than discarded — see updateProfile, where it used to be overwritten
  // again by the same partial object the form started from.
  const updateSettings = useCallback(async (newSettings) => {
    if (!user) return null;
    const updated = { ...(profile?.settings || {}), ...newSettings };
    const res = await sendApi('/api/aerun/me/settings', {
      method: 'PUT',
      body: updated
    });
    const stored = res?.settings || updated;
    setProfile(prev => ({
      ...prev,
      settings: stored
    }));
    return stored;
  }, [user, profile]);

  // THE BANNED-MEMBER EVICTION, RESTORED — F6.
  //
  // This effect existed on Firebase (commit e746c09) and was lost in the
  // PocketBase migration: nothing wrote `sessionStorage['banned_logout']`, so
  // `GlobalModals` — which has always READ the flag (GlobalModals.jsx:24-26) —
  // had nothing to raise. A banned member was evicted SILENTLY: `ProtectedRoute`
  // shadow-logged them to a guest for routing, every topic read answered 404
  // that read as "content missing", the forum shell came back empty after a
  // reload — and never once did the «Доступ заблокирован» modal appear. That is
  // a silent failure by `.agent/rules/AGENTS.md` §Zero Silent Failures.
  //
  // ONE BRANCH COVERS BOTH HALVES of the owner's ruling (2026-10-11), because
  // both arrive here identically — as a profile whose status reads 'banned':
  //   - banned MID-SESSION: `refreshOwnProfile` above re-reads the row from the
  //     server (a pb.authStore record is a sign-in snapshot), so the next
  //     identity read after an admin flips the status lands here;
  //   - banned AT SIGN-IN: the OAuth branch loads the profile right after the
  //     credentials resolve, so the member is evicted before the first page
  //     rather than after the first failed load.
  // `LoginPage.jsx:46-48` returns null waiting for exactly this — the comment
  // «AuthProvider will handle the forced logout shortly» describes behaviour
  // that had never actually been ported.
  //
  // NO ENDPOINT IS SPECIAL-CASED, and none may be: the server owes a banned
  // caller only the refusal (404 on topic reads, 403 on /me/votes — `auth_test.go`
  // already pins that it strips every permission). The CLIENT owes the member
  // the explanation, which is why this lives here and not in a route handler.
  // `ProtectedRoute` keeps its shadow-logout, but it is no longer the only line
  // of defence.
  //
  // The flag is written BEFORE the eviction and is NOT cleared on mount —
  // `GlobalModals` removes it only on hide, so it survives the redirect and the
  // page transitions in between until the member acknowledges the modal.
  // Guest-scoped, not uid-scoped: `GlobalModals` reads the flag after the
  // logout, when no uid is available — a uid-scoped write would never be
  // read, and the member would be evicted silently again.
  //
  // `logout(true)` skips only the SERVER presence leave deliberately: the
  // banning command already evicted the account from the online map
  // server-side (admin_users.go), and a banned caller is admitted nowhere,
  // so a client leave could only add a refused write and the error loop
  // e746c09 also had to dodge. The local heartbeat stop still runs.
  //
  // No re-entrancy latch on purpose (the legacy effect had none either): logout
  // clears the auth store, `pb.authStore.onChange` hands that to
  // `resetAuthState`, and a null user/profile returns above before the flag can
  // be written twice.
  useEffect(() => {
    if (!user || !profile || loading) return;
    if (profile.status !== 'banned') return;
    sessionStorage.setItem(makeStorageKey('banned_logout', 'guest'), 'true');
    // Details for the modal / /banned page — written here too, not only at
    // sign-in, so a mid-session ban carries the same explanation. The
    // profile row is a forum read the server may already refuse for a
    // banned caller; rec.ban_* on the auth-store snapshot is the fallback
    // and /me (attempted below by the interstitial path) is authoritative.
    try {
      const rec = pb.authStore.record;
      sessionStorage.setItem(makeStorageKey('ban_details', 'guest'), JSON.stringify({
        reason: rec?.ban_reason || '',
        until: rec?.ban_until || '',
      }));
    } catch { /* private mode */ }
    logout(true);
  }, [user, profile, loading, logout]);

  // MAINTENANCE EVICTION (owner ruling 2026-12-10, matrix in PROJECT_SPEC).
  //
  // When an admin switches maintenance ON mid-session, a signed-in
  // non-admin is signed OUT (the account is not punished — the forum is
  // closed to members) with the one-shot maintenance modal flag; behind
  // the wall the membership lands on /maintenance (flag maintenance_wall,
  // which still arms the modal once). Admins (ADMIN_ACCESS) stay. A GUEST
  // is untouched: with the wall off they keep spectating the public part
  // (the server admits guest reads — gate.go), with the wall on they are
  // already on a gate page by routing. ProtectedRoute's gate 2 mirrors
  // the routing half; this effect owns the sign-out and the flag.
  const maintenanceEvictedRef = useRef(false);
  useEffect(() => {
    if (!user || !profile || loading) return;
    const maintenanceOn = gate?.maintenanceMode ?? settings.maintenanceMode;
    if (!maintenanceOn) {
      maintenanceEvictedRef.current = false;
      return;
    }
    // ADMIN_ACCESS is read from the effective-permissions projection
    // directly, NOT via hasPermission(): that callback is declared far
    // below this effect (line ~1756), and referencing it here — even only
    // in the deps array — hits the temporal dead zone on render. The
    // projection is the same server answer hasPermission reads, so the
    // check means exactly the same thing.
    //
    // The projection must belong to THIS user before it may judge them.
    // Two shapes of "not answered yet" both wait here: an empty list (the
    // one-shot /me answered with no permissions, or nothing has answered
    // at all), and a list tagged with a DIFFERENT uid (the guest poll's
    // answer, still in state from before this sign-in — evicting on it is
    // what signed ADMINS out: the admin's own answer had not landed, but
    // the guest's non-empty one had, and read as "signed in, not admin").
    // Wait for this user's own non-empty answer; the interstitial already
    // evicts a genuine non-admin in the login tick.
    if (effectivePermissions.uid !== user.uid) return;
    if (effectivePermissions.permissions.length === 0) return;
    if (effectivePermissions.permissions.includes(PERMISSIONS.ADMIN_ACCESS)) return;
    if (maintenanceEvictedRef.current) return;
    maintenanceEvictedRef.current = true;
    try {
      const whitelistOn = gate?.whitelistMode ?? settings.whitelistMode;
      sessionStorage.setItem(
        makeStorageKey(whitelistOn ? 'maintenance_wall' : 'maintenance_logout', 'guest'),
        'true',
      );
    } catch {
      // sessionStorage unavailable (private mode): the modal simply
      // never arms; the /maintenance page explains itself from the
      // bootstrap flags anyway.
    }
    // Full logout (server presence leave included): this account is still
    // authenticated, it is only no longer admitted — the leave route is
    // ungated for exactly that caller, and skipping it left the evicted
    // member in "online now" for a full presenceTTL.
    logout();
  }, [user, profile, loading, gate, settings.maintenanceMode, settings.whitelistMode, effectivePermissions, logout]);

  // THE DELETED-MEMBER EVICTION.
  //
  // A soft-deleted account is out of circulation, and the server enforces that
  // hard: the delete rotates the account's tokenKey, so every token it holds
  // stops verifying, and a group-level gate refuses every mutating request
  // with 403. What the server CANNOT do is clear the browser's copy of the
  // session.
  //
  // Without this the member sits on a forum that silently refuses everything:
  // the shell renders, the lists come back empty, the composer 403s on submit,
  // and nothing says why. That is the "silent failure" AGENTS.md forbids, and
  // it is exactly the failure the BAN path above already learned to avoid.
  //
  // The flag is written BEFORE the eviction and is NOT cleared on mount (the
  // modal removes it on hide), so the explanation survives the redirect and
  // the page transitions in between. Guest-scoped, not uid-scoped — same reason
  // as the ban flag above, and the same key `pocketbase.js` writes on a dead session.
  //
  // `logout(true)` skips only the SERVER presence leave: the delete command
  // already evicted the account server-side, and a deleted caller's token
  // no longer verifies — the client call could only fail. The local
  // heartbeat stop still runs.
  useEffect(() => {
    if (!user || !profile || loading) return;
    if (profile.status !== 'deleted') return;
    sessionStorage.setItem(makeStorageKey('deleted_logout', 'guest'), 'true');
    logout(true);
  }, [user, profile, loading, logout]);

  // applyOwnAvatarUrl writes a CONFIRMED avatar change into the caller's own
  // state — the same write-back updateProfile does for the other fields.
  //
  // The value must come from the upload/delete response (the /api/files path
  // the server stored), never from the form: the form carries the RESOLVED
  // absolute URL, and writing that over the stored file path is exactly what
  // confirmedProfilePatch refuses to do for avatar_url — except for a staged
  // by-URL avatar, which updateProfile carries in `body` only after the
  // server validated and stored it. The FILE avatar never travels through
  // PATCH /me/profile — the upload/delete IS the save.
  //
  // The profile cache is invalidated FIRST: authStore.save fires onChange,
  // syncUserFromAuthStore re-reads the row through refreshOwnProfile, and a
  // 30-second-old cached read would hand the stale avatar_url straight back
  // into profile, undoing this write a moment later.
  const applyOwnAvatarUrl = useCallback((avatarUrl) => {
    if (!user) return;
    const next = avatarUrl || '';
    invalidateUserProfileCache(user.uid);
    const record = pb.authStore.record;
    if (record) {
      pb.authStore.save(pb.authStore.token, { ...record, avatar_url: next });
    }
    setUser(prev => (prev ? { ...prev, photoURL: next } : prev));
    setProfile(prev => (prev ? { ...prev, avatar_url: next } : prev));
  }, [user]);

  // applyOwnHeroUrl is applyOwnAvatarUrl for the profile hero: the confirmed
  // /api/files path (or external URL) from the upload/delete response is
  // written into the auth-store snapshot and profile state, so the edit form
  // (seeded from `profile`) and the public preview (seeded from the same
  // profile read) both show the new banner instead of the pre-upload value.
  // The cache is invalidated first for the same reason as the avatar's.
  const applyOwnHeroUrl = useCallback((heroUrl) => {
    if (!user) return;
    const next = heroUrl || '';
    invalidateUserProfileCache(user.uid);
    const record = pb.authStore.record;
    if (record) {
      pb.authStore.save(pb.authStore.token, { ...record, hero_url: next });
    }
    setProfile(prev => (prev ? { ...prev, hero_url: next } : prev));
  }, [user]);

  // updateProfile saves the profile form.
  //
  // It used to merge everything into local state and call nothing for your own
  // account, so a changed status line, bio or nickname looked saved and vanished
  // on reload. Editing somebody ELSE went to the admin endpoint, which requires
  // admin_access and whose body only carries role and status — a moderator got a
  // 403 and an admin got a 200 that silently dropped every field.
  //
  // Each group now goes to the command that actually owns it:
  //
  //   nickname → its own command, because renaming is audited with the old AND
  //              new value and bounded by the rank matrix (a moderator may only
  //              rename strictly lower accounts). Sending it as a profile field
  //              would lose both the audit and the rank rule.
  //   profile  → /me/profile or /users/{id}/profile
  //   settings → the existing settings command, which REPLACES the object
  //
  // Sequential, not parallel: two PATCHes to the same row can interleave, and a
  // failure in the second must not leave the caller believing nothing saved.
  const updateProfile = useCallback(async (newData, targetUid = null) => {
    if (!user) return;
    const finalUid = targetUid || user.uid;
    const isOwn = finalUid === user.uid;

    const { nickname, ...rest } = newData;
    const body = {};
    // Holds the settings object the server stored, so the optimistic merge below
    // can adopt it instead of the form's partial one.
    let savedSettings = null;
    // `avatar_url`/`hero_url` are in this list ONLY for a staged by-URL picture:
    // ProfilePage adds it from pendingAvatarUrl (a remote URL the server
    // validates and stores), never from the account form — the form carries
    // the RESOLVED absolute URL, and sending that would write it over the
    // stored file path. A file avatar never arrives here; its PUT is the save.
    for (const key of ['status_line', 'bio', 'location', 'birthday', 'occupation', 'interests', 'contacts', 'avatar_url', 'hero_url']) {
      if (rest[key] !== undefined) body[key] = rest[key];
    }

    if (Object.keys(body).length > 0) {
      await sendApi(
        isOwn ? '/api/aerun/me/profile' : `/api/aerun/users/${finalUid}/profile`,
        { method: 'PATCH', body }
      );
    }

    if (nickname !== undefined && nickname !== null && String(nickname).trim() !== '') {
      await sendApi(
        isOwn ? '/api/aerun/me/nickname' : `/api/aerun/users/${finalUid}/nickname`,
        { method: 'PATCH', body: { nickname: String(nickname).trim() } }
      );
    }

    if (newData.settings && isOwn) {
      savedSettings = await updateSettings(newData.settings);
    }

    // Only AFTER the server confirmed, so a rejected save cannot leave the UI
    // showing a nickname the database does not hold.
    //
    // THE NICKNAME IS PART OF THIS MERGE, and its absence was the reported bug.
    // It is destructured out above only to route it to its own audited command;
    // nobody put it back, so every save left `profile.nickname` at its old value
    // while the database moved on. ProfilePage seeds its form from `profile`, so
    // re-opening your own Settings tab showed the nickname you had just replaced.
    // `displayName` travels with it because normalizeUserProfile publishes both and
    // the form reads `nickname || displayName`.
    //
    // The merged object is RETURNED so the caller can re-seed its form from what
    // the server confirmed rather than from what was typed — the two differ
    // whenever the server normalises a value, and the form must show the former.
    if (isOwn) {
      // `settings` is deliberately EXCLUDED from the optimistic merge below.
      // `newData.settings` is the account FORM's object — an enumeration of the
      // fields that form happens to know — and spreading it over `prev` threw
      // away the complete settings the server had just returned. Every key the
      // form does not mention (member_view_style, show_footer, …) vanished from
      // local state, so the NEXT save sent a body missing them, and because
      // PUT /me/settings replaces wholesale, the second save destroyed them on
      // the server too. That is the reported loss of account data.
      const { settings: _formSettings, ...rest } = newData;
      void _formSettings;
      const merged = {
        ...profile,
        ...rest,
        ...(nickname ? { nickname, displayName: nickname } : {}),
        ...(savedSettings ? { settings: savedSettings } : {}),
      };

      // Merge into React state fixes THIS TAB. The auth store is what a reload
      // replays — PocketBase restores it from localStorage, and no profile
      // command writes through PocketBase — so a merged-but-unpersisted profile
      // comes back old on the next F5. That was the reported "saved, reloaded,
      // the inputs are the previous values" bug: the card reads the row live
      // through subscribeToUser and showed the new name, the form is seeded from
      // `profile` and showed the old one.
      //
      // setLastSelectedMask already writes back for exactly this reason; a saved
      // profile has to do the same, and with the same discipline — only what the
      // server CONFIRMED, which is why the patch is built from `body`, the
      // nickname and the returned settings rather than from the form object.
      const record = pb.authStore.record;
      if (record) {
        const nextRecord = { ...record, ...confirmedProfilePatch({ body, nickname, savedSettings }) };
        const changed = Object.keys(nextRecord)
          .some(key => JSON.stringify(nextRecord[key]) !== JSON.stringify(record[key]));
        if (changed) {
          // Also fires the store's change callbacks, so `profile` is rebuilt from
          // the record that was actually just written.
          pb.authStore.save(pb.authStore.token, nextRecord);
        }
      }

      setProfile(merged);
      return merged;
    }
    // Somebody else's account. The profile page renders its preview (and seeds
    // its edit form) from `viewedProfile`, but subscribeToUser is a ONE-SHOT
    // read — whoever assumed it "refreshes" after a save was wrong, because
    // that realtime subscription was removed: nothing refetches the row when
    // the page stays mounted. So a foreign save used to leave the preview (and
    // the form seed) showing the pre-save snapshot until the page was left and
    // re-entered.
    //
    // Two things happen BEFORE returning, in the same order the own-writeback
    // above uses:
    //   1. the 30-second profile cache entry for that account is dropped, so
    //      the caller's forced re-read below hits the server instead of
    //      replaying the pre-write row;
    //   2. the CONFIRMED patch (the profile body fields plus the nickname the
    //      nickname command stored) is returned, so the caller can re-seed its
    //      form from what the server confirmed — exactly like the own path.
    // The caller's OWN profile/settings stay untouched: `profile` is the
    // editor's account, and a foreign edit must not bleed into it.
    invalidateUserProfileCache(finalUid);
    return confirmedProfilePatch({ body, nickname, savedSettings: null });
  }, [user, profile, updateSettings]);

  // setLastSelectedMask records which mask the author is posting as.
  //
  // WHY THIS EXISTS SEPARATELY. The picker used to call
  // `updateUser(uid, { last_selected_character_id })` from api/forum.js, which
  // PATCHes /me/profile correctly — and then nothing else. The value the picker
  // READS back is `profile.last_selected_character_id`, and `profile` is built
  // from `pb.authStore.record`, which that raw fetch never touches. So the write
  // landed in the database while the read kept answering with whatever was in
  // the auth store at SIGN-IN time: the picker offered a mask the author had not
  // chosen in weeks, and a full page reload did not help, because PocketBase
  // restores the auth store from localStorage and nothing had ever refreshed it.
  //
  // The optimistic merge alone would only paper over the current tab; writing
  // the record back through authStore.save() is what makes it survive a reload,
  // and it fires the store's change callbacks, so `profile` is rebuilt from the
  // record that was actually just written.
  //
  // The server response is authoritative: on a successful save the picker
  // re-renders from the profile the server holds, so a rejected write cannot
  // leave the toggle naming a mask the database never accepted.
  const setLastSelectedMask = useCallback(async (characterId) => {
    if (!user?.uid) return;
    const id = characterId || '';
    await sendApi('/api/aerun/me/profile', {
      method: 'PATCH',
      body: { last_selected_character_id: id }
    });
    // Saved only AFTER the server confirmed, for the same reason updateProfile
    // merges late: a refused write must not leave the picker showing a mask the
    // database does not hold.
    const record = pb.authStore.record;
    if (record && record.last_selected_character_id !== id) {
      pb.authStore.save(pb.authStore.token, { ...record, last_selected_character_id: id });
    }
    // The online list shows the active mask — push it into presence right
    // away instead of waiting for the next beat.
    updateRtdbActiveCharacter(user.uid, id || null).catch(() => {});
  }, [user?.uid]);

  // ONE refresh in flight at a time, with at most ONE queued behind it.
  //
  // There was no guard here at all, so two callers could read the forum at once
  // and whichever RESPONDED LAST won — not whichever asked first. That is a
  // correctness bug, not a cost one: a mutation's refresh (scheduled 1.5s after a
  // post) racing an identity-change refresh, with the slower response carrying
  // counters computed before the post, would repaint the index with the older
  // numbers after the newer ones had already landed.
  //
  // Joining the in-flight read instead of starting a second would be wrong for the
  // mutation case — it would return the answer fetched BEFORE the write, which is
  // precisely the stale answer above. So a request arriving mid-flight QUEUES, and
  // runs once the current read settles. Two callers still cost two reads, but they
  // cost two SEQUENTIAL reads, and the last one is the one that sticks.
  //
  // This is the same shape shared-poll already uses for the same reason, and it is
  // also why the dev network log shows these requests twice: React StrictMode
  // double-invokes mount effects, and this effect has no cleanup, so it fires
  // twice on load. That doubling is a development artifact, not a second
  // independent source — do not "fix" it by removing the effect.
  const forumRefreshInFlightRef = useRef(false);
  const forumRefreshQueuedRef = useRef(false);

  const refreshForumState = useCallback(async (force = false, showLoading = false) => {
    // The one choke point for forum reads. Refuse unless the gate has
    // DECIDED admission (gateMode === false): at null the bootstrap has
    // not landed yet, so asking is exactly the cold-start leak (restored
    // effects firing before the /gate answer), and at true the wall
    // refuses anyway. Every caller — effects here, pages via context —
    // is covered by this one check instead of a guard per call site.
    if (gateModeRef.current !== false) return;
    const now = Date.now();
    if (!force && now - lastForumRefreshTimeRef.current < FORUM_REFRESH_COOLDOWN_MS) {
      return;
    }
    lastForumRefreshTimeRef.current = now;

    if (forumRefreshInFlightRef.current) {
      forumRefreshQueuedRef.current = true;
      return;
    }
    forumRefreshInFlightRef.current = true;

    // Only display full-page skeleton if requested or if initial categories are not loaded yet.
    // Background polling / realtime signal refreshes must never flash skeletons.
    const shouldShowLoading = showLoading || (!categoriesRef.current || categoriesRef.current.length === 0);
    if (shouldShowLoading) {
      setForumStateLoading(true);
    }
    setForumStateError(null);

    try {
      do {
        forumRefreshQueuedRef.current = false;
        const data = await fetchSecuredMainPageData();
        if (data?.categories) setCategories(data.categories);
        if (data?.categoryGroups) setCategoryGroups(data.categoryGroups);
        if (data?.stats) setForumStats(data.stats);
        if (data?.dailyActiveUsers) setDailyActiveUsers(data.dailyActiveUsers);
      } while (forumRefreshQueuedRef.current);
    } catch (err) {
      console.warn('[refreshForumState err]', err);
      setForumStateError(err);
    } finally {
      forumRefreshInFlightRef.current = false;
      if (shouldShowLoading) {
        setForumStateLoading(false);
      }
    }
  }, []);

  // Re-read the forum whenever WHO is asking changes.
  //
  // This was a mount-only effect, so the forum state was frozen at whatever
  // identity happened to be signed in when the provider mounted. The symptoms
  // were all one bug with different faces: after logging out the stats panel
  // still named the members who had been online, and a category the previous
  // account could see stayed on the index — because /api/aerun/categories is
  // filtered by canViewCategory on the SERVER, and the guest was being handed
  // the admin's list.
  //
  // `force` is mandatory here rather than left to the cooldown: a role change or
  // a sign-out is precisely the moment a stale answer is wrong, and the cooldown
  // exists only to damp bursts of ordinary polling.
  //
  // Role is part of the key, not just the uid, because a role change alters the
  // answer without changing who is asking. The status is included for the same
  // reason: `pending` and `banned` narrow what the server will return, and
  // moderation can change either while the tab sits open.
  //
  // `updated` is deliberately NOT a dependency. It changes on every profile
  // keystroke-driven save, and re-reading the forum because a status line was
  // edited would be a request per save for a list that did not change.
  const identityKey = `${user?.uid || ''}|${profile?.role || ''}|${profile?.status || ''}`;

  useEffect(() => {
    // The restore gate keeps the '||' pre-restore key from firing a read that
    // the real identity then has to repeat.
    if (!restored) return;
    // Behind the wall the forum index/stats are refused server-side; do
    // not ask at all (a 403 here would only paint an error state).
    // `!== false` also holds the null window: restored can settle before
    // the bootstrap lands, and this effect must not ask in between.
    // (refreshForumState itself refuses too — belt and braces.)
    if (gateMode !== false) return;
    refreshForumState(true);
  }, [identityKey, refreshForumState, restored, gateMode]);

  // Members leaving the online list are the OTHER half of the sign-out symptom,
  // and they arrive through a different channel: `activeUsers` is fed by the
  // presence snapshot, not by fetchSecuredMainPageData. Refreshing the forum
  // state does not touch it.
  //
  // The heartbeat stops the moment the session ends, so the previous account
  // stays in the panel for the presence TTL (~75s) — which is why the sign-out
  // screenshot still shows a signed-in member online. Dropping the cached list
  // immediately makes the panel agree with the navbar, which already shows the
  // guest state; the next snapshot repopulates it with whoever is actually
  // online, and by then the departed account is gone from that too.
  useEffect(() => {
    if (user?.uid) return;
    setActiveUsers([]);
  }, [user?.uid]);

  const scheduleForumStateRefresh = useCallback((delayMs = 1500) => {
    const timer = setTimeout(() => {
      refreshForumState(true);
      forumRefreshTimersRef.current.delete(timer);
    }, delayMs);
    forumRefreshTimersRef.current.add(timer);
  }, [refreshForumState]);

  // Realtime updates for forum state (categories, last posts, counters, stats).
  //
  // When another member posts in a topic, the backend emits `realtimeSignalTopicPost`
  // ("topic.post") through `realtime_signals`.
  //
  // To avoid spamming network reads during active multi-topic conversations,
  // incoming signals coalesce with a 3.5s trailing debounce and an 8s max-wait cap.
  // Inactive (hidden) tabs do not poll or fetch; they perform a single quiet
  // refresh on return.
  const forumDebounceTimerRef = useRef(null);
  const forumMaxWaitTimerRef = useRef(null);
  const needsForumRefreshOnVisibleRef = useRef(false);

  useEffect(() => {
    // Behind the wall there is no realtime stream to listen to and no
    // forum state to refresh: subscribing would only open the signals
    // socket (and its first poll) for a caller the gate refuses anyway.
    // `!== false` also holds the null window (bootstrap in flight).
    if (gateMode !== false) return undefined;
    const triggerDebouncedForumRefresh = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        needsForumRefreshOnVisibleRef.current = true;
        return;
      }

      if (!forumMaxWaitTimerRef.current) {
        forumMaxWaitTimerRef.current = setTimeout(() => {
          if (forumDebounceTimerRef.current) {
            clearTimeout(forumDebounceTimerRef.current);
            forumDebounceTimerRef.current = null;
          }
          forumMaxWaitTimerRef.current = null;
          refreshForumState(true, false);
        }, 8000);
      }

      if (forumDebounceTimerRef.current) {
        clearTimeout(forumDebounceTimerRef.current);
      }
      forumDebounceTimerRef.current = setTimeout(() => {
        if (forumMaxWaitTimerRef.current) {
          clearTimeout(forumMaxWaitTimerRef.current);
          forumMaxWaitTimerRef.current = null;
        }
        forumDebounceTimerRef.current = null;
        refreshForumState(true, false);
      }, 3500);
    };

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible' && needsForumRefreshOnVisibleRef.current) {
        needsForumRefreshOnVisibleRef.current = false;
        refreshForumState(true, false);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    let pollInterval = null;
    const startFallbackPolling = () => {
      if (pollInterval) return;
      pollInterval = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          return;
        }
        refreshForumState(true, false);
      }, 60000);
    };

    const stopFallbackPolling = () => {
      if (pollInterval) {
        clearInterval(pollInterval);
        pollInterval = null;
      }
    };

    let unsubRealtime = null;
    if (canReceiveSignals()) {
      unsubRealtime = subscribeToRealtimeSignals(
        (topic) => {
          if (topic === 'topic.post' || topic === 'presence.update') {
            triggerDebouncedForumRefresh();
          }
        },
        () => {
          // The stream is dead, so polling takes over — but its first tick is
          // 60s out, and a member who just lost realtime should not wait a
          // minute for freshness. Re-read once, now; the interval covers the
          // ticks after that. refreshForumState is in-flight-guarded, so a
          // second dead report for the same drop costs a queued re-read, not
          // a storm.
          refreshForumState(true, false);
          startFallbackPolling();
        },
        (connected) => {
          if (connected) {
            stopFallbackPolling();
          } else {
            // Same catch-up as onDead: the SDK reported the drop, so the
            // member is already on polling terms — do not make them wait for
            // the first 60s tick.
            refreshForumState(true, false);
            startFallbackPolling();
          }
        }
      );
    } else {
      startFallbackPolling();
    }

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (forumDebounceTimerRef.current) {
        clearTimeout(forumDebounceTimerRef.current);
        forumDebounceTimerRef.current = null;
      }
      if (forumMaxWaitTimerRef.current) {
        clearTimeout(forumMaxWaitTimerRef.current);
        forumMaxWaitTimerRef.current = null;
      }
      stopFallbackPolling();
      unsubRealtime?.();
    };
  }, [user?.uid, refreshForumState, gateMode]);

  const applyForumState = useCallback((data) => {
    if (!data) return;
    if (Array.isArray(data.categories)) setCategories(data.categories);
    if (Array.isArray(data.categoryGroups)) setCategoryGroups(data.categoryGroups);
    if (data.stats) setForumStats(data.stats);
  }, []);

  // The optimistic post-count bump was a Firestore-era local patch for the
  // F-18: the last-post argument used to carry a flat author_* object; the
  // function ignores it — it only stamps the ref that tells applyForumState
  // to trust the incoming snapshot. Counts and last-post cells now come back
  // from the server on every poll, so the optimistic update is not just
  // redundant — it would briefly show a number the backend has not agreed
  // to yet. The ref stamp stays: it is what tells applyForumState to trust
  // the incoming snapshot.
  const updateLocalTopicLastPost = useCallback((topicId) => {
    if (!topicId) return;
    lastOptimisticForumUpdateRef.current = Date.now();
  }, []);

  const updateLocalTopicPostsCount = useCallback((_topicId, _delta) => {}, []);

  const markTopicRead = useCallback(async (topicId, offset = null, lastVisiblePostId = null, isTopicEnd = false) => {
    if (!user?.uid || !topicId) return;
    const now = Date.now();
    // Only move the read cursor forward, never backward. Going back to an
    // earlier page must not overwrite the read position set by a later page —
    // otherwise goLast resolves against the older cursor and drops the user
    // onto a page they already read instead of the last page.
    //
    // However, if the visit is at the topic's end (isTopicEnd), an existingOffset
    // that exceeds offset is either poisoned/inflated from a previous page race
    // or reflects deleted posts that shrank the topic. In that case the cursor
    // must advance rather than deadlock.
    // Furthermore, the server already enforces monotonic forward-only cursor
    // advancement based on post creation timestamp (applyTopicReadStateUpdate).
    const existing = readMapRef.current[topicId];
    const existingOffset = existing?.offset ?? null;
    if (offset !== null && existingOffset !== null && offset < existingOffset && !isTopicEnd) {
      // We are not moving the server cursor here, so there is nothing to
      // refresh on the client — the server state is already correct. Do not
      // touch refreshUnreadCounts/refreshUnreadTopics, or we risk overwriting a
      // just-arrived correct 0 with a stale cached 1 from an earlier visit.
      return;
    }
    // Update ref immediately so rapid subsequent calls in the same tick don't double-fire
    readMapRef.current[topicId] = offset !== null ? { timestamp: now, offset } : now;
    setReadMap(prev => ({
      ...prev,
      [topicId]: offset !== null ? { timestamp: now, offset } : now,
    }));
    setCategories(prev => (Array.isArray(prev) ? prev.map(c => (
      c.last_post_topic_id === topicId ? { ...c, unread: false } : c
    )) : prev));

    // The server cursor is pinned to (created, id) of last_visible_post_id, so
    // a second POST whose body carries the SAME post id cannot move anything —
    // it is a byte-for-byte no-op. Two entry-path callers legitimately pin the
    // same cursor: Effect 15 (posts displayed) and the jump-scroll effect
    // (?post= / ?goLast=1 landing) both compute it from the last rendered
    // post, with offsets that differ by one. The in-flight map below only
    // collapses CONCURRENT callers, and the second call usually lands after
    // the first POST has completed — exactly the duplicate pair the network
    // log showed. This session-level record closes that gap. Only a pinned
    // cursor is deduplicated: a null lastVisiblePostId stamps "now", and
    // re-stamping later is NOT a no-op (it can swallow a reply that landed
    // between the stamps), so those stay retryable.
    const cursorKey = `${user.uid}:${topicId}`;
    if (lastVisiblePostId && recordedTopicReadCursorsRef.current.get(cursorKey) === lastVisiblePostId) {
      return;
    }

    // Single-flight deduplication per topic: if an identical visit is already
    // traveling, reuse its promise so back-to-back callers don't issue
    // concurrent duplicate POSTs. The key is the REQUEST BODY — offset is
    // local bookkeeping the server never sees, so keying on it (as this used
    // to) split identical bodies into two flights.
    const inFlightKey = `${topicId}:${lastVisiblePostId ?? ''}`;
    let visitPromise = inFlightTopicVisitsRef.current.get(inFlightKey);
    if (!visitPromise) {
      visitPromise = (async () => {
        try {
          const recorded = await apiRecordTopicVisit(user.uid, topicId, offset, lastVisiblePostId);
          if (recorded && lastVisiblePostId) {
            recordedTopicReadCursorsRef.current.set(cursorKey, lastVisiblePostId);
          }
        } finally {
          inFlightTopicVisitsRef.current.delete(inFlightKey);
        }
      })();
      inFlightTopicVisitsRef.current.set(inFlightKey, visitPromise);
    }
    await visitPromise;

    // The server state already moved, but the navbar badge, the tab title and
    // the /new-replies tab render the last POLLED values (15s / 20s ticks).
    // Re-read them now; the shared resources coalesce, so this costs one
    // request even when a signal-driven refresh is already pending.
    refreshUnreadCountersNow(user.uid);
  }, [user?.uid, refreshUnreadCountersNow]);

  // markAllRead sends the ids to the server, which owns the read state now.
  //
  // It used to write the localStorage map over `latestTopicsRef` — the top fifty
  // topics, regardless of whether this member could read them — so "mark
  // everything read" silently meant "mark the fifty newest read", and the badge,
  // which counted a different set, came straight back on the next poll.
  //
  // The caller passes the ids it is actually showing, which is why the signature
  // takes a list: the server can only mark what it is told, and refusing an id in
  // a category the caller may not read is a deliberate 403 there rather than a
  // quiet skip.
  // `_topicIds` is accepted but ignored: the caller (NewRepliesPage) still passes
  // `unreadTopics.map(t => t.id)`, which the read-contract script asserts on the
  // call site, but the server no longer trusts a client snapshot. See below.
  const markAllRead = useCallback(async (_topicIds = []) => {
    if (!user?.uid || isMarkingAllRead) return;

    setIsMarkingAllRead(true);
    try {
      // The server resolves the set itself (`all:true`) from the same predicate
      // that drives the feed and the counter, and echoes back the FULL list of
      // ids it marked. The page's ids are no longer sent: a client snapshot can
      // only ever be a partial, polled view, which is exactly how "mark all
      // read" left real unread topics — and their lit row indicators — behind.
      // The server's answer is what moves the state.
      const res = await apiMarkAllTopicsRead(user.uid);
      const ids = Array.isArray(res?.ids) ? res.ids.filter(Boolean) : [];

      // The local map still drives the page's own "unread" rendering, so it has to
      // move too — a server-only write would leave the rows the member just marked
      // still highlighted until the next full reload. It moves on the SERVER's
      // full set, so rows that were never on screen (page two, or posted after the
      // last poll) go dark here as well, matching the badge and the feed.
      const now = Date.now();
      ids.forEach(id => {
        readMapRef.current[id] = now;
      });
      setReadMap(prev => {
        const next = { ...prev };
        ids.forEach(id => { next[id] = now; });
        return next;
      });
      setCategories(prev => (Array.isArray(prev) ? prev.map(c => ({ ...c, unread: false })) : prev));
      apiRecordAllTopicVisits(user.uid, ids);
      // Same staleness as the single read above: the badge counts the whole
      // board server-side, so re-read it instead of waiting for the next tick.
      refreshUnreadCountersNow(user.uid);
    } finally {
      setIsMarkingAllRead(false);
    }
  }, [user?.uid, isMarkingAllRead, refreshUnreadCountersNow]);

  // Permission checks.
  //
  // THE ANSWER COMES FROM /me, NOT FROM THE ROLE REGISTRY.
  //
  // It used to resolve the caller's role in `roles` and read that role's
  // permission list — which is why GET /roles had to publish the full matrix to
  // everyone, guest included. Two consequences, both bad: the browser had a
  // second, independent copy of an authorization decision the server had already
  // made, and any drift between the two showed up as a button the server would
  // have refused anyway. Worse, the local copy is derived from the ROLE column
  // rather than from the effective set, so it ignored exactly the narrowing the
  // server applies for account status — a pending or banned account rendered
  // with the full chrome of its role.
  //
  // `/me` answers the same question with the answer the server would act on:
  // `profilePayload` sends `permissions: auth.PermissionValues(acc.Permissions)`,
  // where `acc` is already narrowed by role AND status. So this gate is now the
  // same fact the command layer enforces, not a re-derivation of it.
  //
  // WHAT THIS DOES NOT CHANGE: a client-side gate is still only what to RENDER.
  // Hiding a control is not refusing an action, and every write goes through a
  // command that re-checks. The difference is that the two can no longer
  // disagree.
  //
  // The registry fallback is kept deliberately, for the window before the first
  // `/me` answer lands — failing closed would blank the forum for every signed-out
  // visitor on every load. With subscribeToEffectivePermissions mounted it is a
  // genuine edge case rather than the normal path, which is what makes it safe to
  // trim the matrix out of GET /roles.
  const hasPermission = useCallback((perm, { category } = {}) => {
    // Global forum switch sits above role permissions and per-category overrides.
    if (perm === PERMISSIONS.USE_DICE && settings?.enableDice === false) {
      return false;
    }

    // The unverified-write-rights architecture (plan PLAN_UNVERIFIED_WRITE_RIGHTS_2026-10-21):
    // an account that cannot post globally (pending or unverified, non-staff)
    // may write ONLY where the category explicitly opens its override to `guest`.
    if (!canPostGlobally && category && (perm === PERMISSIONS.CREATE_TOPIC || perm === PERMISSIONS.POST_REPLY || perm === PERMISSIONS.CREATE_SCHEDULED_POSTS)) {
      const catId = typeof category === 'string' ? category : category?.id;
      if (catId) {
        const cat = categories.find(c => c.id === catId);
        const override = cat?.permissions?.[perm];
        if (Array.isArray(override) && override.includes('guest')) {
          return true;
        }
        return false;
      }
      return false;
    }

    // A category-level override can GRANT an action to a role that lacks it
    // globally: an admin enables posting in a specific category without
    // enabling it board-wide for the role. Without this, enabling a role's
    // right would force turning it off in every category individually — bad
    // UX. An absent override or the inherit marker means "follow the global
    // role setting"; root bypasses entirely.
    //
    // view_forum is excluded: the server already filters categories through
    // canViewCategory before they reach the client, so a client-side category
    // check for view_forum is redundant and can wrongly hide categories whose
    // permissions map lacks the key (e.g. empty categories). If the category
    // is in our list, the server already approved it — trust the server and
    // return true without any client-side right lookup.
    if (perm === PERMISSIONS.VIEW_FORUM && category) {
      return true;
    }
    if (category) {
      const catId = typeof category === 'string' ? category : category?.id;
      if (catId) {
        const cat = categories.find(c => c.id === catId);
        const override = cat?.permissions?.[perm];
        if (
          override !== undefined &&
          override !== null &&
          Array.isArray(override) &&
          !override.includes(INHERIT_ROLES)
        ) {
          // Explicit category role list: membership grants, non-membership
          // denies, even when the global right differs. An empty list is
          // root-only.
          const effectiveRoleId = user ? profile?.role || 'player' : 'guest';
          const isRoot = effectiveRoleId === 'root' || effectiveRoleId === CHIEF_ADMIN_ID;
          if (isRoot) return true; // root bypasses any explicit category override
          if (override.length === 0) {
            return isRoot; // root-only override
          }
          return override.includes(effectiveRoleId);
        }
        // No override or inherit marker → fall through to the global check.
      }
    }

    // Only the CURRENT user's own projection answers; a stale one tagged
    // with another uid (the guest poll from before a sign-in) must not
    // decide — it falls through to the role-registry fallback below, which
    // is the pre-answer behaviour this gate always had.
    const ownPermissions = effectivePermissions.uid === (user?.uid || null)
      ? effectivePermissions.permissions
      : [];
    if (ownPermissions.length > 0) {
      return ownPermissions.includes(perm);
    }

    if (!user) {
      const guestRole = roles.find(r => r.id === 'spectator') || DEFAULT_ROLES.find(r => r.id === 'spectator');
      return !!normalizePermissions(guestRole?.permissions).includes(perm);
    }

    const effectiveRoleId = profile?.role || 'player';
    if (effectiveRoleId === 'root' || effectiveRoleId === CHIEF_ADMIN_ID) return true;

    const userRole = roles.find(r => r.id === effectiveRoleId) || DEFAULT_ROLES.find(r => r.id === effectiveRoleId);
    return !!normalizePermissions(userRole?.permissions).includes(perm);
  }, [user, profile, roles, effectivePermissions, categories, canPostGlobally, settings?.enableDice]);

  const isUserOnline = useCallback((uid) => {
    if (!uid) return false;
    return activeUserIds.has(uid);
  }, [activeUserIds]);

  const isRootAdmin = isChiefAdmin(user?.email, profile?.role);

  const value = useMemo(() => ({
    user,
    profile,
    meRole,
    hasAssignedDesigns,
    setProfile,
    authError,
    isRootAdmin,
    settings,
    loading,
    readMap,
    readMapReady,
    categories,
    categoryGroups,
    forumStateLoading,
    forumStateError,
    gateMode,
    gate,
    unreadTopicsCount,
    dmUnread,
    activeDmConvId,
    setActiveDmConvId,
    isMarkingAllRead,
    markTopicRead,
    markAllRead,
    loginWithGoogle, loginWithProvider, loginWithTelegram,
    registerWithEmail,
    loginWithEmail,
    resetPassword,
    resendVerificationEmail,
    checkVerificationStatus,
    emailUnverified,
    setEmailUnverified,
    pendingEmail,
    isPendingApproval,
    canPostGlobally,
    logout,
    updateSettings,
    updateProfile,
    applyOwnAvatarUrl,
    applyOwnHeroUrl,
    setLastSelectedMask,
    recordActivity,
    refreshForumState,
    scheduleForumStateRefresh,
    applyForumState,
    forumStats,
    dailyActiveUsers,
    updateLocalTopicLastPost,
    updateLocalTopicPostsCount,
    hasPermission,
    permissionsReady,
    roles,
    activeUsers,
    activeUserIds,
    isUserOnline,
    PERMISSIONS,
    DEFAULT_ROLES
  }), [
    user, profile, meRole, hasAssignedDesigns, authError, isRootAdmin, settings, loading, gateMode, gate, readMap, readMapReady, categories, categoryGroups, forumStateLoading, forumStateError,
    unreadTopicsCount, dmUnread, activeDmConvId, setActiveDmConvId, isMarkingAllRead, markTopicRead, markAllRead,
    loginWithGoogle, loginWithProvider, loginWithTelegram, registerWithEmail, loginWithEmail, resetPassword,
    resendVerificationEmail, checkVerificationStatus, emailUnverified, pendingEmail, isPendingApproval, canPostGlobally, logout,
    updateSettings, updateProfile, applyOwnAvatarUrl, applyOwnHeroUrl, setLastSelectedMask, recordActivity, refreshForumState, scheduleForumStateRefresh, applyForumState, forumStats,
    dailyActiveUsers, updateLocalTopicLastPost, updateLocalTopicPostsCount, hasPermission, permissionsReady, roles, activeUsers,
    activeUserIds, isUserOnline
  ]);

  return (
    <AuthContext.Provider value={value}>
      {loading || gateMode === null ? (
        // DesignProvider mounts AROUND the preloader, not only under
        // children: it has to inject the active design's CSS/JS and
        // settle fonts BEFORE the release, and its own announce is
        // the readiness signal (Sprint 6). While the preloader holds,
        // `children` (which carries the app's own DesignProvider in
        // main.jsx) stays unmounted, so without this wrapper its
        // announce could never arrive — the release burned the full
        // 5000ms ceiling, then the CSS/font swap landed AFTER first
        // paint (post-verification brief). When loading clears, this
        // instance unmounts and main.jsx's DesignProvider mounts
        // fresh and re-announces into an already-finished listener —
        // harmless: finishLoading already ran, and re-injection is
        // idempotent (same style node, same script content).
        <DesignProvider>
          <LoadingPreloader />
        </DesignProvider>
      ) : children}
    </AuthContext.Provider>
  );
};

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, Link, useSearchParams } from 'react-router-dom';
import { Container, Row, Col, Card, Button, Table, Form, Image, Tabs, Tab, Badge, OverlayTrigger, Tooltip, Dropdown } from 'react-bootstrap';
import { useI18n } from '../contexts/I18nProvider';
import { useAuth } from '../contexts/AuthProvider';
import { SUPPORTED_LANGUAGES } from '../i18n/languages';
import { useTheme } from '../contexts/ThemeProvider';
import { User, Settings, LogOut, MessageSquare, TrendingUp, TrendingDown, Save, Lock, MessageCircle, Filter, MapPin, Cake, Briefcase, Heart, Share2, ClipboardList, Trash2, Bell, Volume2, Mail } from 'lucide-react';
import { playNotificationSound } from '../utils/notificationSound';
import { formatDeviceLabel } from '../utils/userAgent';
import ForumRoleBadge from '../components/common/ForumRoleBadge';
import ForumCharacterBadge from '../components/common/ForumCharacterBadge';
import { subscribeToCharacters, addCharacter, updateCharacter, deleteCharacter, uploadCharacterAvatar } from '../api/character';
import { checkNicknameExists, fetchUserPosts } from '../api/forum';
import { deleteUserPosts, fetchUsersContentCounts } from '../api/admin';
import { subscribeToUser } from '../api/auth-resources';
import ConfirmModal from '../components/common/ConfirmModal';
import { resolveField } from '../utils/text';
import ForumModal from '../components/common/ForumModal';
import AvatarUploader from '../components/common/AvatarUploader';
import { voteOnProfile, fetchReputationLogs, getProfileVote, deleteReputation, updateReputationComment } from '../api/reputation';
import { subscribeToDesigns, subscribeToDefaultDesigns } from '../api/designs';
import { builtinThemeLabel as cardBuiltinThemeLabel, visibleBuiltinThemeKeys } from '../utils/defaultDesignPicker';
import { resolveAvatarUrl, uploadMyAvatar, deleteMyAvatar, deleteUserAvatar, uploadUserAvatar } from '../api/avatars';
import { identityAvatar } from '../utils/identity';
import { useDesign } from '../contexts/DesignProvider';
import { invalidateAvatarCache } from '../components/common/ForumAuthorAvatar';
import ErrorCard from '../components/common/ErrorCard';
import Timestamp from '../components/common/Timestamp';
import BBCode from '../components/common/BBCode';

import { useToast } from '../contexts/ToastProvider';
import DirectMessages from '../components/dm/DirectMessages';
import ForumPagination from '../components/common/ForumPagination';
import ForumEmptyState from '../components/common/ForumEmptyState';
import Skeleton from '../components/common/Skeleton';
import SecurityTab from '../components/profile/SecurityTab';
import ProfileSkeleton from '../components/profile/ProfileSkeleton';
import { usePushNotifications } from '../hooks/usePushNotifications';


import { usePageTitle } from '../contexts/TitleProvider';
import ForumSpinner from '../components/common/ForumSpinner';

/**
 * Which account-form key belongs to which tab. The two Save buttons below
 * send only their own tab's keys (diffed against the last seed), so saving
 * the profile can never overwrite theme/language and vice versa. A new
 * field needs exactly one entry here — nothing else changes.
 *
 * `signature` is edited on the profile tab but STORED in settings, so it
 * travels inside a settings-only patch; `avatar_url` is in NEITHER list —
 * the file avatar applies through its own PUT at Save time (see
 * handleSaveProfileTab), and a staged by-URL avatar is added to `updates`
 * by that same function, never through the form diff: the form carries the
 * RESOLVED absolute URL, and persisting it would write a resolved URL over
 * the stored file path.
 */
const PROFILE_TAB_KEYS = ['nickname', 'status_line', 'bio', 'location', 'birthday', 'occupation', 'interests', 'contacts'];
const PROFILE_TAB_SETTINGS_KEYS = ['signature'];
const SETTINGS_TAB_KEYS = ['theme', 'language', 'rep_show_history', 'rep_show_comments', 'notif_topic_reply', 'notif_post_quoted', 'notif_reputation', 'notif_post_reaction', 'notif_new_registration', 'email_notif_dms', 'email_notif_topic_replies', 'soundEnabled', 'soundVolume', 'push_notifications_enabled', 'push_notifications_unfocused'];

/**
 * Mints a throwaway Storage slot for a mask that has not been saved yet.
 *
 * addDoc() only mints the Firestore id at save time, so a brand new mask has
 * no id to put in its path. It still must not share its path with anything —
 * a fixed 'new' slot would give every mask the user creates the very same
 * collision this bug is about.
 */
const newAvatarSlot = () =>
  `draft_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

/**
 * Storage object that holds one mask's avatar.
 *
 * WHY THE SLOT IS PART OF THE PATH. Every mask used to upload to the single
 * object `users/<uid>/characters/avatar`. Firebase keeps a download URL
 * working across an overwrite: getDownloadURL() returns the SAME url, token
 * and all, for the path before and after. A mask that had already saved that
 * url into its document therefore kept rendering it, so replacing the picture
 * on one mask silently repainted every other mask pointing at the same file.
 * One object per mask is the only way to keep them independent.
 */
const maskAvatarPath = (ownerUid, slot) =>
  `users/${ownerUid}/characters/${slot}_avatar`;

const ProfilePage = () => {
  const { uid } = useParams();
  const { t, lang, setLang } = useI18n();
  const { profile, hasPermission, PERMISSIONS, settings, updateProfile, applyOwnAvatarUrl, recordActivity, categories, scheduleForumStateRefresh } = useAuth();
  const { showToast } = useToast();
  const { setPageTitle } = usePageTitle();
  const {
    supported: pushSupported,
    subscribing: pushSubscribing,
    subscribedThisDevice: pushSubscribedThisDevice,
    devices: pushDevices,
    currentEndpoint: pushCurrentEndpoint,
    subscribe: pushSubscribe,
    unsubscribe: pushUnsubscribe,
    sendTestPush: pushSendTest,
    testing: pushTesting,
    error: pushError,
  } = usePushNotifications();
  // Result of the last test-push press: { sent, failed, error } or null.
  const [pushTestResult, setPushTestResult] = useState(null);
  // Live theme for seeding the form when the account holds no stored theme
  // (see buildAccountForm): never a hardcoded 'dark'.
  const { theme: liveTheme } = useTheme() || {};
  // Active design for the sidebar avatar fallback: a member without a photo
  // draws resolvedDesign.placeholderNoAvatar, or shapes when unset.
  const { resolvedDesign } = useDesign();

  const [characters, setCharacters] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editingChar, setEditingChar] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const setActiveTab = (k) => setSearchParams({ tab: k }, { replace: true });
  const [viewedProfile, setViewedProfile] = useState(null);

  // `pending`, `banned` and `deleted` are ACCOUNT STATUSES, not roles
  // (internal/auth), so they are read from the status column; only `spectator`
  // is a role. Testing them against role could never match, which left a
  // banned member with a full profile — the messaging button and the
  // reputation controls included.
  const isDeletedProfile = viewedProfile?.deleted === true;
  // A PENDING account is a member in everything but approval, so its profile
  // shows the same panels an approved member's does — the right column with
  // posts, masks, biography and reputation IS the profile (owner ruling
  // 2026-10-20). It used to be folded into the limited profile, and the
  // result was a bare card with nothing on it but the "write" button.
  //
  // What stays different is the account's own pending state, and only in the
  // one place where it is a real difference: it may not OPEN a direct
  // conversation (the server refuses that on the sender's status — a pending
  // member receives messages and answers inside a dialogue somebody opened
  // with them).
  const isPendingProfile = viewedProfile?.status === 'pending';
  const isLimitedProfile = viewedProfile?.status === 'banned'
    || viewedProfile?.role === 'spectator'
    || isDeletedProfile;
  const isOwn = profile?.uid === uid;
  const canEditNickname = isOwn ? hasPermission(PERMISSIONS.EDIT_SELF_NICKNAME) : hasPermission(PERMISSIONS.EDIT_OTHERS_NICKNAMES);
  const canEditAvatar = isOwn ? hasPermission(PERMISSIONS.EDIT_SELF_AVATAR) : hasPermission(PERMISSIONS.EDIT_OTHERS_AVATARS);
  const canEditStatus = isOwn ? hasPermission(PERMISSIONS.EDIT_SELF_STATUS) : hasPermission(PERMISSIONS.EDIT_OTHERS_STATUSES);
  const canEditSignature = isOwn ? hasPermission(PERMISSIONS.EDIT_SELF_SIGNATURE) : hasPermission(PERMISSIONS.EDIT_OTHERS_SIGNATURES);
  const canEditAnyAccount = isOwn || canEditNickname || canEditAvatar || canEditStatus || canEditSignature;
  const canDeleteUsers = !isOwn && hasPermission(PERMISSIONS.DELETE_USERS);

  // RES-01: profile-load failure state (see subscribeToUser's errorCallback
  // above). A network failure answers with `data: null` from the subscribe
  // function on every retry, so the page would render the same endless
  // skeleton forever. The explicit error lets the page render the ErrorCard
  // with a Retry button instead, and a retry that succeeds clears it.
  const [profileError, setProfileError] = useState(null);
  const [profileRetryNonce, setProfileRetryNonce] = useState(0);

  // A deleted profile shows no tab at all to a viewer without edit rights —
  // which would strand the "Delete all posts" button: its holder needs the
  // posts tab to reach it. The extension is scoped to deleted profiles
  // only, so banned and spectator profiles keep their old behaviour.
  const hasTabs = !isLimitedProfile || isOwn || canEditAnyAccount || (isDeletedProfile && canDeleteUsers);
  // A pending member lands on their OWN account tab: it is the one place where
  // they can do something (fill in the profile they are waiting to be
  // approved for). Everyone else sees the same default as for any profile.
  // A deleted profile renders only the posts tab (about/characters/
  // reputation need a non-limited profile, account is hidden for deleted),
  // so any other tab would point at nothing — force 'posts' for staff.
  const activeTab = isDeletedProfile && hasTabs ? 'posts' : (searchParams.get('tab')
    || (isOwn && isPendingProfile ? 'account'
      : (!isLimitedProfile ? 'characters' : (isOwn || canEditAnyAccount ? 'account' : ''))));

  const [savingAccount, setSavingAccount] = useState(false);

  // Form State for User Account
  //
  // `theme`/`language` initial values are the LIVE values (what the forum
  // shows right now), never hardcoded 'dark'/'en': the seed effect below
  // re-seeds from buildAccountForm on mount, this only covers first paint.
  const [accountFormData, setAccountFormData] = useState({
    nickname: '',
    status_line: '',
    avatar_url: '',
    theme: liveTheme || 'dark',
    language: lang || 'en',
    signature: '',
    rep_show_history: true,
    rep_show_comments: true,
    bio: '',
    location: '',
    birthday: '',
    occupation: '',
    interests: '',
    contacts: '',
    notif_topic_reply: true,
    notif_post_quoted: true,
    notif_reputation: true,
    notif_post_reaction: true,
    notif_new_registration: true,
    email_notif_dms: true,
    email_notif_topic_replies: true,
    soundEnabled: false,
    soundVolume: 40,
    push_notifications_enabled: true,
    push_notifications_unfocused: false
  });

  // Reputation Voting State
  const [showRepModal, setShowRepModal] = useState(false);
  const [repComment, setRepComment] = useState('');
  const [repValue, setRepValue] = useState(1);

  const [designs, setDesigns] = useState([]);
  const [defaultDesigns, setDefaultDesigns] = useState([]);

  // The picker lists are LIST SUMMARIES (id/name/show_in_list/bg_default_url/
  // is_active/base_theme) — everything the picker renders (names, visibility,
  // active flags). Applying a theme never fetches a list: saving the choice
  // changes profile.settings.theme, and DesignProvider then fetches that ONE
  // theme with a single-record GET; on reload the theme comes from the
  // settings endpoint (activeDesign).
  useEffect(() => {
    const unsubDesigns = subscribeToDesigns(setDesigns);
    const unsubDefaults = subscribeToDefaultDesigns(setDefaultDesigns);
    return () => {
      unsubDesigns();
      unsubDefaults();
    };
  }, []);

  // Built-in theme names come from the default-design cards and can change;
  // the dictionary label is the fallback while the cards are loading. A card
  // hidden from the list (showInList false) is hidden from the picker too —
  // unless the cards have not loaded yet, in which case all three show.
  // Shared with the Navbar guest picker (src/utils/defaultDesignPicker.js).
  const builtinThemeLabel = (key) => cardBuiltinThemeLabel(defaultDesigns, t, key);
  const builtinThemeVisible = (key) => visibleBuiltinThemeKeys(defaultDesigns).includes(key);

  const [submittingRep, setSubmittingRep] = useState(false);
  const [repLogs, setRepLogs] = useState([]);
  const [totalRepLogs, setTotalRepLogs] = useState(0);
  const [currentPageRep, setCurrentPageRep] = useState(1);
  const [loadingRepLogs, setLoadingRepLogs] = useState(false);
  const REP_PER_PAGE = 20;
  const [myVote, setMyVote] = useState(null);
  const [editingLogId, setEditingLogId] = useState(null);
  const [editLogComment, setEditLogComment] = useState('');
  const [savingLogComment, setSavingLogComment] = useState(false);
  const [userPosts, setUserPosts] = useState([]);
  const [totalUserPosts, setTotalUserPosts] = useState(0);
  const [currentPagePosts, setCurrentPagePosts] = useState(1);
  const [loadingUserPosts, setLoadingUserPosts] = useState(false);
  const [postFilter, setPostFilter] = useState('all');
  const POSTS_PER_PAGE = 10;

  // Confirm Modal State
  const [confirmState, setConfirmState] = useState({
    show: false,
    onConfirm: () => { },
    title: '',
    message: ''
  });



  // Form State for Character
  const [formData, setFormData] = useState({
    name: '',
    status_line: '',
    avatar_url: '',
    signature: ''
  });

  // Which Storage object this mask's avatar belongs to. Held in state (not
  // derived from editingChar at upload time) so that a mask opened for editing
  // keeps its own slot, and an unsaved mask gets a fresh one instead of
  // inheriting whatever the previously edited mask was using.
  const [avatarSlot, setAvatarSlot] = useState(() => newAvatarSlot());
  
  // Tracks what the account form was last seeded from — the profile uid AND the
  // seeded values — so background syncs that do not touch the form (a last_seen
  // write, a presence heartbeat) cannot overwrite in-progress edits, while a
  // genuine change from the server does reach the inputs.
  const lastInitRef = useRef(null);

  useEffect(() => {
    const unsubscribe = subscribeToCharacters(uid, setCharacters);
    const unsubProfile = subscribeToUser(
      uid,
      (data) => {
        setViewedProfile(data);
        // Clear the error when a fresh fetch succeeds, so a retry that
        // succeeded clears the error card with it.
        setProfileError(null);
        if (data) {
          setPageTitle(data.nickname || data.email || t('profile.title', 'Профиль'));
        }
      },
      (err) => {
        // RES-01: only transport failures (status 0) and 5xx responses
        // reach this branch. A 404 is answered by the server as
        // `data: null` without an error, so it renders as "no profile"
        // rather than as a retryable failure — which is the honest
        // distinction the plan asks for, kept by reading the error here.
        setProfileError(err);
        console.error('[ProfilePage] fetchUserProfile failed:', err);
      }
    );

    if (profile && profile.uid !== uid) {
      getProfileVote(profile.uid, uid).then(setMyVote).catch(console.error);
    } else {
      setMyVote(null);
    }

    return () => {
      unsubscribe();
      unsubProfile();
    };
    // Deps are the IDENTITIES, not the object. `profile` gets a new identity
    // on every AuthProvider write (the own-profile refresh on every boot sync),
    // so depending on the object re-ran this whole effect — and with it the
    // subscribeToUser/subscribeToCharacters pair and the votes read — for
    // state that had not changed. What this effect needs from the viewer is
    // its uid and whether this is the viewer's own row, so those (plus the
    // viewed uid) are the deps.
  // `t` is deliberately NOT a dep: useI18n re-creates it whenever its provider
  // re-renders, and that happens on AuthProvider's own-profile write — the
  // exact write this effect is trying to ignore. The translation it needs is
  // a static fallback string, so re-running for it only re-issued the
  // subscribeToUser/subscribeToCharacters/votes reads.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, profile?.uid, setPageTitle, profileRetryNonce]);

  // Tracks if we've already done the initial seek for a deep-linked log
  const didSeekRef = useRef(false);
  const lastFetchedPageRef = useRef(null);

  // Reset seek flag whenever the viewed profile changes
  useEffect(() => { 
    didSeekRef.current = false; 
    lastFetchedPageRef.current = null;
  }, [uid]);

  // Fetch reputation logs paginated
  useEffect(() => {
    if (!uid || activeTab !== 'reputation') return;

    const highlightLog = searchParams.get('log');

    // On the very first load when a deep-link ?log= is present, pass seekLogId
    // so the function resolves the correct page automatically.
    const seekLogId = (highlightLog && !didSeekRef.current) ? highlightLog : null;

    // If we have already fetched this page as part of the seek resolution, skip fetching it again.
    if (!seekLogId && lastFetchedPageRef.current === currentPageRep) {
      lastFetchedPageRef.current = null;
      return;
    }

    if (seekLogId) didSeekRef.current = true;

    let isMounted = true;
    const fetchLogs = async () => {
      setLoadingRepLogs(true);
      try {
        const result = await fetchReputationLogs(uid, seekLogId ? 1 : currentPageRep, REP_PER_PAGE, seekLogId);
        if (isMounted) {
          setRepLogs(result.logs || []);
          // fetchReputationLogs names it `total` (reputation.js returns
          // { logs, total, hidden }); reading `totalCount` here yielded
          // undefined, so the pager always drew "1 of 0" and the reputation
          // tab looked empty however many rows came back.
          setTotalRepLogs(result.total || 0);
          
          if (result.page) {
            lastFetchedPageRef.current = result.page;
            // Sync page state if the function resolved a different page
            if (result.page !== currentPageRep) {
              setCurrentPageRep(result.page);
            }
          }
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (isMounted) setLoadingRepLogs(false);
      }
    };

    fetchLogs();
    return () => { isMounted = false; };
  }, [uid, activeTab, currentPageRep]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scroll to and highlight a specific reputation log after logs are rendered
  useEffect(() => {
    if (activeTab === 'reputation' && !loadingRepLogs && repLogs.length > 0) {
      const highlightLog = searchParams.get('log');
      if (highlightLog) {
        const timer = setTimeout(() => {
          const el = document.getElementById(`rep-log-${highlightLog}`);
          if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }, 300);
        return () => clearTimeout(timer);
      }
    }
  }, [activeTab, loadingRepLogs, repLogs, searchParams]);

  // Fetch user posts when on 'posts' tab, page changes, or filter changes.
  // A deleted account still HAS posts (the server lists them), and staff
  // needs to see them to decide about the purge — so the early return
  // below applies only to viewers without staff rights on this profile.
  // The sidebar count stays hidden for deleted profiles either way.
  useEffect(() => {
    if (!uid || activeTab !== 'posts') return;
    if (isDeletedProfile && !canEditAnyAccount && !canDeleteUsers) return;
    
    let isMounted = true;
    const fetchPosts = async () => {
      setLoadingUserPosts(true);
      const result = await fetchUserPosts(uid, currentPagePosts, POSTS_PER_PAGE, postFilter);
      if (isMounted) {
        setUserPosts(result.posts);
        // fetchUserPosts names it `total` too; `totalCount` was undefined here,
        // so the posts tab paginated against NaN and rendered no rows.
        setTotalUserPosts(result.total || 0);
        setLoadingUserPosts(false);
      }
    };
    
    fetchPosts();
    return () => { isMounted = false; };
  }, [uid, activeTab, currentPagePosts, postFilter, isDeletedProfile, canEditAnyAccount, canDeleteUsers]);



  // THE SEED. One place that turns a profile into form state, because there are now
  // two callers that must agree: the sync effect below, and the re-seed after a
  // save. Duplicating this list is how the two drifted — a field added to one and
  // not the other renders as an input that quietly empties itself.
  //
  // It RETURNS the state rather than setting it, because the effect below has to
  // know whether the server actually said anything new before it overwrites what
  // the reader is typing — and that comparison is only possible if both sides
  // come out of this one function.
  // Seeding falls back to the LIVE theme/language (what the forum shows right
  // now), never to hardcoded 'dark'/'en': a fresh account holds no stored
  // theme/language, and the old `|| 'dark'` wrote 'dark' into the form state,
  // so the next save on ANY tab persisted a theme the member never chose.
  const buildAccountForm = useCallback((source) => ({
    nickname: source.nickname || source.displayName || '',
    status_line: source.status_line || '',
    avatar_url: source.avatar_url || '',
    theme: source.settings?.theme || liveTheme || settings?.defaultDesignId || 'dark',
    language: source.settings?.language || lang || 'en',
    signature: source.settings?.signature || '',
    rep_show_history: source.settings?.rep_show_history !== false,
    rep_show_comments: source.settings?.rep_show_comments !== false,
    bio: source.bio || '',
    location: source.location || '',
    birthday: source.birthday || '',
    occupation: source.occupation || '',
    interests: source.interests || '',
    contacts: source.contacts || '',
    notif_topic_reply: source.settings?.notifications?.topic_reply?.in_app !== false,
    notif_post_quoted: source.settings?.notifications?.post_quoted?.in_app !== false,
    notif_reputation:  source.settings?.notifications?.reputation_change?.in_app !== false,
    notif_post_reaction: source.settings?.notifications?.post_reaction?.in_app !== false,
    notif_new_registration: source.settings?.notifications?.new_registration?.in_app !== false,
    email_notif_dms: source.settings?.email_notifications?.dms !== false,
    email_notif_topic_replies: source.settings?.email_notifications?.topic_replies !== false,
    soundEnabled: source.settings?.sound?.enabled ?? false,
    soundVolume:  source.settings?.sound?.volume  ?? 40,
    push_notifications_enabled: source.settings?.push_notifications?.enabled !== false,
    push_notifications_unfocused: source.settings?.push_notifications?.unfocused === true
  }), [liveTheme, settings, lang]);

  const seedAccountForm = (source) => setAccountFormData(buildAccountForm(source));

  // Diff of the form against its last seed, restricted to the keys the
  // calling tab owns. `lastInitRef` already stores the seeded VALUES (key =
  // JSON of buildAccountForm output), so the diff is structural, not textual:
  // untouched fields compare equal and are never sent.
  const seedSnapshotRef = useRef(null);
  const diffTabFields = (keys) => {
    const seed = seedSnapshotRef.current || {};
    const diff = {};
    for (const key of keys) {
      if (JSON.stringify(accountFormData[key]) !== JSON.stringify(seed[key])) {
        diff[key] = accountFormData[key];
      }
    }
    return diff;
  };

  // Rebuilds the server-side settings patch from the diffed form keys (flat
  // form → nested settings shape the settings command stores). Only changed
  // keys are included; untouched groups are absent, never defaulted.
  const buildSettingsPatch = (diff) => {
    const patch = {};
    if (diff.theme !== undefined) patch.theme = diff.theme;
    if (diff.language !== undefined) patch.language = diff.language;
    if (diff.signature !== undefined) patch.signature = diff.signature;
    if (diff.rep_show_history !== undefined) patch.rep_show_history = diff.rep_show_history;
    if (diff.rep_show_comments !== undefined) patch.rep_show_comments = diff.rep_show_comments;
    const notifMap = { notif_topic_reply: 'topic_reply', notif_post_quoted: 'post_quoted', notif_reputation: 'reputation_change', notif_post_reaction: 'post_reaction', notif_new_registration: 'new_registration' };
    const notifPatch = {};
    for (const [formKey, serverKey] of Object.entries(notifMap)) {
      if (diff[formKey] !== undefined) notifPatch[serverKey] = { in_app: diff[formKey] };
    }
    if (Object.keys(notifPatch).length > 0) {
      patch.notifications = { ...(profile?.settings?.notifications || {}), ...notifPatch };
    }
    const emailMap = { email_notif_dms: 'dms', email_notif_topic_replies: 'topic_replies' };
    const emailPatch = {};
    for (const [formKey, serverKey] of Object.entries(emailMap)) {
      if (diff[formKey] !== undefined) emailPatch[serverKey] = diff[formKey];
    }
    if (Object.keys(emailPatch).length > 0) {
      patch.email_notifications = { ...(profile?.settings?.email_notifications || {}), ...emailPatch };
    }
    if (diff.soundEnabled !== undefined || diff.soundVolume !== undefined) {
      patch.sound = {
        enabled: diff.soundEnabled !== undefined ? diff.soundEnabled : accountFormData.soundEnabled,
        volume: diff.soundVolume !== undefined ? diff.soundVolume : accountFormData.soundVolume
      };
    }
    if (diff.push_notifications_enabled !== undefined || diff.push_notifications_unfocused !== undefined) {
      patch.push_notifications = {
        ...(profile?.settings?.push_notifications || {}),
        ...(diff.push_notifications_enabled !== undefined
          ? { enabled: diff.push_notifications_enabled }
          : {}),
        ...(diff.push_notifications_unfocused !== undefined
          ? { unfocused: diff.push_notifications_unfocused }
          : {})
      };
    }
    return patch;
  };

  // Sync form data with profile (own or if admin/mod is editing)
  //
  // Re-seed when the profile says something NEW, not once per profile. The guard
  // used to compare uids alone, which meant the form was seeded from whatever the
  // app happened to know FIRST and then frozen: `profile` is rebuilt from the
  // auth store snapshot, so Settings opened with the previous nickname, and the
  // card — fed by a live read of the row — showed the new one. Every reload
  // reproduced it.
  //
  // Comparing the seeded VALUES keeps the property the uid guard existed for: a
  // background write that does not touch the form (last_seen, a presence
  // heartbeat) cannot wipe edits the reader has started. The trade-off is the
  // other way round — when the server genuinely changes a field this form edits,
  // the form follows it, which is the correct answer.
  useEffect(() => {
    const source = (profile?.uid === uid) ? profile : (canEditAnyAccount ? viewedProfile : null);
    if (!source) return;

    const next = buildAccountForm(source);
    const key = JSON.stringify(next);
    const last = lastInitRef.current;
    if (last && last.uid === source.uid && last.key === key) return;

    lastInitRef.current = { uid: source.uid, key };
    seedSnapshotRef.current = next;
    setAccountFormData(next);
  }, [profile, viewedProfile, uid, canEditAnyAccount, buildAccountForm]);

  const handleOpenModal = (char = null) => {
    // A stale new-mask preview (a local blob: URL) must never show for
    // another mask; revoke its bytes and start clean.
    if (charAvatarPreview.startsWith('blob:')) {
      URL.revokeObjectURL(charAvatarPreview);
    }
    setCharAvatarPreview('');
    if (char) {
      setEditingChar(char);
      // An existing mask always owns the slot named after its document id, so
      // reopening it keeps writing to the object it already had.
      setAvatarSlot(char.id);
      setFormData({
        name: char.name,
        status_line: char.status_line || '',
        avatar_url: char.avatar_url,
        signature: char.signature || ''
      });
    } else {
      setEditingChar(null);
      // A mask that does not exist yet has no id, so it gets a throwaway slot.
      setAvatarSlot(newAvatarSlot());
      setFormData({
        name: '',
        status_line: '',
        avatar_url: '',
        signature: ''
      });
    }
    setShowModal(true);
  };

  // A character avatar is addressed by character id, so an existing character
  // uploads on the spot. A brand-new one has no id until Save creates it, so the
  // bytes are parked and sent right after — picking a file while ADDING a
  // character would otherwise look like it worked and change nothing.
  const [pendingCharAvatar, setPendingCharAvatar] = useState(null);

  // The new-mask branch of handleCharacterAvatarUpload returns a LOCAL object
  // URL for the immediate preview. It is deliberately kept OUT of
  // formData.avatar_url — that column is a 512-char text field (see the
  // comment inside the handler) — so the mask modal's preview reads it from
  // here instead.
  const [charAvatarPreview, setCharAvatarPreview] = useState('');

  // STAGED account avatar (the Save-gated model). Picking a file or
  // confirming a URL only parks the choice here and shows it in the
  // uploader's own preview — nothing is uploaded, no toast fires, and the
  // sidebar, header and posts keep the saved picture until Save applies
  // it. `pendingMyAvatar` holds resized file bytes, `pendingAvatarUrl` a
  // remote URL, `stagedAvatarPreview` is what the uploader paints (a local
  // blob: URL for a file, the remote URL itself for a link). The two pending
  // forms are mutually exclusive: staging one discards the other, so a Save
  // can never apply both.
  const [pendingMyAvatar, setPendingMyAvatar] = useState(null);
  const [pendingAvatarUrl, setPendingAvatarUrl] = useState(null);
  const [stagedAvatarPreview, setStagedAvatarPreview] = useState('');

  // A staged pick belongs to the profile being VIEWED: switching profiles
  // without unmounting (same route, another uid) must not carry it over to
  // somebody else's Save.
  useEffect(() => {
    if (stagedAvatarPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedAvatarPreview);
    }
    setStagedAvatarPreview('');
    setPendingMyAvatar(null);
    setPendingAvatarUrl(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  // Drops a staged pick and restores the saved avatar's preview. Called
  // from the uploader's discard control and from applyAvatarUrl, where the
  // server state is authoritative again and staging is consumed.
  const clearStagedAvatar = useCallback(() => {
    if (stagedAvatarPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedAvatarPreview);
    }
    setStagedAvatarPreview('');
    setPendingMyAvatar(null);
    setPendingAvatarUrl(null);
  }, [stagedAvatarPreview]);

  // Parks resized file bytes for Save. The preview is a local object URL,
  // built here so the user sees the pick immediately — it is never written
  // into accountFormData.avatar_url, a 512-char text column, for the same
  // reason the mask preview is kept out of formData.avatar_url.
  const stageMyAvatarFile = (blob, filename) => {
    if (stagedAvatarPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedAvatarPreview);
    }
    setPendingAvatarUrl(null);
    setPendingMyAvatar({ blob, filename });
    setStagedAvatarPreview(URL.createObjectURL(blob));
  };

  // Parks a remote URL for Save. The uploader already checked the
  // extension; the server re-validates (external link, length, extension)
  // when the save carries it.
  const stageAvatarUrl = (rawUrl) => {
    const url = (rawUrl || '').trim();
    if (!url) return;
    if (stagedAvatarPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedAvatarPreview);
    }
    setPendingMyAvatar(null);
    setPendingAvatarUrl(url);
    setStagedAvatarPreview(url);
  };

  const handleCharacterAvatarUpload = async (charId, blob, filename) => {
    try {
      if (!charId) {
        // Park it; handleSaveCharacter flushes once the row exists. The preview
        // is built here so the user sees their pick immediately, but it is a
        // local object URL and is never written into formData.avatar_url — that
        // column is a 512-char text field and a data URL could not be saved.
        setPendingCharAvatar({ blob, filename });
        return URL.createObjectURL(blob);
      }
      const url = await uploadCharacterAvatar(charId, blob, uid);
      setPendingCharAvatar(null);
      return url;
    } catch (err) {
      console.error('[characterAvatar]', err);
      showToast(t('profile.avatar_upload_error'), 'danger');
      throw err;
    }
  };

  // applyAvatarUrl converges every place that renders the caller's avatar
  // after the server CONFIRMED a change (upload PUT at Save, by-URL PATCH
  // at Save, or delete DELETE).
  //
  // The upload used to land only in the form: `profile` (AuthProvider),
  // `viewedProfile` (this page) and the auth store snapshot kept the old
  // URL, so the sidebar, the header and every post kept painting the old
  // picture while Save — which never accepts avatar_url — answered
  // 'Nothing to save'. The avatar is already saved by the upload/delete
  // itself, so this only re-points the local state at the value the server
  // returned (the /api/files path, never a resolved URL — see
  // applyOwnAvatarUrl). A staged pick is consumed here: the server state is
  // authoritative again, so the local preview and the parked bytes go away.
  //
  // The form and its seed move together, so the diff Save reads stays
  // exactly what it was before the upload: an avatar change alone must not
  // manufacture a phantom diff. `lastInitRef` is advanced to the seeded
  // values the server now holds, so the sync effect does not re-seed the
  // form from the profile and wipe edits typed into other fields first.
  const applyAvatarUrl = useCallback((nextUrl) => {
    const next = nextUrl || '';
    if (isOwn) applyOwnAvatarUrl(next);
    setViewedProfile(prev => (prev ? { ...prev, avatar_url: next } : prev));
    invalidateAvatarCache(uid);
    clearStagedAvatar();
    const nextForm = { ...accountFormData, avatar_url: next };
    setAccountFormData(nextForm);
    seedSnapshotRef.current = nextForm;
    const source = isOwn ? profile : viewedProfile;
    if (source) {
      lastInitRef.current = { uid: source.uid, key: JSON.stringify(buildAccountForm({ ...source, avatar_url: next })) };
    }
  }, [isOwn, applyOwnAvatarUrl, uid, accountFormData, profile, viewedProfile, buildAccountForm, clearStagedAvatar]);

  // The Save-path avatar apply for a staged FILE: the bytes go to PUT
  // /me/avatar on the own profile, or PUT /api/aerun/users/:id/avatar on a
  // foreign one for a viewer holding `edit_others_avatars` (which is what
  // canEditAvatar means off the own profile) — applyAvatarUrl re-points the
  // VIEWED profile either way, and applyOwnAvatarUrl inside it only fires
  // for self, so the viewer's own picture is never touched on a foreign
  // profile. The picker never calls this: picking a file only stages it
  // (see stageMyAvatarFile), and the toast lives in handleSaveProfileTab,
  // after this returns — a failed PUT must abort the save, not toast.
  const applyStagedAvatarFile = async () => {
    if (!pendingMyAvatar) return '';
    const { blob, filename } = pendingMyAvatar;
    const url = isOwn ? await uploadMyAvatar(blob, filename) : await uploadUserAvatar(uid, blob, filename);
    applyAvatarUrl(url);
    return url;
  };

  // Delete goes through the shared ConfirmModal (see handleDelete above);
  // the button itself only renders while an avatar exists. A deleted avatar
  // is NOT a deleted-account placeholder: a live member without a photo
  // draws the forum's no-avatar placeholder, or DiceBear shapes when none
  // is configured — never initials. `targetUid` picks the subject: omitted
  // (own profile) deletes via /me/avatar; a foreign uid deletes via the
  // per-user route and needs `edit_others_avatars`, which the button's
  // render condition already enforces. applyAvatarUrl re-points the viewed
  // profile either way; applyOwnAvatarUrl inside it only fires for self.
  const handleDeleteAvatar = (targetUid = null) => {
    const isTargetOwn = !targetUid || targetUid === profile?.uid;
    const targetName = isTargetOwn ? '' : (viewedProfile?.nickname || '');
    setConfirmState({
      show: true,
      title: t('profile.avatar_delete'),
      message: isTargetOwn
        ? t('profile.avatar_delete_confirm')
        : t('profile.avatar_delete_other_confirm', { name: targetName }),
      onConfirm: async () => {
        try {
          const url = isTargetOwn ? await deleteMyAvatar() : await deleteUserAvatar(targetUid);
          applyAvatarUrl(url);
          showToast(isTargetOwn
            ? t('profile.avatar_deleted')
            : t('profile.avatar_deleted_other', { name: targetName }));
        } catch (err) {
          console.error(err);
          showToast(t('profile.avatar_delete_error'), 'danger');
        }
      }
    });
  };

  // Delete-all-posts goes through the shared ConfirmModal, like the avatar
  // delete above. The counts come from the content-counts endpoint (the
  // same one the admin user-delete dialog uses), so the confirmation names
  // the real number of posts and topics; if that lookup fails, the dialog
  // falls back to the posts total the tab already loaded. After the
  // delete, the tab clears in place — no page reload.
  const handleDeleteAllPosts = async () => {
    let counts = null;
    try {
      const res = await fetchUsersContentCounts([uid]);
      counts = res?.items?.[0] || null;
    } catch (err) {
      console.error('[delete all posts count err]', err);
    }
    const posts = counts?.posts ?? totalUserPosts;
    const topics = counts?.topics;
    const name = viewedProfile?.nickname || '';
    setConfirmState({
      show: true,
      title: t('profile.delete_all_posts'),
      message: topics === undefined || topics === null
        ? t('profile.delete_all_posts_confirm_posts', { name, posts })
        : t('profile.delete_all_posts_confirm', { name, posts, topics }),
      confirmText: t('profile.delete_all_posts'),
      onConfirm: async () => {
        try {
          const result = await deleteUserPosts(uid, profile?.uid);
          showToast(t('profile.delete_all_posts_success', { count: result?.deleted_posts ?? 0 }));
          setUserPosts([]);
          setTotalUserPosts(0);
          setCurrentPagePosts(1);
        } catch (err) {
          console.error(err);
          showToast(t('profile.delete_all_posts_error'), 'danger');
        }
      }
    });
  };

  const handleSaveCharacter = async () => {
    if (!formData.name) return;
    recordActivity();
    // Close modal first to avoid "stuck" transitions when subscription updates fire
    setShowModal(false);
    try {
      let savedId = editingChar?.id;
      if (editingChar) {
        await updateCharacter(uid, editingChar.id, formData);
      } else {
        // The mask belongs to the profile being VIEWED (uid), not to the
        // viewer. On your own profile that is the self-service route; on
        // somebody else's it is the staff route, which the server gates on
        // create_others_mask and the rank matrix.
        savedId = await addCharacter(uid, formData, { asStaff: !isOwn });
      }
      // The file was chosen before this row had an id, so it goes now. Failing
      // here is not a save failure: the character itself is already stored.
      if (pendingCharAvatar) {
        const { blob, filename } = pendingCharAvatar;
        setPendingCharAvatar(null);
        // The third argument is the account whose mask list must be refreshed
        // afterwards — the profile being VIEWED, which is also who owns the
        // mask on the staff path.
        await uploadCharacterAvatar(savedId, filename ? new File([blob], filename, { type: blob.type }) : blob, uid);
      }
      scheduleForumStateRefresh();
    } catch (err) {
      console.error(err);
      // A full quota is not a generic failure: the server says how many masks
      // the account may hold, and the subject whose quota ran out. Showing the
      // number turns "failed to save" into something the member can act on.
      const limit = err?.data?.character_limit;
      if (typeof limit === 'number') {
        const key = err?.data?.limit_subject === 'owner'
          ? 'profile.character_limit_reached_owner'
          : 'profile.character_limit_reached';
        showToast(t(key, { limit }), 'danger');
      } else {
        showToast(t('profile.character_save_error'), 'danger');
      }
      // If failed, we might want to re-open it, but usually a toast is enough
    }
  };



  // Tab-scoped saves. Each button sends ONLY its own tab's keys, diffed
  // against the last seed — so saving the profile tab can never persist
  // theme/language, and saving settings can never rewrite bio/status.
  // `handleSaveProfileTab` covers the "account" tab; `handleSaveSettingsTab`
  // the "settings" tab. `handleSaveAccount` stays as the profile-tab entry
  // point so existing call sites keep working.
  const finishAccountSave = (savedProfile, nextLang) => {
    if (savedProfile) {
      seedAccountForm(savedProfile);
      seedSnapshotRef.current = buildAccountForm(savedProfile);
    }
    scheduleForumStateRefresh();
    if (uid === profile?.uid && nextLang && nextLang !== lang) {
      // The language was already saved by updateProfile in this same save —
      // only switch it locally. Persisting again here would merge against
      // the pre-save profile and overwrite the theme changed in the same save.
      setLang(nextLang, { persist: false });
    }
    showToast(t('profile.profile_updated'));
  };

  const handleSaveProfileTab = async () => {
    recordActivity();
    setSavingAccount(true);

    // The catch below can see these: a file avatar PUT that succeeded and
    // a profile PATCH that did not is exactly the state the seed rollback
    // has to recognise. `let` inside the try block would not survive into
    // the catch.
    let appliedFileAvatarUrl = '';
    let preAvatarSeed = null;
    let profilePatchDone = false;

    try {
      const seed = seedSnapshotRef.current || {};
      const diff = diffTabFields(PROFILE_TAB_KEYS);
      const settingsDiff = diffTabFields(PROFILE_TAB_SETTINGS_KEYS);
      const trimmedNickname = (diff.nickname ?? seed.nickname ?? accountFormData.nickname ?? '').trim?.() ?? diff.nickname ?? accountFormData.nickname;

      if (trimmedNickname !== undefined && !String(trimmedNickname).trim()) {
        setSavingAccount(false);
        return;
      }

      // Nickname uniqueness, only when it actually changed.
      if (diff.nickname !== undefined && trimmedNickname !== viewedProfile?.nickname) {
        const isTaken = await checkNicknameExists(String(trimmedNickname).trim(), uid);
        if (isTaken) {
          showToast(t('common.error_nickname_taken') || t('auth.error_nickname_taken'), 'danger');
          setSavingAccount(false);
          return;
        }
      }

      const updates = {};
      for (const key of PROFILE_TAB_KEYS) {
        if (diff[key] === undefined) continue;
        if (key === 'nickname') {
          updates.nickname = String(trimmedNickname).trim();
          continue;
        }
        // avatar_url never travels through this diff: the staged value is
        // added to `updates` by this function itself, after this loop —
        // sending the form's value here would write a resolved URL over the
        // stored file path.
        if (key === 'avatar_url') continue;
        updates[key] = typeof diff[key] === 'string' ? diff[key].trim() : diff[key];
      }
      const settingsPatch = buildSettingsPatch(settingsDiff);
      if (Object.keys(settingsPatch).length > 0) updates.settings = settingsPatch;

      // A staged avatar counts as a change on its own: without it, an
      // avatar-only Save would fall through to `no_changes` below, exactly
      // the dead end the staged model exists to close.
      const hasStagedAvatar = pendingMyAvatar !== null || pendingAvatarUrl !== null;
      if (Object.keys(updates).length === 0 && !hasStagedAvatar) {
        showToast(t('profile.no_changes'));
        setSavingAccount(false);
        return;
      }

      // A staged FILE applies FIRST, through its own PUT: a failed upload
      // aborts the whole save, so the profile is never saved under an
      // avatar the server refused. On success the UI already moves
      // (applyAvatarUrl) and the toast confirms it — the profile PATCH
      // that follows is a separate save, and its own failure is reported
      // by the catch below without taking the avatar toast back.
      if (pendingMyAvatar) {
        // applyAvatarUrl advances the diff seed to the edited form, so a
        // PATCH failure after a successful PUT would leave the retry with
        // an empty diff and a dead `no_changes`. Park the seed from before
        // the upload; the catch restores it when the PATCH never landed.
        // `lastInitRef` is deliberately NOT parked: applyAvatarUrl sets it
        // to what the server now holds (new avatar, old fields), which is
        // what keeps the sync effect from re-seeding the form and wiping
        // the same edits the retry still has to save.
        preAvatarSeed = { ...(seedSnapshotRef.current || {}) };
        try {
          appliedFileAvatarUrl = await applyStagedAvatarFile();
          showToast(t('profile.avatar_updated'));
        } catch (avatarErr) {
          console.error(avatarErr);
          showToast(t('profile.avatar_upload_error'), 'danger');
          setSavingAccount(false);
          return;
        }
      }

      // A staged by-URL avatar travels WITH the profile PATCH: the profile
      // command accepts avatar_url now (validated server-side), so it is
      // applied to local state only after that PATCH confirms. It is added
      // here, from the staged value — never from the form diff, whose
      // avatar_url is the RESOLVED display URL.
      if (pendingAvatarUrl !== null) {
        updates.avatar_url = pendingAvatarUrl;
      }

      // An avatar-only save sends just the URL (or nothing at all, when the
      // file PUT above already was the save): no profile PATCH, no
      // `profile_updated` toast — the avatar toast is the confirmation.
      const avatarOnlySave = pendingAvatarUrl !== null && Object.keys(updates).length === 1;
      let savedProfile = null;
      if (Object.keys(updates).length > 0) {
        savedProfile = await updateProfile(updates, uid);
        profilePatchDone = true;
      }
      if (pendingAvatarUrl !== null) {
        applyAvatarUrl(pendingAvatarUrl);
        showToast(t('profile.avatar_updated'));
      }
      if (Object.keys(updates).length > 0 && !avatarOnlySave) {
        finishAccountSave(savedProfile, null);
      }
      // The file PUT and the profile PATCH ran in one handler, so the
      // merged profile finishAccountSave re-seeds from was built from the
      // pre-upload snapshot and carries the OLD avatar_url. Re-pointing the
      // form and its seed at the confirmed upload keeps the uploader preview
      // on the new picture instead of silently reverting it.
      if (appliedFileAvatarUrl) {
        applyAvatarUrl(appliedFileAvatarUrl);
      }
    } catch (err) {
      // The file avatar PUT already succeeded, but the profile PATCH did
      // not: the seed applyAvatarUrl advanced covers the still-unsaved
      // field edits, so roll it back to the pre-upload snapshot. The retry
      // then diffs those edits again instead of answering `no_changes` —
      // and the avatar itself is not re-uploaded (the staged bytes were
      // consumed by the first PUT) and no second `avatar_updated` toast
      // fires on the retry.
      if (appliedFileAvatarUrl && !profilePatchDone && preAvatarSeed) {
        seedSnapshotRef.current = preAvatarSeed;
      }
      console.error(err);
      showToast(t('profile.profile_update_error'), 'danger');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleSaveSettingsTab = async () => {
    recordActivity();
    setSavingAccount(true);

    try {
      const diff = diffTabFields(SETTINGS_TAB_KEYS);
      const settingsPatch = buildSettingsPatch(diff);
      if (Object.keys(settingsPatch).length === 0) {
        showToast(t('profile.no_changes'));
        setSavingAccount(false);
        return;
      }
      const savedProfile = await updateProfile({ settings: settingsPatch }, uid);
      finishAccountSave(savedProfile, settingsPatch.language);
    } catch (err) {
      console.error(err);
      showToast(t('profile.settings_update_error'), 'danger');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleSaveAccount = handleSaveProfileTab;

  const handleRepVote = async () => {
    if (!profile || profile.uid === uid || profile.role === 'spectator') return;

    // Prevention: Block URLs in reputation comments
    const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+)/i;
    if (repComment && urlRegex.test(repComment)) {
      showToast(t('profile.rep_error_links'), 'danger');
      return;
    }

    setSubmittingRep(true);
    try {
      await voteOnProfile(profile.uid, uid, repValue, repComment, profile.nickname || 'User');

      // Optimistic update for profile reputation
      setViewedProfile(prev => ({
        ...prev,
        reputation: (prev?.reputation || 0) + repValue
      }));

      // Optimistic update for repLogs
      setRepLogs(prev => [
        {
          id: 'temp-' + Date.now(),
          voter_id: profile.uid,
          voter_nickname: profile.nickname || profile.displayName || 'User',
          value: repValue,
          comment: repComment,
          created_at: new Date()
        },
        ...prev
      ]);

      setShowRepModal(false); // Close AFTER success
      setMyVote({ value: repValue, comment: repComment });
      setRepComment('');
      showToast(t('profile.rep_success'));
      recordActivity();
    } catch (err) {
      console.error(err);
      showToast(err.message, 'danger');
    } finally {
      setSubmittingRep(false);
    }
  };

  const handleUpdateLogComment = async (logId) => {
    setSavingLogComment(true);
    try {
      // The whole log row travels, not just its id: the command needs the
      // target and the current value to make this an EDIT of the existing
      // vote rather than a second one.
      const log = repLogs.find((l) => l.id === logId);
      await updateReputationComment(log, editLogComment);
      setEditingLogId(null);
      showToast(t('profile.rep_comment_updated'));
    } catch (err) {
      console.error(err);
      showToast(err.message, 'danger');
    } finally {
      setSavingLogComment(false);
    }
  };

  const handleDelete = (id) => {
    const char = characters.find(c => c.id === id);
    setConfirmState({
      show: true,
      title: t('profile.delete_character'),
      message: t('profile.delete_character_confirm', { name: char?.name || '?' }) + ' ' + t('profile.delete_character_irreversible'),
      onConfirm: async () => {
        try {
          await deleteCharacter(uid, id);
          scheduleForumStateRefresh();
        } catch (err) {
          console.error(err);
        }
      }
    });
  };

  // RES-01: while the profile has not loaded, a real error replaces the
  // whole page — otherwise the skeletons below never resolve and a network
  // failure renders as an endless spinner. The card carries the error and
  // the request id for the admin report, and re-runs the fetch.
  if (profileError && !viewedProfile) {
    return (
      <Container className="py-5">
        <ErrorCard
          title={t('profile.load_error')}
          error={profileError}
          onRetry={() => {
            setProfileError(null);
            setProfileRetryNonce((n) => n + 1);
          }}
        />
      </Container>
    );
  }

  // Sidebar avatar and its load-error fallback: the viewed member's own
  // photo, else the forum's no-avatar placeholder, else DiceBear shapes
  // seeded by nickname. Never initials, never the (removed) deleted-user
  // placeholder — a member without a photo is not a removed account.
  const sidebarAvatarSrc = identityAvatar({
    name: viewedProfile?.nickname || '',
    avatar: viewedProfile?.avatar_url,
    customPlaceholder: resolvedDesign?.placeholderNoAvatar,
    size: 72,
  });
  const sidebarAvatarFallback = identityAvatar({
    name: viewedProfile?.nickname || '',
    avatar: '',
    customPlaceholder: resolvedDesign?.placeholderNoAvatar,
    size: 72,
  });

  return (
    <Container className="py-5">
      <Row className="mb-4 align-items-center">
        <Col>
          <h2 className="mb-0">{t('nav.profile')}</h2>
        </Col>
      </Row>

      <Row className={!hasTabs ? "justify-content-center" : ""}>
        {!viewedProfile ? (
          <Col lg={hasTabs ? 3 : 4} className="mb-4">
            <ProfileSkeleton section="header" />
          </Col>
        ) : (
          <Col lg={hasTabs ? 3 : 4} className="mb-4">
            <Card className="shadow-sm border-0 bg-card">
              <Card.Header className="py-3">
                <h5 className="mb-0">{t('profile.info')}</h5>
              </Card.Header>
              <Card.Body className="p-3">
                {/* ── Responsive profile layout: column on <=380px & >=992px, row on 381px..991px ── */}
                <div className="profile-sidebar-wrapper d-flex flex-row align-items-start gap-3 d-lg-block text-lg-center">

                  {/* Avatar */}
                  <div className="flex-shrink-0 text-center profile-sidebar-avatar">
                    <Image
                      src={sidebarAvatarSrc}
                      roundedCircle
                      className="border border-3 border-light shadow-sm"
                      style={{ width: '72px', height: '72px', objectFit: 'cover' }}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.target.onerror = null;
                        e.target.src = sidebarAvatarFallback;
                      }}
                    />
                  </div>

                  {/* Info block */}
                  <div className="flex-grow-1 min-w-0 w-100 profile-sidebar-info">
                    {/* Name & status */}
                    <div className="mb-2 mb-lg-3 text-lg-center">
                      {isDeletedProfile ? (
                        <div className="d-flex flex-column align-items-center justify-content-center text-center">
                          <span className="badge bg-danger text-white mb-2">{t('profile.account_deleted')}</span>
                          <h5 className="mb-1 text-truncate">{viewedProfile?.nickname || 'No Nickname'}</h5>
                        </div>
                      ) : (
                        <>
                          <h5 className="mb-1 text-truncate">{viewedProfile?.nickname || 'No Nickname'}</h5>
                          <p className="text-muted small mb-0" style={{ wordBreak: 'break-word' }}>
                            {viewedProfile?.status_line || ''}
                          </p>
                        </>
                      )}
                    </div>

                  {/* Send Message button.
                      A PENDING viewer does not get it: they may answer inside a
                      dialogue somebody opened with them, but they may not open
                      one (the server refuses that on the sender's status), and
                      a button that always ends in a refusal is worse than no
                      button — the inbox is where their dialogues live. */}
                  {hasPermission(PERMISSIONS.USE_DIRECT_MESSAGES) && profile?.status !== 'pending' && !isDeletedProfile && viewedProfile?.status !== 'banned' && uid !== profile?.uid && (
                    <div className="mb-2 text-lg-center">
                      <Button
                        as={Link}
                        to={`/messages/${uid}`}
                        variant="primary"
                        size="sm"
                        className="d-inline-flex align-items-center gap-2"
                        style={{ borderRadius: '20px', padding: '0.3rem 1rem', fontSize: '0.85rem' }}
                      >
                        <MessageCircle size={14} />
                        {t('profile.message_btn')}
                      </Button>
                    </div>
                  )}

                  {/* Stats */}
                  {!isLimitedProfile && (
                    <div className="profile-sidebar-stats d-flex justify-content-start justify-content-lg-between gap-4 gap-lg-0 align-items-center border-top pt-2 mt-1">
                      <div className="profile-stat-item text-start">
                        <span className="text-muted d-block small mb-0" style={{ fontSize: '0.72rem' }}>{t('profile.posts_count')}</span>
                        <div className="fw-bold">
                          {viewedProfile?.post_count || 0}
                        </div>
                      </div>
                      <div className="profile-stat-item text-start text-lg-end">
                        <span className="text-muted d-block small mb-0" style={{ fontSize: '0.72rem' }}>{t('profile.reputation')}</span>
                        <div className="profile-rep-row d-flex align-items-center justify-content-start justify-content-lg-end gap-1">
                          <div className="fw-bold text-accent">
                            {viewedProfile?.reputation || 0}
                          </div>
                          {/* The reputation vote is available for a PENDING
                              target: the server accepts it (it refuses only
                              a banned or a deleted account), and the client
                              must not be stricter than the server. The viewer
                              side keeps its own rule — a pending viewer holds
                              no use_reputation, so it must not offer the
                              buttons at all. */}
                          {profile && profile.status !== 'pending' && profile.uid !== uid && profile.role !== 'spectator' && viewedProfile?.status !== 'banned' && (
                            <div className="d-flex gap-1 align-items-center">
                              {!myVote ? (
                                <>
                                  {settings?.reputationStyle !== 'positive_only' && (
                                    <Button size="sm" variant="outline-danger" className="py-0 px-1" style={{ fontSize: '0.8rem' }} onClick={() => { setRepValue(-1); setShowRepModal(true); }}>−</Button>
                                  )}
                                  <Button size="sm" variant="outline-success" className="py-0 px-1" style={{ fontSize: '0.8rem' }} onClick={() => { setRepValue(1); setShowRepModal(true); }}>+</Button>
                                </>
                              ) : (
                                <Badge bg={myVote.value > 0 ? 'success' : 'danger'} style={{ opacity: 0.8 }}>
                                  {myVote.value > 0 ? `+${myVote.value}` : myVote.value}
                                </Badge>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Role */}
                  <div className="mt-2 text-start text-lg-center profile-sidebar-role">
                    <span className="text-muted d-block mb-1 fw-bold text-uppercase" style={{ fontSize: '0.62rem', letterSpacing: '0.1em' }}>
                      {t('profile.account_role')}
                    </span>
                    <ForumRoleBadge
                      roleId={viewedProfile?.role}
                      status={viewedProfile?.status}
                      userEmail={viewedProfile?.email}
                      isDeleted={viewedProfile === null}
                      className="px-3 py-1 font-uppercase"
                    />
                  </div>
                </div>
              </div>

            </Card.Body>
          </Card>
        </Col>
        )}

        {hasTabs && (
          <Col lg={9}>
            {!viewedProfile ? (
              <ProfileSkeleton section="about" />
            ) : (
              <Tabs
                activeKey={activeTab}
                onSelect={(k) => setActiveTab(k)}
                id="profile-tabs"
                className="mb-4 premium-tabs"
              >
                {!isLimitedProfile && profile && (viewedProfile?.bio || viewedProfile?.contacts || viewedProfile?.location || viewedProfile?.birthday || viewedProfile?.occupation || viewedProfile?.interests) && (
                  <Tab eventKey="about" title={t('profile.tab_about')}>
                    <Card className="shadow-sm border-0 bg-card">
                      <Card.Header className="py-3">
                        <h5 className="mb-0">{t('profile.tab_about')}</h5>
                      </Card.Header>
                      <Card.Body className="p-4">
                        {viewedProfile?.bio && (
                          <div className={viewedProfile?.location || viewedProfile?.birthday || viewedProfile?.occupation || viewedProfile?.interests || viewedProfile?.contacts ? "mb-4 pb-4 border-bottom" : "mb-0"}>
                            <h6 className="text-primary text-uppercase small fw-bold mb-3 d-flex align-items-center gap-2">
                              <User size={16} /> {t('profile.bio')}
                            </h6>
                            <div className="post-content fs-5" style={{ whiteSpace: 'pre-wrap', lineHeight: '1.6' }}>
                              {viewedProfile.bio}
                            </div>
                          </div>
                        )}

                        {profile?.uid && (viewedProfile?.location || viewedProfile?.birthday || viewedProfile?.occupation || viewedProfile?.interests) && (
                          <div className={viewedProfile?.contacts ? "mb-4 pb-4 border-bottom" : "mb-0"}>
                            <h6 className="text-primary text-uppercase small fw-bold mb-3 d-flex align-items-center gap-2">
                              <ClipboardList size={16} /> {t('profile.information')}
                            </h6>
                            <Row className="g-4">
                              {viewedProfile?.location && (
                                <Col md={6}>
                                  <div className="d-flex align-items-start gap-2">
                                    <MapPin size={18} className="mt-1 flex-shrink-0 text-primary opacity-75" />
                                    <div>
                                      <span className="text-muted d-block small text-uppercase fw-bold" style={{ fontSize: '0.7rem' }}>{t('profile.location')}</span>
                                      <div className="fs-6">{viewedProfile.location}</div>
                                    </div>
                                  </div>
                                </Col>
                              )}
                              {viewedProfile?.birthday && (
                                <Col md={6}>
                                  <div className="d-flex align-items-start gap-2">
                                    <Cake size={18} className="mt-1 flex-shrink-0 text-danger opacity-75" />
                                    <div>
                                      <span className="text-muted d-block small text-uppercase fw-bold" style={{ fontSize: '0.7rem' }}>{t('profile.birthday')}</span>
                                      <div className="fs-6">{viewedProfile.birthday}</div>
                                    </div>
                                  </div>
                                </Col>
                              )}
                              {viewedProfile?.occupation && (
                                <Col md={6}>
                                  <div className="d-flex align-items-start gap-2">
                                    <Briefcase size={18} className="mt-1 flex-shrink-0 text-success opacity-75" />
                                    <div>
                                      <span className="text-muted d-block small text-uppercase fw-bold" style={{ fontSize: '0.7rem' }}>{t('profile.occupation')}</span>
                                      <div className="fs-6">{viewedProfile.occupation}</div>
                                    </div>
                                  </div>
                                </Col>
                              )}
                              {viewedProfile?.interests && (
                                <Col md={6}>
                                  <div className="d-flex align-items-start gap-2">
                                    <Heart size={18} className="mt-1 flex-shrink-0 text-accent opacity-75" />
                                    <div>
                                      <span className="text-muted d-block small text-uppercase fw-bold" style={{ fontSize: '0.7rem' }}>{t('profile.interests')}</span>
                                      <div className="fs-6">{viewedProfile.interests}</div>
                                    </div>
                                  </div>
                                </Col>
                              )}
                            </Row>
                          </div>
                        )}

                        {viewedProfile?.contacts && (
                          <div className="pt-2">
                            <h6 className="text-primary text-uppercase small fw-bold mb-3 d-flex align-items-center gap-2">
                              <Share2 size={16} /> {t('profile.contacts')}
                            </h6>
                            <div className="text-muted" style={{ whiteSpace: 'pre-wrap' }}>
                              {viewedProfile.contacts}
                            </div>
                          </div>
                        )}
                      </Card.Body>
                    </Card>
                  </Tab>
                )}
              {/* The whole tab disappears while the admin has the mask system
                  switched off. `!== false` rather than a truthy check: the
                  public settings snapshot arrives asynchronously, and a tab
                  that hides itself until the snapshot loads would flicker
                  for every member on every profile visit. The server refuses
                  the writes either way — this only keeps the UI honest. */}
              {!isLimitedProfile && settings?.enableCharacters !== false && (
                <Tab eventKey="characters" title={t('profile.tab_characters')}>
              <Card className="shadow-sm border-0 bg-card">
                <Card.Header className="py-3 d-flex justify-content-between align-items-center">
                  <h5 className="mb-0">
                    {isOwn ? t('profile.characters') : t('profile.characters_other')}
                    {/* The cap is a forum-wide setting the admin owns, and a
                        role may state its own number that takes priority — so
                        the number shown is the EFFECTIVE one the server sent
                        with this profile, not the forum-wide default. */}
                    {typeof profile?.character_limit === 'number' && (
                      <span className="text-muted small ms-2">
                        {characters.length} / {profile.character_limit}
                      </span>
                    )}
                  </h5>
                  {((isOwn && hasPermission(PERMISSIONS.CREATE_SELF_MASK)) || (!isOwn && hasPermission(PERMISSIONS.CREATE_OTHERS_MASK))) && (
                    <Button variant="outline-light" size="sm" onClick={() => handleOpenModal()}>
                      + {t('profile.add_character')}
                    </Button>
                  )}
                </Card.Header>
                <Card.Body className="p-0">
                  {characters.length === 0 ? (
                    <div className="p-4">
                      <ForumEmptyState
                        icon={User}
                        title={
                          profile?.uid === uid
                            ? t('profile.no_characters', 'У вас пока нет масок')
                            : t('profile.no_characters_other', 'У этого пользователя нет масок')
                        }
                      />
                    </div>
                  ) : (
                    <Row className="g-3 p-3">
                      {characters.map(char => (
                        <Col key={char.id} xs={12} md={6}>
                          <Card className="h-100 border shadow-sm modal-inner-card char-card">
                            <Card.Body className="d-flex flex-column px-3 py-2 gap-2">
                              {/* Top row: avatar + name/status */}
                              <div className="d-flex align-items-center gap-3">
                                <Image
                                  src={resolveAvatarUrl(char.avatar_url) || `https://ui-avatars.com/api/?name=${encodeURIComponent(char.name)}&background=random`}
                                  roundedCircle
                                  style={{ width: '64px', height: '64px', objectFit: 'cover' }}
                                  className="border border-2 border-accent shadow-sm flex-shrink-0"
                                  onError={(e) => {
                                    e.target.onerror = null;
                                    e.target.src = 'https://ui-avatars.com/api/?name=?&background=666&color=fff';
                                  }}
                                />
                                <div className="flex-grow-1 min-w-0">
                                  <h6 className="mb-1 fw-bold text-truncate">{char.name}</h6>
                                  {char.status_line ? (
                                    <p className="text-muted small mb-0" style={{ fontStyle: 'italic', opacity: 0.8, wordBreak: 'break-word' }}>
                                      {char.status_line}
                                    </p>
                                  ) : (
                                    <p className="text-muted small mb-0 opacity-50">
                                      {t('profile.no_status')}
                                    </p>
                                  )}
                                </div>
                              </div>

                              {/* Bottom row: edit / delete buttons on opposite sides */}
                              {(() => {
                                const canEdit = (isOwn && hasPermission(PERMISSIONS.CREATE_SELF_MASK)) || hasPermission(PERMISSIONS.EDIT_OTHERS_MASK);
                                const canDelete = (isOwn && hasPermission(PERMISSIONS.DELETE_SELF_MASK)) || hasPermission(PERMISSIONS.DELETE_OTHERS_MASK);
                                if (!canEdit && !canDelete) return null;
                                return (
                                  <div className="d-flex justify-content-between align-items-center char-card-actions">
                                    <span>
                                      {canEdit && (
                                        <Button
                                          variant="link"
                                          size="sm"
                                          className="text-decoration-none p-0 text-primary small fw-bold"
                                          onClick={() => handleOpenModal(char)}
                                        >
                                          {t('profile.edit_character')}
                                        </Button>
                                      )}
                                    </span>
                                    <span>
                                      {canDelete && (
                                        <Button
                                          variant="link"
                                          size="sm"
                                          className="text-decoration-none p-0 text-danger small"
                                          onClick={() => handleDelete(char.id)}
                                        >
                                          {t('profile.delete_character')}
                                        </Button>
                                      )}
                                    </span>
                                  </div>
                                );
                              })()}
                            </Card.Body>
                          </Card>
                        </Col>
                      ))}
                    </Row>
                  )}
                </Card.Body>
              </Card>
                </Tab>
              )}

              {!isLimitedProfile && settings?.enableReputation && (
                <Tab eventKey="reputation" title={t('profile.tab_reputation')}>
              <Card className="shadow-sm border-0 bg-card">
                <Card.Header className="py-3">
                  <h5 className="mb-0">{t('profile.tab_reputation')}</h5>
                </Card.Header>
                <Card.Body className="p-0">
                  {(() => {
                    const isGuest = !profile?.uid;
                    // PER-ROW, not per-table. The old code asked one question — "may this
                    // viewer delete reputation?" — and applied the answer to every row,
                    // which could only ever be the staff answer, because the ownership
                    // half of the question was never asked. The same reader can now
                    // legitimately act on their own row and not on a stranger’s, so the
                    // button has to decide per row.
                    //
                    // canOverride itself stays blanket on purpose: it governs SEEING
                    // somebody’s hidden reputation history, not acting on a row.
                    const canOverride = hasPermission(PERMISSIONS.DELETE_OTHERS_REPUTATION) ||
                      hasPermission(PERMISSIONS.ADMIN_ACCESS);
                    const canDeleteRepLog = log => {
                      if (!log) return false;
                      if (log.voter_id === uid) {
                        return hasPermission(PERMISSIONS.DELETE_SELF_REPUTATION) ||
                          hasPermission(PERMISSIONS.DELETE_OTHERS_REPUTATION);
                      }
                      return hasPermission(PERMISSIONS.DELETE_OTHERS_REPUTATION);
                    }; hasPermission(PERMISSIONS.ADMIN_ACCESS);
                    const historyHidden = viewedProfile?.settings?.rep_show_history === false && profile?.uid !== uid && !canOverride;
                    const commentsHidden = isGuest || (viewedProfile?.settings?.rep_show_comments === false && profile?.uid !== uid && !canOverride);
                    const historyAdminBypass = !isGuest && viewedProfile?.settings?.rep_show_history === false && profile?.uid !== uid && canOverride;
                    const commentsAdminBypass = !isGuest && viewedProfile?.settings?.rep_show_comments === false && profile?.uid !== uid && canOverride;

                    const totalPagesRep = Math.ceil(totalRepLogs / REP_PER_PAGE);
                    // If history is hidden, non-admins can only see their own logs
                    const visibleRepLogs = historyHidden ? repLogs.filter(l => l.voter_id === profile?.uid) : repLogs;

                    if (historyHidden && visibleRepLogs.length === 0) return (
                      <div className="p-4">
                        <ForumEmptyState
                          icon={Lock}
                          title={t('profile.rep_history_hidden', 'История репутации скрыта')}
                        />
                      </div>
                    );

                    if (loadingRepLogs) {
                      return (
                        <div className="p-4 opacity-50">
                          {Array.from({ length: 3 }).map((_, i) => (
                            <div key={i} className="mb-3">
                              <Skeleton width="60%" height="1.5rem" className="mb-2" />
                              <Skeleton width="40%" height="0.8rem" />
                            </div>
                          ))}
                        </div>
                      );
                    }

                    if (visibleRepLogs.length === 0) {
                      return (
                        <div className="p-4">
                          <ForumEmptyState
                            icon={TrendingUp}
                            title={t('profile.no_rep_logs', 'Записей о репутации нет.')}
                          />
                        </div>
                      );
                    }
                    return (
                    <div className="table-responsive rep-history-list">
                      {totalPagesRep > 1 && (
                        <div className="p-3 d-flex justify-content-center border-bottom">
                          <ForumPagination 
                            currentPage={currentPageRep}
                            totalPages={totalPagesRep}
                            onPageChange={setCurrentPageRep}
                          />
                        </div>
                      )}
                      {historyAdminBypass && (
                        <div className="px-4 py-2 small text-warning opacity-75 d-flex align-items-center gap-1">
                          <Lock size={12}/> {t('profile.rep_history_admin_note')}
                        </div>
                      )}
                      <Table hover className="mb-0">
                        <thead>
                          <tr>
                            <th className="px-4">{t('profile.rep_date')}</th>
                            <th className="text-center" title={t('profile.vote_type')}>
                              <div className="small fw-bold text-uppercase opacity-50">Type</div>
                            </th>
                            <th>{t('profile.rep_from')}</th>
                            <th className="text-center">{t('profile.rep_value')}</th>
                            <th>{t('profile.rep_comment')}</th>
                            {hasPermission(PERMISSIONS.DELETE_OTHERS_REPUTATION) && <th></th>}
                          </tr>
                        </thead>
                        <tbody>
                          {visibleRepLogs.map(log => {
                            const isAllowed = log.isAllowed !== false;
                            return (
                            <tr 
                              key={log.id} 
                              id={`rep-log-${log.id}`}
                              className={searchParams.get('log') === log.id ? 'highlight-rep-row' : ''}
                            >
                              <td className="px-4 py-3 small text-muted">
                                {log.created_at ? <Timestamp date={log.created_at} /> : '...'}
                              </td>
                              <td className="py-3 text-center">
                                <OverlayTrigger
                                  placement="top"
                                  overlay={
                                    <Tooltip>
                                      {log.post_id || log.topic_id ? (
                                        <>
                                          <div className="fw-bold">{t('profile.post_vote')}</div>
                                          {isAllowed && log.topic_title && <div className="small opacity-75 mt-1">{log.topic_title}</div>}
                                          {isAllowed && log.post_number && <div className="small opacity-75">#{log.post_number}</div>}
                                          {!isAllowed && <div className="small opacity-75 mt-1 text-warning d-flex align-items-center gap-1 justify-content-center"><Lock size={10}/> {t('forum.private_topic')}</div>}
                                        </>
                                      ) : (
                                        t('profile.profile_vote')
                                      )}
                                    </Tooltip>
                                  }
                                >
                                  <div className="d-inline-block">
                                    {log.post_id || log.topic_id ? (
                                      <MessageSquare size={16} className="text-primary opacity-75" />
                                    ) : (
                                      <User size={16} className="text-accent opacity-75" />
                                    )}
                                  </div>
                                </OverlayTrigger>
                              </td>
                              <td className="py-3">
                                {log.voter_id ? (
                                  <Link to={`/profile/${log.voter_id}`} className="text-decoration-none fw-semibold">
                                    {log.voter_nickname || 'User'}
                                  </Link>
                                ) : (
                                  <span className="fw-semibold text-muted">
                                    {log.voter_nickname || t('profile.anonymous')}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 text-center">
                                <OverlayTrigger
                                  placement="top"
                                  overlay={
                                    <Tooltip>
                                      {log.topic_id ? (
                                        <>
                                          {isAllowed && log.topic_title && <div className="fw-bold mb-1">{log.topic_title}</div>}
                                          {isAllowed && log.post_number && <div className="small opacity-75 mb-1">#{log.post_number}</div>}
                                          {!isAllowed && <div className="fw-bold mb-1 text-warning d-flex align-items-center gap-1 justify-content-center"><Lock size={12}/> {t('forum.private_topic')}</div>}
                                          {isAllowed && <div>{t('profile.go_to_post')}</div>}
                                        </>
                                      ) : (
                                        t('profile.profile_vote')
                                      )}
                                    </Tooltip>
                                  }
                                >
                                  <Badge
                                    bg={log.value > 0 ? 'success' : 'danger'}
                                    as={(log.topic_id && isAllowed) ? Link : 'span'}
                                    to={(log.topic_id && isAllowed) ? `/topic/${log.topic_id}${log.post_id ? `?post=${log.post_id}` : ''}` : undefined}
                                    className={log.topic_id ? 'text-decoration-none d-inline-flex align-items-center gap-1' : 'd-inline-flex align-items-center gap-1'}
                                    style={{ cursor: (log.topic_id && isAllowed) ? 'pointer' : 'default', padding: '0.4em 0.6em' }}
                                  >
                                    {log.value > 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                                    <span>{log.value > 0 ? `+${log.value}` : log.value}</span>
                                  </Badge>
                                </OverlayTrigger>
                              </td>
                              <td className="py-3 rep-comment-cell">
                                {isGuest ? (
                                  <span className="text-muted small italic">{t('profile.rep_comments_guest_hidden')}</span>
                                ) : (commentsHidden && log.voter_id !== profile?.uid) ? (
                                  <span className="text-muted small italic">{t('profile.rep_comments_hidden')}</span>
                                ) : (
                                  editingLogId === log.id ? (
                                    <div className="d-flex flex-column gap-2" style={{ minWidth: '200px' }}>
                                      <Form.Control
                                        as="textarea"
                                        rows={2}
                                        value={editLogComment}
                                        onChange={(e) => setEditLogComment(e.target.value)}
                                        placeholder={t('profile.your_comment_placeholder')}
                                        size="sm"
                                        className="modal-section-themed"
                                      />
                                      <div className="d-flex justify-content-end gap-1">
                                        <Button variant="outline-secondary" size="sm" onClick={() => setEditingLogId(null)} disabled={savingLogComment}>
                                          {t('common.cancel')}
                                        </Button>
                                        <Button variant="primary" size="sm" onClick={() => handleUpdateLogComment(log.id)} disabled={savingLogComment}>
                                          {savingLogComment ? t('common.loading') : t('common.save')}
                                        </Button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="d-flex justify-content-between align-items-center">
                                      <div className="text-break topic-text-pre-wrap">
                                        {commentsAdminBypass && log.comment && (
                                          <Lock size={10} className="text-warning opacity-50 me-1" />
                                        )}
                                        {log.comment || '—'}
                                      </div>
                                      {profile?.uid === log.voter_id && (
                                        <div className="d-flex gap-1 ms-2 align-items-center opacity-75">
                                          <Button 
                                            variant="link" 
                                            size="sm" 
                                            className="p-0 text-decoration-none text-muted"
                                            onClick={() => {
                                              setEditLogComment(log.comment || '');
                                              setEditingLogId(log.id);
                                            }}
                                            title={t('profile.edit_comment')}
                                          >
                                            <Settings size={14} />
                                          </Button>
                                          {log.comment && (
                                            <Button 
                                              variant="link" 
                                              size="sm" 
                                              className="p-0 text-decoration-none text-danger opacity-75 ms-1"
                                              onClick={async () => {
                                                if (window.confirm(t('profile.delete_comment_confirm'))) {
                                                  try {
                                                    await updateReputationComment(log, '');
                                                    showToast(t('profile.comment_deleted'));
                                                  } catch (err) {
                                                    showToast(err.message, 'danger');
                                                  }
                                                }
                                              }}
                                              title={t('profile.delete_comment')}
                                            >
                                              <Trash2 size={14} />
                                            </Button>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  )
                                )}
                              </td>
                              {canDeleteRepLog(log) && (
                                <td className="py-3 text-end pe-3">
                                  <Button
                                    size="sm"
                                    variant="link"
                                    className="text-danger p-0 opacity-50"
                                    style={{ lineHeight: 1 }}
                                    title={t('profile.rep_delete')}
                                    onClick={() => {
                                      setConfirmState({
                                        show: true,
                                        title: t('profile.rep_delete'),
                                        message: t('profile.rep_delete_confirm'),
                                        onConfirm: async () => {
                                          try {
                                            const valueToDelete = log.value;
                                            const postIdToDeleteFrom = log.post_id;
                                            await deleteReputation(log.id, profile.uid);
                                            
                                            // Optimistic update for logs and total reputation
                                            setRepLogs(prev => prev.filter(l => l.id !== log.id));
                                            setViewedProfile(prev => ({
                                              ...prev,
                                              reputation: (prev?.reputation || 0) - valueToDelete
                                            }));

                                            // Optimistic update for posts in the posts tab
                                            if (postIdToDeleteFrom) {
                                              setUserPosts(prev => prev.map(p => 
                                                p.id === postIdToDeleteFrom 
                                                  ? { ...p, reputation: (p.reputation || 0) - valueToDelete } 
                                                  : p
                                              ));
                                            }

                                            showToast(t('profile.entry_deleted'));
                                          } catch (err) {
                                            console.error(err);
                                            showToast(err.message, 'danger');
                                          }
                                        }
                                      });
                                    }}
                                  >
                                    <Trash2 size={14} />
                                  </Button>
                                </td>
                              )}
                            </tr>
                            );
                          })}
                        </tbody>
                      </Table>
                      {totalPagesRep > 1 && (
                        <div className="p-3 d-flex justify-content-center border-top">
                          <ForumPagination 
                            currentPage={currentPageRep}
                            totalPages={totalPagesRep}
                            onPageChange={setCurrentPageRep}
                          />
                        </div>
                      )}
                    </div>
                    );
                  })()}
                </Card.Body>
              </Card>
                </Tab>
              )}

              <Tab eventKey="posts" title={t('profile.tab_posts')}>
                <Card className="shadow-sm border-0 bg-card">
                  <Card.Header className="py-3 d-flex justify-content-between align-items-center flex-wrap gap-2">
                    <h5 className="mb-0">{t('profile.tab_posts')}</h5>
                    <Dropdown onSelect={(k) => { setPostFilter(k); setCurrentPagePosts(1); }} align="end" className="flex-shrink-0">
                      <Dropdown.Toggle 
                        variant="link" 
                        size="sm" 
                        className="d-flex align-items-center gap-2 custom-select-toggle text-light text-decoration-none" 
                        style={{ minWidth: '160px' }}
                      >
                        <Filter size={14} className="opacity-75" />
                        <span className="text-truncate">
                          {postFilter === 'all' ? t('profile.filter_all') : 
                           postFilter === 'account' ? t('profile.filter_account') : 
                           characters.find(c => `char_${c.id}` === postFilter)?.name || t('profile.filter_masks')}
                        </span>
                      </Dropdown.Toggle>
                      <Dropdown.Menu className="shadow-sm border-0 mt-1 custom-select-menu" style={{ minWidth: '220px' }}>
                        <Dropdown.Item eventKey="all" active={postFilter === 'all'}>
                          <div className="d-flex align-items-center gap-2">
                            <Filter size={14} />
                            {t('profile.filter_all')}
                          </div>
                        </Dropdown.Item>
                        <Dropdown.Item eventKey="account" active={postFilter === 'account'}>
                          <div className="d-flex align-items-center gap-2">
                            <User size={14} />
                            {t('profile.filter_account')}
                          </div>
                        </Dropdown.Item>
                        {characters.length > 0 && (
                          <>
                            <Dropdown.Divider />
                            <Dropdown.Header className="small text-muted text-uppercase fw-bold opacity-75" style={{ fontSize: '0.65rem', letterSpacing: '0.05em', paddingLeft: '1rem' }}>
                              {t('profile.filter_masks')}
                            </Dropdown.Header>
                            {characters.map(c => (
                              <Dropdown.Item key={c.id} eventKey={`char_${c.id}`} active={postFilter === `char_${c.id}`}>
                                {c.name}
                              </Dropdown.Item>
                            ))}
                          </>
                        )}
                      </Dropdown.Menu>
                    </Dropdown>
                    {isDeletedProfile && canDeleteUsers && totalUserPosts > 0 && (
                      <Button
                        variant="link"
                        size="sm"
                        className="text-danger text-decoration-none d-flex align-items-center gap-2 flex-shrink-0"
                        onClick={handleDeleteAllPosts}
                      >
                        <Trash2 size={14} />
                        {t('profile.delete_all_posts')}
                      </Button>
                    )}
                  </Card.Header>
                  <Card.Body className="p-0">
                    {(() => {
                      const totalPagesPosts = Math.ceil(totalUserPosts / POSTS_PER_PAGE);

                      if (userPosts.length === 0 && !loadingUserPosts) {
                        // The message has to follow the FILTER. With a mask
                        // selected, "This user hasn't posted anything yet" is
                        // false and actively confusing — they have posts, just not
                        // ones written as this character, and the reader is left
                        // looking for a bug that isn't there.
                        return (
                          <div className="p-4">
                            <ForumEmptyState
                              icon={MessageSquare}
                              title={postFilter === 'all'
                                ? t('profile.no_posts_user', 'Этот пользователь еще ничего не опубликовал.')
                                : t('profile.no_posts_filtered', 'Нет сообщений по этому фильтру.')}
                            />
                          </div>
                        );
                      }

                      const pagedPosts = userPosts;

                      return (
                        <div className="posts-history-list">
                          {totalPagesPosts > 1 && (
                            <div className="p-3 d-flex justify-content-center border-bottom">
                              <ForumPagination 
                                currentPage={currentPagePosts}
                                totalPages={totalPagesPosts}
                                onPageChange={setCurrentPagePosts}
                              />
                            </div>
                          )}
                          {loadingUserPosts ? (
                            Array.from({ length: 3 }).map((_, i) => (
                              <div key={i} className="p-4 border-bottom opacity-50">
                                <Skeleton width="60%" height="1.5rem" className="mb-2" />
                                <Skeleton width="40%" height="0.8rem" className="mb-3" />
                                <Skeleton count={2} height="0.8rem" />
                              </div>
                            ))
                          ) : (
                            pagedPosts.map((post, idx) => {
                              const category = categories.find(c => c.id === post.category_id);
                              
                              // Only show border-bottom if not the last item OR if pagination follows
                              const isLastItem = idx === pagedPosts.length - 1;
                              const showBorder = !isLastItem || totalPagesPosts > 1;

                              return (
                                <div key={post.id} className={`p-3 hover-bg-light transition-all ${showBorder ? 'border-bottom' : ''}`}>
                                  <div className="d-flex justify-content-between align-items-start mb-2">
                                    <div className="min-w-0">
                                      <Link 
                                        to={`/topic/${post.topic_id}?post=${post.id}`} 
                                        className="fw-bold text-decoration-none d-block line-clamp-2"
                                        style={{ fontSize: '1.1rem', lineHeight: '1.25' }}
                                      >
                                        {post.topic_title || '...'}
                                      </Link>
                                      <div className="d-flex align-items-center gap-2 mt-1">
                                        {category && (
                                          <Badge bg="secondary" className="opacity-75 fw-normal" style={{ fontSize: '0.7rem' }}>
                                            {resolveField(category.name || category.title, lang)}
                                          </Badge>
                                        )}
                                        <span className="text-muted small">
                                          {post.created_at ? <Timestamp date={post.created_at} /> : '...'}
                                        </span>
                                      </div>
                                    </div>
                                    {/* THE MASK BADGE.
                                        It carried only `badge-character`, so the
                                        theme rules — which are all scoped to
                                        `.role-badge.badge-character` — never matched
                                        it and the row rendered the stock Bootstrap
                                        blue, against every theme. Adding the
                                        `role-badge` class is what puts it back in the
                                        themed system: the same violet/amber ghost
                                        styling a mask gets in a topic.

                                        `size="sm"` keeps it from outweighing the
                                        topic headline it sits beside, and the tooltip
                                        carries the account nickname the server now
                                        attaches, so the same "who is really behind
                                        this mask" answer works here too.

                                        `characterName` is what makes the badge name
                                        the character rather than read "Char." for
                                        every row: the server already puts the
                                        mask's own name into the author DTO on
                                        a masked post (applyMask), and this list has
                                        no author header to show it, so the badge was
                                        the only place it could appear. Two rows
                                        written as two different characters were
                                        otherwise indistinguishable. */}
                                    {post.author?.is_character && (
                                      <ForumCharacterBadge
                                        characterName={post.author?.display_name}
                                        ownerName={post.author?.owner_name}
                                        size="sm"
                                        className="ms-2"
                                      />
                                    )}
                                  </div>
                                  <div className="post-preview text-muted small text-break line-clamp-4">
                                    <BBCode rolls={post.rolls} authorId={post.author?.user_id} authorRole={post.author?.role}>{post.content}</BBCode>
                                  </div>
                                </div>
                              );
                            })
                          )}
                          
                          {!loadingUserPosts && totalPagesPosts > 1 && (
                            <div className="p-3 d-flex justify-content-center border-top">
                              <ForumPagination 
                                currentPage={currentPagePosts}
                                totalPages={totalPagesPosts}
                                onPageChange={setCurrentPagePosts}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </Card.Body>
                </Card>
              </Tab>




              {canEditAnyAccount && !isDeletedProfile && (
              <Tab eventKey="account" title={t('profile.tab_profile')}>
                <Card className="shadow-sm border-0 bg-card">
                  <Card.Header className="py-3">
                    <h5 className="mb-0">{t('profile.tab_profile')}</h5>
                  </Card.Header>
                  <Card.Body className="p-4">
                    <Form>
                      <Form.Group className="mb-3">
                        <Form.Label className="fw-bold d-flex align-items-center flex-wrap mb-1">
                          {t('profile.nickname')}
                          {!canEditNickname && <Lock size={14} className="ms-2 opacity-50 text-muted" />}
                        </Form.Label>
                        <Form.Control
                          type="text"
                          value={accountFormData.nickname}
                          onChange={(e) => setAccountFormData({ ...accountFormData, nickname: e.target.value })}
                          placeholder="Display Name"
                          disabled={!canEditNickname}
                          style={!canEditNickname ? { opacity: 0.5, cursor: 'not-allowed' } : {}}
                        />
                      </Form.Group>
                      {hasPermission(PERMISSIONS.POST_REPLY) && (
                        <Form.Group className="mb-3">
                          <div className="d-flex justify-content-between align-items-center mb-1">
                            <Form.Label className="fw-bold mb-0 d-flex align-items-center">
                              {t('profile.status_line')}
                              {!canEditStatus && <Lock size={14} className="ms-2 opacity-50 text-muted" />}
                            </Form.Label>
                            <small className="text-muted">{(accountFormData.status_line || '').length}/30</small>
                          </div>
                          <Form.Control
                            type="text"
                            value={accountFormData.status_line}
                            onChange={(e) => setAccountFormData({ ...accountFormData, status_line: e.target.value })}
                            placeholder="What's on your mind?"
                            maxLength={30}
                            disabled={!canEditStatus}
                            style={!canEditStatus ? { opacity: 0.5, cursor: 'not-allowed' } : {}}
                          />
                        </Form.Group>
                      )}
                      {/* Avatar controls. The uploader renders on the OWN
                          profile via /me/avatar, and on a FOREIGN profile
                          via the per-user route — but only for a viewer
                          with edit_others_avatars (which is what
                          canEditAvatar means off the own profile). Without
                          either avatar right, nothing renders here. */}
                      {isOwn && canEditAvatar && (
                        <Form.Group className="mb-3">
                          {/* Staged avatar: picking a file or confirming a
                              URL only previews it in this uploader — the
                              bytes/URL are applied by Save (see
                              handleSaveProfileTab), never on select. No
                              onChange here: the form must never receive the
                              staged value, only the server-confirmed one
                              applyAvatarUrl writes. */}
                          <AvatarUploader
                            label={
                              <div className="d-flex align-items-center mb-2">
                                <span className="fw-bold m-0 p-0" style={{ fontSize: '0.875rem' }}>{t('profile.avatar')}</span>
                              </div>
                            }
                            value={accountFormData.avatar_url}
                            name={accountFormData.nickname}
                            onStage={stageMyAvatarFile}
                            onStageUrl={stageAvatarUrl}
                            stagedPreview={stagedAvatarPreview}
                            onClearStaged={clearStagedAvatar}
                            allowGifs={settings?.allowGifAvatars !== false}
                            storagePath={`users/${uid}/avatar`}
                            size={100}
                            canUpload={profile?.role !== 'pending'}
                            disabled={false}
                          />
                          {accountFormData.avatar_url ? (
                            <Button
                              variant="link"
                              size="sm"
                              className="text-decoration-none p-0 text-danger small"
                              onClick={() => handleDeleteAvatar()}
                            >
                              {t('profile.avatar_delete')}
                            </Button>
                          ) : null}
                        </Form.Group>
                      )}
                      {!isOwn && canEditAvatar && (
                        <Form.Group className="mb-3">
                          {/* Same staged model as the own profile above,
                              applied through the per-user PUT at Save. */}
                          <AvatarUploader
                            label={
                              <div className="d-flex align-items-center mb-2">
                                <span className="fw-bold m-0 p-0" style={{ fontSize: '0.875rem' }}>{t('profile.avatar')}</span>
                              </div>
                            }
                            value={accountFormData.avatar_url}
                            name={accountFormData.nickname}
                            onStage={stageMyAvatarFile}
                            onStageUrl={stageAvatarUrl}
                            stagedPreview={stagedAvatarPreview}
                            onClearStaged={clearStagedAvatar}
                            allowGifs={settings?.allowGifAvatars !== false}
                            storagePath={`users/${uid}/avatar`}
                            size={100}
                            canUpload={profile?.role !== 'pending'}
                            disabled={false}
                          />
                          {accountFormData.avatar_url ? (
                            <Button
                              variant="link"
                              size="sm"
                              className="text-decoration-none p-0 text-danger small"
                              onClick={() => handleDeleteAvatar(uid)}
                            >
                              {t('profile.avatar_delete')}
                            </Button>
                          ) : null}
                        </Form.Group>
                      )}

                      {hasPermission(PERMISSIONS.POST_REPLY) && (
                        <>
                          <hr className="my-4" />
                          <Form.Group className="mb-4">
                            <Form.Label className="fw-bold text-primary small text-uppercase d-flex align-items-center mb-1" style={{ letterSpacing: '0.05em' }}>
                              {t('profile.signature')}
                              {!canEditSignature && <Lock size={14} className="ms-2 opacity-50 text-muted" />}
                            </Form.Label>
                            <Form.Control
                              as="textarea"
                              rows={3}
                              value={accountFormData.signature}
                              onChange={(e) => setAccountFormData({ ...accountFormData, signature: e.target.value })}
                              placeholder={t('profile.signature_help')}
                              disabled={!canEditSignature}
                              style={!canEditSignature ? { opacity: 0.5, cursor: 'not-allowed' } : {}}
                            />
                          </Form.Group>
                        </>
                      )}

                      <hr className="my-4" />
                      <h6 className="mb-1 text-primary uppercase small fw-bold d-flex align-items-center gap-2">
                        <ClipboardList size={18} /> {t('profile.additional_info')}
                      </h6>
                      <p className="small text-muted mb-3">
                        {t('profile.info_visibility_desc')}
                      </p>
                      <Row>
                        <Col md={6}>
                          <Form.Group className="mb-3">
                            <Form.Label className="fw-bold d-flex align-items-center gap-2 small text-uppercase opacity-75">
                              <MapPin size={14} /> {t('profile.location')}
                            </Form.Label>
                            <Form.Control
                              type="text"
                              value={accountFormData.location}
                              onChange={(e) => setAccountFormData({ ...accountFormData, location: e.target.value })}
                              placeholder={t('profile.location_placeholder')}
                            />
                          </Form.Group>
                        </Col>
                        <Col md={6}>
                          <Form.Group className="mb-3">
                            <Form.Label className="fw-bold d-flex align-items-center gap-2 small text-uppercase opacity-75">
                              <Cake size={14} /> {t('profile.birthday')}
                            </Form.Label>
                            <Form.Control
                              type="text"
                              value={accountFormData.birthday}
                              onChange={(e) => setAccountFormData({ ...accountFormData, birthday: e.target.value })}
                              placeholder="e.g. 15 June"
                            />
                          </Form.Group>
                        </Col>
                      </Row>

                      <Row>
                        <Col md={6}>
                          <Form.Group className="mb-3">
                            <Form.Label className="fw-bold d-flex align-items-center gap-2 small text-uppercase opacity-75">
                              <Briefcase size={14} /> {t('profile.occupation')}
                            </Form.Label>
                            <Form.Control
                              type="text"
                              value={accountFormData.occupation}
                              onChange={(e) => setAccountFormData({ ...accountFormData, occupation: e.target.value })}
                            />
                          </Form.Group>
                        </Col>
                        <Col md={6}>
                          <Form.Group className="mb-3">
                            <Form.Label className="fw-bold d-flex align-items-center gap-2 small text-uppercase opacity-75">
                              <Heart size={14} /> {t('profile.interests')}
                            </Form.Label>
                            <Form.Control
                              type="text"
                              value={accountFormData.interests}
                              onChange={(e) => setAccountFormData({ ...accountFormData, interests: e.target.value })}
                            />
                          </Form.Group>
                        </Col>
                      </Row>

                      <Form.Group className="mb-3">
                        <Form.Label className="fw-bold d-flex align-items-center gap-2 small text-uppercase opacity-75">
                          <Share2 size={14} /> {t('profile.contacts')}
                        </Form.Label>
                        <Form.Control
                          as="textarea"
                          rows={2}
                          value={accountFormData.contacts}
                          onChange={(e) => setAccountFormData({ ...accountFormData, contacts: e.target.value })}
                          placeholder={t('profile.contacts_help')}
                        />
                      </Form.Group>

                      <Form.Group className="mb-3">
                        <Form.Label className="fw-bold d-flex align-items-center gap-2 small text-uppercase opacity-75">
                          <User size={14} /> {t('profile.bio')}
                        </Form.Label>
                        <Form.Control
                          as="textarea"
                          rows={4}
                          value={accountFormData.bio}
                          onChange={(e) => setAccountFormData({ ...accountFormData, bio: e.target.value })}
                          placeholder={t('profile.bio_help')}
                        />
                      </Form.Group>

                      <Button
                        variant="primary"
                        onClick={handleSaveAccount}
                        className="px-4 d-flex align-items-center gap-2"
                        disabled={savingAccount}
                      >
                        {savingAccount ? (
                          <>
                            <ForumSpinner size="sm" />
                            {t('common.loading')}
                          </>
                        ) : (
                          <>
                            <Save size={18} />
                            {t('common.save')}
                          </>
                        )}
                      </Button>
                    </Form>
                  </Card.Body>
                </Card>
              </Tab>
            )}

            {profile?.uid === uid && (
              <Tab eventKey="settings" title={t('profile.tab_settings')}>
                <Card className="shadow-sm border-0 bg-card">
                  <Card.Header className="py-3">
                    <h5 className="mb-0">{t('profile.tab_settings')}</h5>
                  </Card.Header>
                  <Card.Body className="p-4">
                    <Form>
                      <Row>
                        <Col md={6}>
                          <Form.Group className="mb-3">
                            <Form.Label className="fw-bold">{t('profile.language')}</Form.Label>
                            <Dropdown className="w-100">
                              <Dropdown.Toggle 
                                variant="outline-management" 
                                className="w-100 d-flex justify-content-between align-items-center custom-select-toggle"
                              >
                                {t('common.language_' + accountFormData.language) || accountFormData.language}
                              </Dropdown.Toggle>
                              <Dropdown.Menu className="w-100 custom-select-menu shadow-sm">
                                {SUPPORTED_LANGUAGES.map((lng) => (
                                  <Dropdown.Item
                                    key={lng.code}
                                    active={accountFormData.language === lng.code}
                                    onClick={() => setAccountFormData({ ...accountFormData, language: lng.code })}
                                  >
                                    {t(lng.labelKey)}
                                  </Dropdown.Item>
                                ))}
                              </Dropdown.Menu>
                            </Dropdown>
                          </Form.Group>
                        </Col>
                        <Col md={6}>
                          <Form.Group className="mb-3">
                            <Form.Label className="fw-bold">{t('profile.theme')}</Form.Label>
                            <Dropdown className="w-100">
                              <Dropdown.Toggle 
                                variant="outline-management" 
                                className="w-100 d-flex justify-content-between align-items-center custom-select-toggle"
                              >
                                {accountFormData.theme === 'light' ? builtinThemeLabel('light') :
                                 accountFormData.theme === 'dark' ? builtinThemeLabel('dark') :
                                 accountFormData.theme === 'neutral' ? builtinThemeLabel('neutral') :
                                 designs.find(d => d.id === accountFormData.theme)?.name || accountFormData.theme || t('profile.theme_dark')}
                              </Dropdown.Toggle>
                              <Dropdown.Menu className="w-100 custom-select-menu shadow-sm">
                                {['light', 'dark', 'neutral'].filter(builtinThemeVisible).map((key) => (
                                  <Dropdown.Item
                                    key={key}
                                    active={accountFormData.theme === key}
                                    onClick={() => setAccountFormData({ ...accountFormData, theme: key })}
                                  >
                                    {builtinThemeLabel(key)}
                                  </Dropdown.Item>
                                ))}
                                {settings?.allowUserCustomDesign && designs.filter(d => d.isActive && d.showInList).length > 0 && (
                                  <>
                                    <Dropdown.Divider />
                                    <Dropdown.Header className="small text-muted text-uppercase fw-bold opacity-75">
                                      {t('profile.custom_designs')}
                                    </Dropdown.Header>
                                    {designs.filter(d => d.isActive && d.showInList).map(d => (
                                      <Dropdown.Item
                                        key={d.id}
                                        active={accountFormData.theme === d.id}
                                        onClick={() => setAccountFormData({ ...accountFormData, theme: d.id })}
                                      >
                                        {d.name}
                                      </Dropdown.Item>
                                    ))}
                                  </>
                                )}
                              </Dropdown.Menu>
                            </Dropdown>
                          </Form.Group>
                        </Col>
                      </Row>

                      {profile?.role !== 'spectator' && (
                        <>
                          <hr className="my-4" />
                          <h6 className="mb-3 text-primary uppercase small fw-bold">Reputation Privacy</h6>
                          <Form.Check
                            type="switch"
                            id="rep-history-switch"
                            label={t('profile.rep_privacy_show_history')}
                            className="mb-2"
                            checked={accountFormData.rep_show_history}
                            onChange={(e) => setAccountFormData({ ...accountFormData, rep_show_history: e.target.checked })}
                          />
                          <Form.Check
                            type="switch"
                            id="rep-comments-switch"
                            label={t('profile.rep_privacy_show_comments')}
                            className="mb-4"
                            checked={accountFormData.rep_show_comments}
                            onChange={(e) => setAccountFormData({ ...accountFormData, rep_show_comments: e.target.checked })}
                          />
                        </>
                      )}

                      {/* ── Notification Settings ───────────────────────── */}
                      <hr className="my-4" />
                      <h6 className="mb-1 text-primary small fw-bold d-flex align-items-center gap-2">
                        <Bell size={15} /> {t('profile.notifications_section')}
                      </h6>
                      <p className="small text-muted mb-3" style={{ maxWidth: '480px' }}>
                        {t('profile.notif_section_desc')}
                      </p>
                      <Form.Check
                        type="switch"
                        id="notif-topic-reply-switch"
                        label={t('profile.notif_topic_reply')}
                        className="mb-2"
                        checked={accountFormData.notif_topic_reply}
                        onChange={(e) => setAccountFormData({ ...accountFormData, notif_topic_reply: e.target.checked })}
                      />
                      <Form.Check
                        type="switch"
                        id="notif-post-quoted-switch"
                        label={t('profile.notif_post_quoted')}
                        className="mb-2"
                        checked={accountFormData.notif_post_quoted}
                        onChange={(e) => setAccountFormData({ ...accountFormData, notif_post_quoted: e.target.checked })}
                      />
                      <Form.Check
                        type="switch"
                        id="notif-reputation-switch"
                        label={t('profile.notif_reputation')}
                        className="mb-2"
                        checked={accountFormData.notif_reputation}
                        onChange={(e) => setAccountFormData({ ...accountFormData, notif_reputation: e.target.checked })}
                      />
                      <Form.Check
                        type="switch"
                        id="notif-post-reaction-switch"
                        label={t('profile.notif_post_reaction')}
                        className="mb-2"
                        checked={accountFormData.notif_post_reaction}
                        onChange={(e) => setAccountFormData({ ...accountFormData, notif_post_reaction: e.target.checked })}
                      />
                      {(hasPermission(PERMISSIONS.APPROVE_USERS) || hasPermission(PERMISSIONS.BAN_USERS) || hasPermission(PERMISSIONS.DELETE_USERS)) && (
                        <Form.Check
                          type="switch"
                          id="notif-new-registration-switch"
                          label={t('profile.notif_new_registration')}
                          className="mb-2"
                          checked={accountFormData.notif_new_registration}
                          onChange={(e) => setAccountFormData({ ...accountFormData, notif_new_registration: e.target.checked })}
                        />
                      )}

                      {/* ── Email Notifications (Brevo) ────────────────── */}
                      <hr className="my-4" />
                      <h6 className="mb-1 text-primary small fw-bold d-flex align-items-center gap-2">
                        <Mail size={15} /> {t('profile.email_notif_title')}
                      </h6>
                      <p className="small text-muted mb-3" style={{ maxWidth: '520px' }}>
                        {t('profile.email_notif_desc')}
                      </p>
                      <Form.Check
                        type="switch"
                        id="email-notif-dms-switch"
                        label={t('profile.email_notif_dms')}
                        className="mb-2"
                        checked={accountFormData.email_notif_dms}
                        onChange={(e) => setAccountFormData({ ...accountFormData, email_notif_dms: e.target.checked })}
                      />
                      <Form.Check
                        type="switch"
                        id="email-notif-replies-switch"
                        label={t('profile.email_notif_topic_replies')}
                        className="mb-2"
                        checked={accountFormData.email_notif_topic_replies}
                        onChange={(e) => setAccountFormData({ ...accountFormData, email_notif_topic_replies: e.target.checked })}
                      />

                      {/* ── Sound Settings ──────────────────────────────── */}
                      <hr className="my-4" />
                      <h6 className="mb-1 text-primary small fw-bold d-flex align-items-center gap-2">
                        <Volume2 size={15} /> {t('profile.sound_section')}
                      </h6>
                      <Form.Check
                        type="switch"
                        id="sound-enabled-switch"
                        label={t('profile.sound_enabled')}
                        className="mb-3"
                        checked={accountFormData.soundEnabled}
                        onChange={(e) => setAccountFormData({ ...accountFormData, soundEnabled: e.target.checked })}
                      />
                      {accountFormData.soundEnabled && (
                        <div className="mb-3" style={{ maxWidth: '360px' }}>
                          <div className="d-flex align-items-center justify-content-between mb-1">
                            <Form.Label className="small fw-bold mb-0">{t('profile.sound_volume')}</Form.Label>
                            <span className="small text-muted">{accountFormData.soundVolume}%</span>
                          </div>
                          <Form.Range
                            min={1}
                            max={100}
                            step={1}
                            value={accountFormData.soundVolume}
                            onChange={(e) => setAccountFormData({ ...accountFormData, soundVolume: Number(e.target.value) })}
                          />
                          <div className="d-flex justify-content-between" style={{ fontSize: '0.7rem', opacity: 0.5 }}>
                            <span>1%</span><span>100%</span>
                          </div>
                        </div>
                      )}
                      <Button
                        variant="outline-secondary"
                        size="sm"
                        className="d-flex align-items-center gap-2 mb-4"
                        onClick={() => playNotificationSound(accountFormData.soundEnabled ? accountFormData.soundVolume : 40)}
                      >
                        <Volume2 size={14} /> {t('profile.sound_test')}
                      </Button>

                      {/* ── Push Notifications ────────────────────────── */}
                      <hr className="my-4" />
                      <h6 className="mb-1 text-primary small fw-bold d-flex align-items-center gap-2">
                        <Bell size={15} /> {t('profile.push_notifications_title')}
                      </h6>
                      <p className="small text-muted mb-3" style={{ maxWidth: '520px' }}>
                        {t('profile.push_notifications_desc')}
                      </p>

                      {profile?.uid === uid && (
                        <div className="mb-3">
                          <Form.Check
                            type="switch"
                            id="push-notifications-enabled-switch"
                            label={t('profile.push_notifications_enabled')}
                            className="mb-2"
                            checked={accountFormData.push_notifications_enabled}
                            onChange={(e) => setAccountFormData({ ...accountFormData, push_notifications_enabled: e.target.checked })}
                          />
                          <Form.Check
                            type="switch"
                            id="push-notifications-unfocused-switch"
                            label={t('profile.push_notifications_unfocused')}
                            className="mb-2"
                            checked={accountFormData.push_notifications_unfocused}
                            onChange={(e) => setAccountFormData({ ...accountFormData, push_notifications_unfocused: e.target.checked })}
                          />
                          <div className="text-muted small">{t('profile.push_notifications_unfocused_help')}</div>
                        </div>
                      )}

                      <div className="mb-4">
                        <small className="text-muted d-block mb-2">{t('profile.push_devices_title')}</small>
                        {pushDevices.length > 0 ? (
                          <Table striped bordered size="sm" className="w-100">
                            <thead>
                              <tr>
                                <th>{t('common.device')}</th>
                                <th>{t('common.status')}</th>
                                <th className="text-end">{t('common.action')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {pushDevices.map((device) => (
                                <tr key={device.id} className="align-middle">
                                  <td>
                                    {formatDeviceLabel(device.user_agent) || t('profile.push_unknown_device')}
                                    {device.endpoint === pushCurrentEndpoint && (
                                      <span className="badge bg-primary rounded-pill ms-2">
                                        {t('profile.push_this_device')}
                                      </span>
                                    )}
                                  </td>
                                  <td>
                                    <span className="badge bg-success">{t('profile.push_device_active')}</span>
                                  </td>
                                  <td className="text-end">
                                    <Button
                                      variant="outline-danger"
                                      size="sm"
                                      onClick={() => pushUnsubscribe(device.id)}
                                    >
                                      {t('common.remove')}
                                    </Button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </Table>
                        ) : (
                          <div className="text-muted small text-center py-3">
                            {t('profile.push_no_devices')}
                          </div>
                        )}
                      </div>

                      {/* Push failures used to die silently: the hook kept
                          the error in state nobody rendered, so on mobile a
                          tap on Subscribe did nothing visible at all. The
                          error now stays on screen until the next attempt,
                          and when push is unavailable in this browser the
                          disabled button gets its reason next to it. */}
                      {!pushSupported && (
                        <div className="text-muted small mb-4">{t('profile.push_not_supported')}</div>
                      )}
                      {pushError && (
                        <div className="text-danger small mb-4">{pushError}</div>
                      )}

                      {/* Once this device is subscribed there is nothing
                          left to subscribe: the button goes away entirely
                          (the device stays in the table above, with Remove).
                          A merely disabled button would still sit there and
                          invite another subscribe call. */}
                      {!pushSubscribedThisDevice && (
                        <div className="mb-4">
                          <Button
                            variant="outline-secondary"
                            size="sm"
                            className="w-auto"
                            disabled={pushSubscribing || !pushSupported}
                            onClick={pushSubscribe}
                          >
                            {t('profile.push_subscribe_btn')}
                          </Button>
                        </div>
                      )}

                      {/* Debug test push: sends a test notification to ALL of
                          this account's devices right now, bypassing the
                          offline-only gate — that is the point, the channel
                          is tested while the user is online looking at the
                          result. Shown once at least one device is
                          subscribed; the result stays on screen until the
                          next press. */}
                      {pushDevices.length > 0 && (
                        <div className="mb-4">
                          <Button
                            variant="outline-secondary"
                            size="sm"
                            className="w-auto"
                            disabled={pushTesting}
                            onClick={async () => {
                              const res = await pushSendTest(t('profile.push_test_title'), t('profile.push_test_body'));
                              setPushTestResult(res);
                            }}
                          >
                            {t('profile.push_test_btn')}
                          </Button>
                          {pushTestResult && (
                            <>
                              {pushTestResult.results && pushTestResult.results.length > 0 ? (
                                <ul className="small mt-2 mb-0">
                                  {pushTestResult.results.map((r) => {
                                    const device = pushDevices.find((d) => d.id === r.id);
                                    const label = device
                                      ? (formatDeviceLabel(device.user_agent) || t('profile.push_unknown_device'))
                                      : t('profile.push_unknown_device');
                                    return (
                                      <li key={r.id} className={r.sent ? 'text-success' : 'text-danger'}>
                                        {label}
                                        {' — '}
                                        {r.sent
                                          ? t('profile.push_test_device_sent')
                                          : (r.code === 'dead'
                                            ? t('profile.push_test_device_dead')
                                            : t('profile.push_test_device_failed', { error: r.error || t('profile.push_err_unknown_subscribe') }))}
                                      </li>
                                    );
                                  })}
                                </ul>
                              ) : (
                                <div className="text-danger small mt-2">
                                  {t('profile.push_test_failed', { error: pushTestResult.error || t('profile.push_err_unknown_subscribe') })}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      {/* The form's Save belongs to the whole settings tab
                          (including the push toggle), not to the push block:
                          it lives on its own row, so the two actions can no
                          longer read as one button group. Styled like the
                          account tab's Save, with the same saving state. */}
                      <hr className="my-4" />
                      <div className="d-flex justify-content-end">
                        <Button
                          variant="primary"
                          onClick={handleSaveSettingsTab}
                          className="px-4 d-flex align-items-center gap-2"
                          disabled={savingAccount}
                        >
                          {savingAccount ? (
                            <>
                              <ForumSpinner size="sm" />
                              {t('common.loading')}
                            </>
                          ) : (
                            <>
                              <Save size={18} />
                              {t('common.save')}
                            </>
                          )}
                        </Button>
                      </div>
                    </Form>
                  </Card.Body>
                </Card>
              </Tab>
              )}

              {/* The security tab: managing one's own sign-in methods is the
                  account holder's business whatever their status — a pending
                  member can edit their password, email and linked providers
                  just like anyone else. */}
              {profile?.uid === uid && !isLimitedProfile && (
                <Tab eventKey="security" title={t('profile.tab_security')}>
                  <SecurityTab />
                </Tab>
              )}
            </Tabs>
            )}
          </Col>
        )}
      </Row>

      <ForumModal
        show={showModal}
        onHide={() => setShowModal(false)}
        title={editingChar ? t('profile.edit_character') : t('profile.add_character')}
        footer={
          <>
            <Button variant="outline-secondary" onClick={() => setShowModal(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={handleSaveCharacter}>
              {editingChar ? t('common.save') : t('profile.add_character')}
            </Button>
          </>
        }
      >
        <Form>
          <Form.Group className="mb-3" controlId="charName">
            <Form.Label className="fw-bold">{t('profile.character_name')}</Form.Label>
            <Form.Control
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="e.g. Aragorn"
            />
          </Form.Group>

          <Form.Group className="mb-3" controlId="charStatus">
            <div className="d-flex justify-content-between align-items-center mb-1">
              <Form.Label className="fw-bold mb-0">{t('profile.character_status')}</Form.Label>
              <small className="text-muted">{(formData.status_line || '').length}/30</small>
            </div>
            <Form.Control
              type="text"
              value={formData.status_line}
              onChange={(e) => setFormData({ ...formData, status_line: e.target.value })}
              placeholder={t('profile.character_status_placeholder')}
              maxLength={30}
            />
          </Form.Group>

          <AvatarUploader
            label={<div className="fw-bold mb-2">{t('profile.character_avatar')}</div>}
            value={charAvatarPreview || formData.avatar_url}
            name={formData.name}
            allowGifs={settings?.allowGifAvatars !== false}
            // until Save creates it, so the file is held here and flushed in
            // handleSaveCharacter — otherwise picking an image while adding a
            // character would silently do nothing.
            onUpload={(blob, filename) => handleCharacterAvatarUpload(editingChar?.id, blob, filename)}
            onChange={(url) => {
              // The NEW-mask branch returns a LOCAL object URL, which must
              // never enter formData.avatar_url — that column is a 512-char
              // text field (see handleCharacterAvatarUpload). Its preview
              // lives in charAvatarPreview instead. Only an EXISTING mask's
              // upload returns the server URL, which is safe to store in the
              // form (and even that is never sent back: toCharacterPayload
              // deliberately omits avatar_url).
              if (editingChar?.id) {
                setFormData({ ...formData, avatar_url: url });
              } else {
                setCharAvatarPreview((prev) => {
                  if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
                  return url;
                });
              }
            }}
            storagePath={maskAvatarPath(uid, avatarSlot)}
            size={100}
          />
          
          <Form.Group className="mt-3" controlId="charSignature">
            <Form.Label className="fw-bold">{t('profile.character_signature')}</Form.Label>
            <Form.Control
              as="textarea"
              rows={3}
              value={formData.signature}
              onChange={(e) => setFormData({ ...formData, signature: e.target.value })}
              placeholder={t('profile.character_signature_placeholder')}
            />
          </Form.Group>
        </Form>
      </ForumModal>

      <ConfirmModal 
        show={confirmState.show}
        onHide={() => setConfirmState(prev => ({ ...prev, show: false }))}
        onConfirm={confirmState.onConfirm}
        title={confirmState.title}
        message={confirmState.message}
        confirmText={confirmState.confirmText}
      />



      {/* Profile Reputation Modal. ForumModal closes by unmounting (no exit
          transition), so the re-render storm of a vote cannot strand the
          dialog in the flow the way the old raw react-bootstrap Modal did.
          The header drops its pb-0 for the same reason as in AuthModal: the
          body already carries pt-4, and the extra header padding pushed the
          title away from the close button. */}
      <ForumModal
        show={showRepModal}
        onHide={() => setShowRepModal(false)}
        title={t('profile.rep_modal_title')}
        titleClassName="fw-bold text-accent"
        headerClassName="border-0"
        bodyClassName="pt-4"
        footerClassName="border-0 pt-0"
        className="reputation-modal shadow-lg"
        footer={
          <>
            <Button variant="outline-secondary" onClick={() => setShowRepModal(false)} disabled={submittingRep}>
              {t('common.cancel')}
            </Button>
            <Button 
              variant={repValue > 0 ? 'success' : 'danger'} 
              onClick={handleRepVote} 
              disabled={submittingRep}
              className="px-4 fw-bold shadow-sm"
            >
              {submittingRep ? <ForumSpinner size="sm" className="forum-spinner--gap-end" /> : null}
              {t('profile.rep_vote_btn')}
            </Button>
          </>
        }
      >
          <div className="text-center mb-4">
            <h5 className="mb-2">
              {t('profile.rep_your_vote_for')} <strong>{viewedProfile?.nickname}</strong>: 
              <span className={`ms-2 fs-4 fw-bold ${repValue > 0 ? 'text-success' : 'text-danger'}`}>
                {repValue > 0 ? `+${repValue}` : repValue}
              </span>
            </h5>
            <p className="text-muted small">
              {t('profile.rep_add_comment')}
            </p>
          </div>
          <Form.Group>
            <Form.Control
              as="textarea"
              rows={3}
              value={repComment}
              onChange={(e) => setRepComment(e.target.value)}
              placeholder={t('profile.rep_comment_placeholder')}
              maxLength={200}
            />
            <div className="d-flex justify-content-between mt-1 small text-muted">
              <span><i className="bi bi-info-circle me-1"></i>{t('profile.rep_no_links_hint')}</span>
              <span>{repComment.length}/200</span>
            </div>
          </Form.Group>
      </ForumModal>



    </Container>
  );
};

export default ProfilePage;

import { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '../../../contexts/AuthProvider';
import { useI18n } from '../../../contexts/I18nProvider';
import { useTheme } from '../../../contexts/ThemeProvider';
import { useToast } from '../../../contexts/ToastProvider';
import { checkNicknameExists } from '../../../api/forum';
import { fetchUserProfile, invalidateUserProfileCache } from '../../../api/auth-resources';
import {
  fetchEditableProfileFields,
  saveMyProfileFieldValues,
  saveUserProfileFieldValues,
} from '../../../api/profile-fields';
import {
  uploadMyAvatar, deleteMyAvatar, deleteUserAvatar, uploadUserAvatar,
  uploadMyHero, deleteMyHero, deleteUserHero, uploadUserHero,
} from '../../../api/avatars';
import { invalidateAvatarCache } from '../../common/ForumAuthorAvatar';

// «Данные аккаунта» and «Дополнительная информация» are separate
// dashboard tabs (owner, 2026-12-29) over one shared form/save: the
// per-tab key lists drive each tab's dirty badge, the union is what
// saveAccountTab diffs and writes.
export const ACCOUNT_TAB_KEYS = ['nickname', 'status_line'];
export const ADDITIONAL_INFO_TAB_KEYS = [
  'bio',
  'location',
  'birthday',
  'occupation',
  'interests',
  'contacts',
];
export const PROFILE_TAB_KEYS = [...ACCOUNT_TAB_KEYS, ...ADDITIONAL_INFO_TAB_KEYS];
export const PROFILE_TAB_SETTINGS_KEYS = ['signature'];
export const PREFERENCES_TAB_KEYS = ['theme', 'language', 'rep_show_history', 'rep_show_comments'];
export const NOTIFICATIONS_TAB_KEYS = [
  'notif_topic_reply',
  'notif_post_quoted',
  'notif_reputation',
  'notif_post_reaction',
  'notif_new_registration',
  'email_notif_dms',
  'email_notif_topic_replies',
  'email_notif_announcements',
  'soundEnabled',
  'soundVolume',
  'push_notifications_enabled',
  'push_notifications_unfocused',
];
export const SETTINGS_TAB_KEYS = [...PREFERENCES_TAB_KEYS, ...NOTIFICATIONS_TAB_KEYS];

/**
 * useProfileForm — owns the account/preferences/notifications form state,
 * snapshot seed matching (so background last_seen/heartbeat never overwrites
 * unsaved edits), staged avatar handling, and tab-scoped atomic saves.
 */
export const useProfileForm = ({
  uid,
  isOwn,
  viewedProfile,
  setViewedProfile,
  canEditAnyAccount,
  onRequestConfirm,
}) => {
  const { t, lang, setLang } = useI18n();
  const {
    profile,
    settings,
    updateProfile,
    applyOwnAvatarUrl,
    applyOwnHeroUrl,
    recordActivity,
    scheduleForumStateRefresh,
  } = useAuth();
  const { showToast } = useToast();
  const { theme: liveTheme } = useTheme() || {};

  const [savingAccount, setSavingAccount] = useState(false);
  const [accountFormData, setAccountFormData] = useState({
    nickname: '',
    status_line: '',
    avatar_url: '',
    hero_url: '',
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
    email_notif_announcements: true,
    soundEnabled: false,
    soundVolume: 40,
    push_notifications_enabled: true,
    push_notifications_unfocused: false,
  });

  const lastInitRef = useRef(null);
  const seedSnapshotRef = useRef(null);

  const buildAccountForm = useCallback((source) => ({
    nickname: source.nickname || source.displayName || '',
    status_line: source.status_line || '',
    avatar_url: source.avatar_url || '',
    hero_url: source.hero_url || '',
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
    notif_reputation: source.settings?.notifications?.reputation_change?.in_app !== false,
    notif_post_reaction: source.settings?.notifications?.post_reaction?.in_app !== false,
    notif_new_registration: source.settings?.notifications?.new_registration?.in_app !== false,
    email_notif_dms: source.settings?.email_notifications?.dms !== false,
    email_notif_topic_replies: source.settings?.email_notifications?.topic_replies !== false,
    email_notif_announcements: source.settings?.email_notifications?.announcements !== false,
    soundEnabled: source.settings?.sound?.enabled ?? false,
    soundVolume: source.settings?.sound?.volume ?? 40,
    push_notifications_enabled: source.settings?.push_notifications?.enabled !== false,
    push_notifications_unfocused: source.settings?.push_notifications?.unfocused === true,
  }), [liveTheme, settings, lang]);

  const seedAccountForm = useCallback(
    (source) => setAccountFormData(buildAccountForm(source)),
    [buildAccountForm]
  );

  // Mirror of the form for the seed effect below: it must know which fields
  // are dirty (form value differs from the seed) without re-running on every
  // keystroke.
  const accountFormDataRef = useRef(accountFormData);
  useEffect(() => {
    accountFormDataRef.current = accountFormData;
  }, [accountFormData]);

  // Sync form data with profile only when seeded values actually change.
  // A re-seed for the SAME account merges field by field: a field the user
  // has edited but not saved (form value differs from the seed) keeps the
  // typed value, every clean field adopts the fresh server value, and the
  // seed moves to the fresh snapshot either way. Without the merge, any
  // profile write-back — a quick-edit modal saving ONE field from the
  // Preview tab, an avatar upload — reseeded the whole form and silently
  // discarded unsaved edits sitting in the Account tab.
  useEffect(() => {
    const source = (profile?.uid === uid) ? profile : (canEditAnyAccount ? viewedProfile : null);
    if (!source) return;

    const next = buildAccountForm(source);
    const key = JSON.stringify(next);
    const last = lastInitRef.current;
    if (last && last.uid === source.uid && last.key === key) return;

    const seed = seedSnapshotRef.current;
    lastInitRef.current = { uid: source.uid, key };
    seedSnapshotRef.current = next;
    if (last && last.uid === source.uid && seed) {
      const current = accountFormDataRef.current;
      const merged = { ...next };
      for (const field of Object.keys(next)) {
        if (JSON.stringify(current[field]) !== JSON.stringify(seed[field])) {
          merged[field] = current[field];
        }
      }
      setAccountFormData(merged);
    } else {
      setAccountFormData(next);
    }
  }, [profile, viewedProfile, uid, canEditAnyAccount, buildAccountForm]);

  const updateField = useCallback((key, value) => {
    setAccountFormData((prev) => ({ ...prev, [key]: value }));
  }, []);

  const diffTabFields = useCallback((keys) => {
    const seed = seedSnapshotRef.current || {};
    const diff = {};
    for (const key of keys) {
      if (JSON.stringify(accountFormData[key]) !== JSON.stringify(seed[key])) {
        diff[key] = accountFormData[key];
      }
    }
    return diff;
  }, [accountFormData]);

  const isDirtyForKeys = useCallback(
    (keys) => Object.keys(diffTabFields(keys)).length > 0,
    [diffTabFields]
  );

  // ── Custom profile fields (CONCEPT_CUSTOM_PROFILE_FIELDS.md §3.3, §5) ────
  // The editable set is a SEPARATE slice from the built-in profile keys:
  // values save through their own command (PATCH /me/profile-fields or
  // PATCH /users/{id}/profile-fields), never through the profile PATCH.
  // The server decides who may edit what and ships `can_edit` +
  // `hidden_reason` per field; the form renders exactly that.
  //
  //   - OWN profile: prefills from the staff/self projection (the empty
  //     editable fields are not in the public DTO), falling back to the
  //     visible DTO set when the projection refuses.
  //   - FOREIGN profile (staff): the public DTO never carries values the
  //     reader may not see, so the set comes from the staff projection
  //     (GET /users/{id}/profile-fields?mode=edit), gated by the same
  //     permission + rank matrix as the save.
  //
  // Dirty tracking mirrors the built-in tabs: a seed snapshot taken when
  // the set is (re)seeded, diffed on save, re-seeded from the CONFIRMED
  // values the server answered — an unsaved edit is never overwritten by
  // a background profile refresh.

  const [customFieldDefs, setCustomFieldDefs] = useState([]);
  const [customFieldValues, setCustomFieldValues] = useState({});
  // Whether the projection for the CURRENT uid has settled (success or
  // failure). The Additional Fields nav item is data-gated on top of the
  // permission tree: rendered only once settled AND non-empty, so an account
  // with nothing editable never gets the item at all (no render-then-remove
  // flash while the projection is in flight) and never an empty tab.
  const [customFieldsLoaded, setCustomFieldsLoaded] = useState(false);
  const customFieldSeedRef = useRef({});
  const customFieldUidRef = useRef(null);

  const seedCustomFields = useCallback((defs) => {
    const values = {};
    for (const def of defs) {
      values[def.key] = def.value ?? '';
    }
    setCustomFieldDefs(defs);
    setCustomFieldValues(values);
    customFieldSeedRef.current = { ...values };
  }, []);

  // Own profile: seed from the projection ONLY. A successful projection is
  // the server's allowlist for this owner (fields they may not see or may
  // not edit are absent by design, §3.2/§3.3) — an empty answer means
  // "nothing editable", NOT "fall back". The public DTO must never
  // resurrect a field the projection deliberately withheld: that DTO is
  // the reader-filtered VIEW, and stamping can_edit: true on it would
  // hand the owner an editor for fields the server refused to ship. A
  // FAILED projection seeds nothing either (empty set): a form that
  // cannot prove editability shows no custom controls rather than
  // guessing. The public card still renders from the DTO regardless.
  useEffect(() => {
    if (!isOwn || !viewedProfile) return;
    if (customFieldUidRef.current === uid) return;
    customFieldUidRef.current = uid;
    setCustomFieldsLoaded(false);
    let cancelled = false;
    (async () => {
      try {
        const projected = await fetchEditableProfileFields(uid);
        if (!cancelled) {
          seedCustomFields(projected);
          setCustomFieldsLoaded(true);
        }
      } catch {
        if (!cancelled) {
          seedCustomFields([]);
          setCustomFieldsLoaded(true);
        }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwn, uid, viewedProfile?.uid]);

  // Foreign profile (staff): seed from the staff projection only.
  useEffect(() => {
    if (isOwn || !canEditAnyAccount || !uid || !viewedProfile) return;
    if (customFieldUidRef.current === uid) return;
    customFieldUidRef.current = uid;
    setCustomFieldsLoaded(false);
    let cancelled = false;
    (async () => {
      try {
        const projected = await fetchEditableProfileFields(uid);
        if (!cancelled) {
          seedCustomFields(projected);
          setCustomFieldsLoaded(true);
        }
      } catch (err) {
        console.warn('[useProfileForm] custom field projection failed:', err);
        if (!cancelled) setCustomFieldsLoaded(true);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwn, canEditAnyAccount, uid, viewedProfile?.uid]);

  const updateCustomFieldValue = useCallback((key, value) => {
    setCustomFieldValues((prev) => ({ ...prev, [key]: value }));
  }, []);

  const customFieldDiff = useCallback(() => {
    const seed = customFieldSeedRef.current || {};
    const diff = {};
    for (const def of customFieldDefs) {
      const current = customFieldValues[def.key] ?? '';
      if (current !== (seed[def.key] ?? '')) {
        diff[def.key] = current;
      }
    }
    return diff;
  }, [customFieldDefs, customFieldValues]);

  const isCustomFieldsDirty = Object.keys(customFieldDiff()).length > 0;

  // saveCustomFieldsTab persists the diff through the values command and
  // re-seeds from the confirmed values. It is the standalone save behind the
  // Additional Fields tab: it owns its toasts and returns false on refusal
  // so the card can keep the form (and its dirty state) intact for a retry.
  // The built-in account save neither calls it nor waits on it.
  const saveCustomFieldsTab = useCallback(async () => {
    const diff = customFieldDiff();
    if (Object.keys(diff).length === 0) {
      showToast(t('profile.no_changes'));
      return false;
    }
    let saved;
    try {
      saved = isOwn
        ? await saveMyProfileFieldValues(diff)
        : await saveUserProfileFieldValues(uid, diff);
    } catch (err) {
      console.error(err);
      showToast(err?.message || t('profile.custom_fields_error'), 'danger');
      return false;
    }
    const nextSeed = { ...(customFieldSeedRef.current || {}) };
    for (const [key, value] of Object.entries(saved || {})) {
      nextSeed[key] = value ?? '';
    }
    customFieldSeedRef.current = nextSeed;
    setCustomFieldValues((prev) => {
      const next = { ...prev };
      for (const [key, value] of Object.entries(saved || {})) {
        next[key] = value ?? '';
      }
      return next;
    });
    // The public preview card re-reads the PUBLIC DTO instead of rebuilding
    // custom_fields locally. A hand-rolled rebuild from the editable set
    // cannot repeat the server's visibility logic faithfully: it showed
    // show_in_profile = false fields in the card until reload, and on a
    // foreign staff save it leaked the just-edited hidden value into the
    // public card as if everyone could see it. The DTO the server builds
    // for THIS reader is the only correct mirror. The re-read replaces
    // viewedProfile wholesale — safe for the built-in tabs because their
    // seed effect is JSON-keyed (an unchanged profile does not re-seed
    // and clobber unsaved edits), and saveAccountTab already re-reads the
    // same way after a foreign save. Best-effort: a failed re-read must
    // not turn a confirmed save into an error.
    invalidateUserProfileCache(uid);
    try {
      const fresh = await fetchUserProfile(uid);
      if (fresh) setViewedProfile(fresh);
    } catch (refreshErr) {
      console.warn('[useProfileForm] profile re-read after a custom-field save failed:', refreshErr);
    }
    showToast(t('profile.custom_fields_saved'));
    return true;
  }, [customFieldDiff, isOwn, uid, setViewedProfile, showToast, t]);

  const buildSettingsPatch = useCallback((diff) => {
    const patch = {};
    if (diff.theme !== undefined) patch.theme = diff.theme;
    if (diff.language !== undefined) patch.language = diff.language;
    if (diff.signature !== undefined) patch.signature = diff.signature;
    if (diff.rep_show_history !== undefined) patch.rep_show_history = diff.rep_show_history;
    if (diff.rep_show_comments !== undefined) patch.rep_show_comments = diff.rep_show_comments;
    const notifMap = {
      notif_topic_reply: 'topic_reply',
      notif_post_quoted: 'post_quoted',
      notif_reputation: 'reputation_change',
      notif_post_reaction: 'post_reaction',
      notif_new_registration: 'new_registration',
    };
    const notifPatch = {};
    for (const [formKey, serverKey] of Object.entries(notifMap)) {
      if (diff[formKey] !== undefined) notifPatch[serverKey] = { in_app: diff[formKey] };
    }
    if (Object.keys(notifPatch).length > 0) {
      patch.notifications = { ...(profile?.settings?.notifications || {}), ...notifPatch };
    }
    const emailMap = {
      email_notif_dms: 'dms',
      email_notif_topic_replies: 'topic_replies',
      email_notif_announcements: 'announcements',
    };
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
        volume: diff.soundVolume !== undefined ? diff.soundVolume : accountFormData.soundVolume,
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
          : {}),
      };
    }
    return patch;
  }, [profile?.settings, accountFormData.soundEnabled, accountFormData.soundVolume]);

  // Staged account avatar state (Save-gated)
  const [pendingMyAvatar, setPendingMyAvatar] = useState(null);
  const [pendingAvatarUrl, setPendingAvatarUrl] = useState(null);
  const [stagedAvatarPreview, setStagedAvatarPreview] = useState('');

  useEffect(() => {
    if (stagedAvatarPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedAvatarPreview);
    }
    setStagedAvatarPreview('');
    setPendingMyAvatar(null);
    setPendingAvatarUrl(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  // Staged hero state (Save-gated), the mirror of the staged avatar above:
  // the picked file's bytes stay client-side until Save uploads them, and a
  // by-URL banner is parked as a string the profile PATCH validates. The
  // form's hero_url keeps carrying the RESOLVED saved URL for preview only —
  // it is never sent back as a new banner (the server refuses a resolved
  // /api/files path, exactly as it does for the avatar).
  const [pendingMyHero, setPendingMyHero] = useState(null);
  const [pendingHeroUrl, setPendingHeroUrl] = useState(null);
  const [stagedHeroPreview, setStagedHeroPreview] = useState('');

  useEffect(() => {
    if (stagedHeroPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedHeroPreview);
    }
    setStagedHeroPreview('');
    setPendingMyHero(null);
    setPendingHeroUrl(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  const clearStagedHero = useCallback(() => {
    if (stagedHeroPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedHeroPreview);
    }
    setStagedHeroPreview('');
    setPendingMyHero(null);
    setPendingHeroUrl(null);
  }, [stagedHeroPreview]);

  const stageMyHeroFile = useCallback((blob, filename) => {
    if (stagedHeroPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedHeroPreview);
    }
    setPendingHeroUrl(null);
    setPendingMyHero({ blob, filename });
    setStagedHeroPreview(URL.createObjectURL(blob));
  }, [stagedHeroPreview]);

  const stageHeroUrl = useCallback((rawUrl) => {
    const url = (rawUrl || '').trim();
    if (!url) return;
    if (stagedHeroPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedHeroPreview);
    }
    setPendingMyHero(null);
    setPendingHeroUrl(url);
    setStagedHeroPreview(url);
  }, [stagedHeroPreview]);

  const applyHeroUrl = useCallback((nextUrl) => {
    const next = nextUrl || '';
    // The caller's own profile state and auth-store snapshot follow the
    // confirmed value (applyOwnHeroUrl), so the form re-seed and the public
    // preview show the new banner instead of the pre-upload one.
    if (isOwn) applyOwnHeroUrl(next);
    setViewedProfile((prev) => (prev ? { ...prev, hero_url: next } : prev));
    clearStagedHero();
    setAccountFormData((prev) => ({ ...prev, hero_url: next }));
    // Only the hero key joins the seed: adopting the whole current form as
    // the seed would mark every other unsaved edit clean without saving it.
    seedSnapshotRef.current = { ...(seedSnapshotRef.current || {}), hero_url: next };
    const source = isOwn ? profile : viewedProfile;
    if (source) {
      lastInitRef.current = {
        uid: source.uid,
        key: JSON.stringify(buildAccountForm({ ...source, hero_url: next })),
      };
    }
  }, [isOwn, applyOwnHeroUrl, setViewedProfile, profile, viewedProfile, buildAccountForm, clearStagedHero]);

  const applyStagedHeroFile = async () => {
    if (!pendingMyHero) return '';
    const { blob, filename } = pendingMyHero;
    const url = isOwn
      ? await uploadMyHero(blob, filename)
      : await uploadUserHero(uid, blob, filename);
    applyHeroUrl(url);
    return url;
  };

  const handleDeleteHero = useCallback((targetUid = null) => {
    const isTargetOwn = !targetUid || targetUid === profile?.uid;
    const targetName = isTargetOwn ? '' : (viewedProfile?.nickname || '');
    const performDelete = async () => {
      try {
        const url = isTargetOwn ? await deleteMyHero() : await deleteUserHero(targetUid);
        applyHeroUrl(url);
        showToast(
          isTargetOwn
            ? t('profile.hero_deleted')
            : t('profile.hero_deleted_other', { name: targetName })
        );
      } catch (err) {
        console.error(err);
        showToast(t('profile.hero_delete_error'), 'danger');
      }
    };
    if (onRequestConfirm) {
      onRequestConfirm({
        title: t('profile.hero_delete'),
        message: isTargetOwn
          ? t('profile.hero_delete_confirm')
          : t('profile.hero_delete_other_confirm', { name: targetName }),
        onConfirm: performDelete,
      });
    } else {
      performDelete();
    }
  }, [profile?.uid, viewedProfile?.nickname, applyHeroUrl, showToast, t, onRequestConfirm]);

  const clearStagedAvatar = useCallback(() => {
    if (stagedAvatarPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedAvatarPreview);
    }
    setStagedAvatarPreview('');
    setPendingMyAvatar(null);
    setPendingAvatarUrl(null);
  }, [stagedAvatarPreview]);

  const stageMyAvatarFile = useCallback((blob, filename) => {
    if (stagedAvatarPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedAvatarPreview);
    }
    setPendingAvatarUrl(null);
    setPendingMyAvatar({ blob, filename });
    setStagedAvatarPreview(URL.createObjectURL(blob));
  }, [stagedAvatarPreview]);

  const stageAvatarUrl = useCallback((rawUrl) => {
    const url = (rawUrl || '').trim();
    if (!url) return;
    if (stagedAvatarPreview.startsWith('blob:')) {
      URL.revokeObjectURL(stagedAvatarPreview);
    }
    setPendingMyAvatar(null);
    setPendingAvatarUrl(url);
    setStagedAvatarPreview(url);
  }, [stagedAvatarPreview]);

  const applyAvatarUrl = useCallback((nextUrl) => {
    const next = nextUrl || '';
    if (isOwn) applyOwnAvatarUrl(next);
    setViewedProfile((prev) => (prev ? { ...prev, avatar_url: next } : prev));
    // An avatar-only save never reaches finishAccountSave (no profile patch),
    // so without this the forum state — homepage last-post cells and other
    // baked author DTOs — keeps the old avatar until a signal or poll.
    scheduleForumStateRefresh();
    invalidateAvatarCache(uid);
    clearStagedAvatar();
    setAccountFormData((prev) => ({ ...prev, avatar_url: next }));
    // Only the avatar key joins the seed, for the same reason as the hero
    // write-back above: the rest of the form may hold unsaved edits.
    seedSnapshotRef.current = { ...(seedSnapshotRef.current || {}), avatar_url: next };
    const source = isOwn ? profile : viewedProfile;
    if (source) {
      lastInitRef.current = {
        uid: source.uid,
        key: JSON.stringify(buildAccountForm({ ...source, avatar_url: next })),
      };
    }
  }, [isOwn, applyOwnAvatarUrl, setViewedProfile, scheduleForumStateRefresh, uid, profile, viewedProfile, buildAccountForm, clearStagedAvatar]);

  const applyStagedAvatarFile = async () => {
    if (!pendingMyAvatar) return '';
    const { blob, filename } = pendingMyAvatar;
    const url = isOwn
      ? await uploadMyAvatar(blob, filename)
      : await uploadUserAvatar(uid, blob, filename);
    applyAvatarUrl(url);
    return url;
  };

  const handleDeleteAvatar = useCallback((targetUid = null) => {
    const isTargetOwn = !targetUid || targetUid === profile?.uid;
    const targetName = isTargetOwn ? '' : (viewedProfile?.nickname || '');
    const performDelete = async () => {
      try {
        const url = isTargetOwn ? await deleteMyAvatar() : await deleteUserAvatar(targetUid);
        applyAvatarUrl(url);
        showToast(
          isTargetOwn
            ? t('profile.avatar_deleted')
            : t('profile.avatar_deleted_other', { name: targetName })
        );
      } catch (err) {
        console.error(err);
        showToast(t('profile.avatar_delete_error'), 'danger');
      }
    };
    if (onRequestConfirm) {
      onRequestConfirm({
        title: t('profile.avatar_delete'),
        message: isTargetOwn
          ? t('profile.avatar_delete_confirm')
          : t('profile.avatar_delete_other_confirm', { name: targetName }),
        onConfirm: performDelete,
      });
    } else {
      performDelete();
    }
  }, [profile?.uid, viewedProfile?.nickname, applyAvatarUrl, showToast, t, onRequestConfirm]);

  const finishAccountSave = (savedProfile, nextLang) => {
    // A foreign save hands back a CONFIRMED PATCH, not a whole profile: the
    // account form is then re-seeded from `viewedProfile` + that patch once
    // the patch has landed in viewedProfile (see saveAccountTab) — seeding
    // from the patch alone would blank every field it does not carry.
    if (savedProfile && savedProfile.uid) {
      seedAccountForm(savedProfile);
      seedSnapshotRef.current = buildAccountForm(savedProfile);
    }
    scheduleForumStateRefresh();
    if (uid === profile?.uid && nextLang && nextLang !== lang) {
      setLang(nextLang, { persist: false });
    }
    showToast(t('profile.profile_updated'));
  };

  const saveAccountTab = async () => {
    recordActivity();
    setSavingAccount(true);

    let appliedFileAvatarUrl = '';
    let appliedFileHeroUrl = '';
    let preAvatarSeed = null;
    let profilePatchDone = false;
    // Hoisted beside profilePatchDone: the foreign-save re-seed below needs it
    // after `updateProfile` resolves, outside the block that produced it.
    let confirmedPatch = {};

    try {
      const seed = seedSnapshotRef.current || {};
      const diff = diffTabFields(PROFILE_TAB_KEYS);
      const settingsDiff = diffTabFields(PROFILE_TAB_SETTINGS_KEYS);
      const trimmedNickname =
        (diff.nickname ?? seed.nickname ?? accountFormData.nickname ?? '').trim?.()
        ?? diff.nickname
        ?? accountFormData.nickname;

      if (trimmedNickname !== undefined && !String(trimmedNickname).trim()) {
        setSavingAccount(false);
        return false;
      }

      if (diff.nickname !== undefined && trimmedNickname !== viewedProfile?.nickname) {
        const isTaken = await checkNicknameExists(String(trimmedNickname).trim(), uid);
        if (isTaken) {
          showToast(t('common.error_nickname_taken') || t('auth.error_nickname_taken'), 'danger');
          setSavingAccount(false);
          return false;
        }
      }

      const updates = {};
      for (const key of PROFILE_TAB_KEYS) {
        if (diff[key] === undefined) continue;
        if (key === 'nickname') {
          updates.nickname = String(trimmedNickname).trim();
          continue;
        }
        if (key === 'avatar_url' || key === 'hero_url') continue;
        updates[key] = typeof diff[key] === 'string' ? diff[key].trim() : diff[key];
      }
      const settingsPatch = buildSettingsPatch(settingsDiff);
      if (Object.keys(settingsPatch).length > 0) updates.settings = settingsPatch;

      const hasStagedAvatar = pendingMyAvatar !== null || pendingAvatarUrl !== null;
      const hasStagedHero = pendingMyHero !== null || pendingHeroUrl !== null;
      // Custom fields live on their own tab with their own command (§4.2);
      // an account save never carries them.
      if (Object.keys(updates).length === 0 && !hasStagedAvatar && !hasStagedHero) {
        showToast(t('profile.no_changes'));
        setSavingAccount(false);
        return false;
      }

      if (pendingMyAvatar) {
        preAvatarSeed = { ...(seedSnapshotRef.current || {}) };
        try {
          appliedFileAvatarUrl = await applyStagedAvatarFile();
          showToast(t('profile.avatar_updated'));
        } catch (avatarErr) {
          console.error(avatarErr);
          showToast(t('profile.avatar_upload_error'), 'danger');
          setSavingAccount(false);
          return false;
        }
      }

      if (pendingAvatarUrl !== null) {
        updates.avatar_url = pendingAvatarUrl;
      }
      if (pendingHeroUrl !== null) {
        updates.hero_url = pendingHeroUrl;
      }

      const avatarOnlySave = pendingAvatarUrl !== null && Object.keys(updates).length === 1;

      if (pendingMyHero) {
        preAvatarSeed = { ...(seedSnapshotRef.current || {}) };
        try {
          appliedFileHeroUrl = await applyStagedHeroFile();
          showToast(t('profile.hero_updated'));
        } catch (heroErr) {
          console.error(heroErr);
          showToast(t('profile.hero_upload_error'), 'danger');
          setSavingAccount(false);
          return false;
        }
      }
      let savedProfile = null;
      if (Object.keys(updates).length > 0) {
        savedProfile = await updateProfile(updates, uid);
        profilePatchDone = true;
      }
      if (pendingAvatarUrl !== null) {
        applyAvatarUrl(pendingAvatarUrl);
        showToast(t('profile.avatar_updated'));
      }
      if (pendingHeroUrl !== null) {
        applyHeroUrl(pendingHeroUrl);
        showToast(t('profile.hero_updated'));
      }
      // The embedded public preview (and the standalone one after a mode
      // switch) renders from `viewedProfile`, and subscribeToUser is a
      // one-shot read — nothing refetches it after a save. Mirror the avatar/
      // hero write-backs above: push the CONFIRMED patch into viewedProfile
      // so the preview shows the bio (and the other saved fields) just saved
      // instead of the pre-save snapshot. `updates` is exactly what the
      // server stored (trimmed, nickname included); a settings-only save has
      // no bio to mirror and merges harmlessly.
      //
      // `displayName` travels with a nickname change because
      // normalizeUserProfile publishes both names and readers disagree about
      // which one they read — the header renders `nickname`, but `displayName`
      // is the fallback everywhere else. For a foreign save, `savedProfile` is
      // the confirmed patch updateProfile handed back (no uid), and its
      // nickname wins over the typed one whenever both exist — the server may
      // normalize the value.
      confirmedPatch = {
        ...updates,
        ...(savedProfile && savedProfile.nickname
          ? { nickname: savedProfile.nickname, displayName: savedProfile.nickname }
          : {}),
        ...(updates.nickname && !(savedProfile && savedProfile.nickname)
          ? { displayName: updates.nickname }
          : {}),
        ...(savedProfile && !savedProfile.uid ? savedProfile : {}),
      };
      if (Object.keys(confirmedPatch).length > 0) {
        setViewedProfile((prev) => (prev ? { ...prev, ...confirmedPatch } : prev));
      }
      if (Object.keys(updates).length > 0 && !avatarOnlySave) {
        finishAccountSave(savedProfile, null);
      }
      if (appliedFileAvatarUrl) {
        applyAvatarUrl(appliedFileAvatarUrl);
      }
      if (appliedFileHeroUrl) {
        applyHeroUrl(appliedFileHeroUrl);
      }
      // Editing SOMEBODY ELSE's profile: updateProfile returns only the
      // confirmed PATCH (no uid/settings), so finishAccountSave above did not
      // re-seed the form. Re-seed it from the patched profile — that clears
      // the dirty flag and stops the next effect pass (driven by the new
      // viewedProfile identity) from discarding the form state — then force
      // a server re-read so the preview shows exactly what the database
      // holds, not only what this tab believes it wrote. The re-read is
      // best-effort: the synchronous merge above already made the preview
      // correct for this tab, and a failed re-read must not turn a confirmed
      // save into an error toast.
      if (!isOwn && profilePatchDone) {
        const base = viewedProfile || {};
        const patchedProfile = {
          ...base,
          ...confirmedPatch,
          ...(savedProfile || {}),
          uid: base.uid || uid,
        };
        seedSnapshotRef.current = buildAccountForm(patchedProfile);
        setAccountFormData(buildAccountForm(patchedProfile));
        lastInitRef.current = {
          uid: patchedProfile.uid,
          key: JSON.stringify(buildAccountForm(patchedProfile)),
        };
        invalidateUserProfileCache(uid);
        try {
          const fresh = await fetchUserProfile(uid);
          if (fresh) {
            setViewedProfile(fresh);
            seedSnapshotRef.current = buildAccountForm(fresh);
            setAccountFormData(buildAccountForm(fresh));
            lastInitRef.current = {
              uid: fresh.uid,
              key: JSON.stringify(buildAccountForm(fresh)),
            };
          }
        } catch (refreshErr) {
          console.warn('[useProfileForm] profile re-read after a foreign save failed:', refreshErr);
        }
      }
      return true;
    } catch (err) {
      if ((appliedFileAvatarUrl || appliedFileHeroUrl) && !profilePatchDone && preAvatarSeed) {
        seedSnapshotRef.current = preAvatarSeed;
      }
      console.error(err);
      showToast(t('profile.profile_update_error'), 'danger');
      return false;
    } finally {
      setSavingAccount(false);
    }
  };

  // Quick edit from the Preview tab: save exactly ONE piece of the header
  // (nickname, status line, avatar or hero) and nothing else. The modal owns
  // its input/staging locally and hands the value over, so cancelling it
  // touches neither the account form nor a pick staged in the Account tab,
  // and saving it never carries the Account tab's other unsaved edits along
  // (saveAccountTab would). Own profile only — the buttons render only there.
  // Returns true when the modal may close (saved, or nothing to save).
  const saveProfilePiece = async (piece, payload) => {
    recordActivity();
    setSavingAccount(true);
    try {
      if (piece === 'nickname' || piece === 'status_line') {
        const value = String(payload ?? '').trim();
        if (piece === 'nickname' && !value) return false;
        const seed = seedSnapshotRef.current || {};
        if (value === (seed[piece] || '')) {
          // Reverting to the saved value inside the modal also reverts a
          // matching unsaved edit in the Account tab, or that tab's next
          // Save would quietly undo the revert.
          setAccountFormData((prev) => ({ ...prev, [piece]: value }));
          showToast(t('profile.no_changes'));
          return true;
        }
        if (piece === 'nickname' && value !== viewedProfile?.nickname) {
          const isTaken = await checkNicknameExists(value, uid);
          if (isTaken) {
            showToast(t('common.error_nickname_taken') || t('auth.error_nickname_taken'), 'danger');
            return false;
          }
        }
        const savedProfile = await updateProfile({ [piece]: value }, uid);
        const confirmed = savedProfile?.[piece] ?? value;
        setViewedProfile((prev) => (prev
          ? {
            ...prev,
            [piece]: confirmed,
            ...(piece === 'nickname' ? { displayName: confirmed } : {}),
          }
          : prev));
        setAccountFormData((prev) => ({ ...prev, [piece]: confirmed }));
        seedSnapshotRef.current = { ...(seedSnapshotRef.current || {}), [piece]: confirmed };
        scheduleForumStateRefresh();
        showToast(t('profile.profile_updated'));
        return true;
      }

      if (piece === 'avatar' || piece === 'hero') {
        const isAvatar = piece === 'avatar';
        const applyUrl = isAvatar ? applyAvatarUrl : applyHeroUrl;
        if (payload?.file) {
          const url = isAvatar
            ? await uploadMyAvatar(payload.file.blob, payload.file.filename)
            : await uploadMyHero(payload.file.blob, payload.file.filename);
          applyUrl(url);
        } else if (payload?.url) {
          const url = String(payload.url).trim();
          if (!url) return false;
          await updateProfile(isAvatar ? { avatar_url: url } : { hero_url: url }, uid);
          applyUrl(url);
        } else {
          return true;
        }
        showToast(t(isAvatar ? 'profile.avatar_updated' : 'profile.hero_updated'));
        return true;
      }

      return false;
    } catch (err) {
      console.error(err);
      showToast(
        t(piece === 'avatar'
          ? 'profile.avatar_upload_error'
          : piece === 'hero'
            ? 'profile.hero_upload_error'
            : 'profile.profile_update_error'),
        'danger'
      );
      return false;
    } finally {
      setSavingAccount(false);
    }
  };

  const saveScopedSettingsKeys = async (keys) => {
    recordActivity();
    setSavingAccount(true);
    try {
      const diff = diffTabFields(keys);
      const settingsPatch = buildSettingsPatch(diff);
      if (Object.keys(settingsPatch).length === 0) {
        showToast(t('profile.no_changes'));
        setSavingAccount(false);
        return false;
      }
      const savedProfile = await updateProfile({ settings: settingsPatch }, uid);
      finishAccountSave(savedProfile, settingsPatch.language);
      return true;
    } catch (err) {
      console.error(err);
      showToast(t('profile.settings_update_error'), 'danger');
      return false;
    } finally {
      setSavingAccount(false);
    }
  };

  const savePreferencesTab = () => saveScopedSettingsKeys(PREFERENCES_TAB_KEYS);
  const saveNotificationsTab = () => saveScopedSettingsKeys(NOTIFICATIONS_TAB_KEYS);
  const saveSettingsTab = () => saveScopedSettingsKeys(SETTINGS_TAB_KEYS);

  return {
    accountFormData,
    setAccountFormData,
    updateField,
    savingAccount,
    stagedAvatarPreview,
    hasStagedAvatar: pendingMyAvatar !== null || pendingAvatarUrl !== null,
    stageMyAvatarFile,
    stageAvatarUrl,
    clearStagedAvatar,
    handleDeleteAvatar,
    stagedHeroPreview,
    hasStagedHero: pendingMyHero !== null || pendingHeroUrl !== null,
    stageMyHeroFile,
    stageHeroUrl,
    clearStagedHero,
    handleDeleteHero,
    isDirtyForKeys,
    saveAccountTab,
    saveProfilePiece,
    savePreferencesTab,
    saveNotificationsTab,
    saveSettingsTab,
    // Custom profile fields (§3.3/§5): the Additional Fields tab's editable
    // set, its values, dirty flag, per-field updater and standalone save.
    // `customFieldsLoaded` settles with the projection; ProfilePage renders
    // the tab only once it is set AND the set is non-empty.
    customFieldDefs,
    customFieldValues,
    updateCustomFieldValue,
    isCustomFieldsDirty,
    customFieldsLoaded,
    saveCustomFieldsTab,
  };
};

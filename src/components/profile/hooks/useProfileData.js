import { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from '../../../contexts/AuthProvider';
import { useI18n } from '../../../contexts/I18nProvider';
import { usePageTitle } from '../../../contexts/TitleProvider';
import { subscribeToUser, invalidateUserProfileCache } from '../../../api/auth-resources';
import { subscribeToDesigns, subscribeToDefaultDesigns } from '../../../api/designs';
import { getProfileVote } from '../../../api/reputation';
import { builtinThemeLabel as cardBuiltinThemeLabel, visibleBuiltinThemeKeys } from '../../../utils/defaultDesignPicker';
import { ADMIN_ROLE_ID, CHIEF_ADMIN_ID, rankOfRole } from '../../../constants/permissions';

/**
 * useProfileData — subscribes to the viewed user profile, design summaries,
 * reputation vote status, and computes permission/authority flags.
 */
export const useProfileData = (targetUid) => {
  const { t } = useI18n();
  const {
    profile,
    meRole,
    roles,
    hasPermission,
    PERMISSIONS,
    settings,
  } = useAuth();
  const { setPageTitle } = usePageTitle();

  const [viewedProfile, setViewedProfile] = useState(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileError, setProfileError] = useState(null);
  const [profileRetryNonce, setProfileRetryNonce] = useState(0);
  const [myVote, setMyVote] = useState(null);

  const [designs, setDesigns] = useState([]);
  const [defaultDesigns, setDefaultDesigns] = useState([]);

  // Design picker lists (summaries only; applying a theme uses DesignProvider single-record GET).
  useEffect(() => {
    const unsubDesigns = subscribeToDesigns(setDesigns);
    const unsubDefaults = subscribeToDefaultDesigns(setDefaultDesigns);
    return () => {
      unsubDesigns();
      unsubDefaults();
    };
  }, []);

  const builtinThemeLabel = useCallback(
    (key) => cardBuiltinThemeLabel(defaultDesigns, t, key),
    [defaultDesigns, t]
  );

  const builtinThemeVisible = useCallback(
    (key) => visibleBuiltinThemeKeys(defaultDesigns).includes(key),
    [defaultDesigns]
  );

  useEffect(() => {
    setProfileLoaded(false);
    setViewedProfile(null);
    setProfileError(null);
  }, [targetUid]);

  useEffect(() => {
    if (!targetUid) {
      setProfileLoaded(true);
      setViewedProfile(null);
      setMyVote(null);
      return () => {};
    }

    const unsubProfile = subscribeToUser(
      targetUid,
      (data) => {
        setViewedProfile(data);
        setProfileLoaded(true);
        setProfileError(null);
        if (data) {
          setPageTitle(data.nickname || data.email || t('profile.title', 'Профиль'));
        }
      },
      (err) => {
        setProfileError(err);
        setProfileLoaded(true);
        console.error('[useProfileData] fetchUserProfile failed:', err);
      }
    );

    if (profile && profile.uid !== targetUid) {
      getProfileVote(profile.uid, targetUid).then(setMyVote).catch(console.error);
    } else {
      setMyVote(null);
    }

    return () => {
      unsubProfile();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUid, profile?.uid, setPageTitle, profileRetryNonce]);

  // Silent re-read (no loading flash) after a staff economy grant from
  // the profile header, so the balance tile catches up. The cache
  // invalidation is the point: without it the re-read replays the
  // 30-second snapshot and the tile keeps the pre-grant number —
  // the same staleness that showed the old reputation after a vote
  // landed while the profile was open (owner, 2026-12-31).
  const refreshProfile = useCallback(() => {
    invalidateUserProfileCache(targetUid);
    setProfileRetryNonce((n) => n + 1);
  }, [targetUid]);

  // Numbers on this page move under the viewer (a reputation vote, a
  // grant, a new post): coming back to the tab re-reads the profile
  // instead of trusting the mount-time snapshot forever.
  useEffect(() => {
    if (!targetUid) return undefined;
    let lastRefresh = 0;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastRefresh < 5000) return;
      lastRefresh = now;
      refreshProfile();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [targetUid, refreshProfile]);

  const retryProfile = useCallback(() => {
    setProfileError(null);
    setProfileLoaded(false);
    setProfileRetryNonce((n) => n + 1);
  }, []);

  const isDeletedProfile = viewedProfile?.deleted === true;
  const isPendingProfile = viewedProfile?.status === 'pending';
  const isLimitedProfile = viewedProfile?.status === 'banned'
    || viewedProfile?.role === 'spectator'
    || isDeletedProfile;

  const isOwn = Boolean(profile?.uid && targetUid && profile.uid === targetUid);

  const canEditNickname = isOwn
    ? hasPermission(PERMISSIONS.EDIT_SELF_NICKNAME)
    : hasPermission(PERMISSIONS.EDIT_OTHERS_NICKNAMES);
  const canEditAvatar = isOwn
    ? hasPermission(PERMISSIONS.EDIT_SELF_AVATAR)
    : hasPermission(PERMISSIONS.EDIT_OTHERS_AVATARS);
  const canEditStatus = isOwn
    ? hasPermission(PERMISSIONS.EDIT_SELF_STATUS)
    : hasPermission(PERMISSIONS.EDIT_OTHERS_STATUSES);
  const canEditSignature = isOwn
    ? hasPermission(PERMISSIONS.EDIT_SELF_SIGNATURE)
    : hasPermission(PERMISSIONS.EDIT_OTHERS_SIGNATURES);
  const canEditBioProfile = isOwn
    ? hasPermission(PERMISSIONS.EDIT_SELF_PROFILE)
    : hasPermission(PERMISSIONS.EDIT_OTHERS_PROFILE);

  const canEditAnyAccount = isOwn
    || canEditNickname
    || canEditAvatar
    || canEditStatus
    || canEditSignature
    || canEditBioProfile;

  const canDeleteUsers = !isOwn && hasPermission(PERMISSIONS.DELETE_USERS);
  const hasTabs = !isLimitedProfile || isOwn || canEditAnyAccount || (isDeletedProfile && canDeleteUsers);

  // Staff moderation authority mirrors AdminPage.jsx & backend/internal/platform/pocketbase/admin_users.go
  const myRoleId = meRole || profile?.role || 'player';
  const isRootActor = myRoleId === CHIEF_ADMIN_ID;

  const canChangeRoleOf = useCallback((targetRoleId) => {
    if (!hasPermission(PERMISSIONS.CHANGE_ROLES) || targetRoleId === CHIEF_ADMIN_ID) return false;
    if (isRootActor) return true;
    if (myRoleId !== ADMIN_ROLE_ID) return false;
    const myRank = rankOfRole(myRoleId, roles);
    const targetRank = rankOfRole(targetRoleId, roles);
    if (myRank === null || targetRank === null) return false;
    return targetRank < myRank;
  }, [hasPermission, PERMISSIONS, isRootActor, myRoleId, roles]);

  const canSanctionTarget = useCallback((targetRoleId) => {
    if (!hasPermission(PERMISSIONS.APPROVE_USERS) && !hasPermission(PERMISSIONS.BAN_USERS)) return false;
    if (isRootActor) return true;
    if (myRoleId !== ADMIN_ROLE_ID) return false;
    const myRank = rankOfRole(myRoleId, roles);
    const targetRank = rankOfRole(targetRoleId, roles);
    if (myRank === null || targetRank === null) return false;
    return targetRank < myRank;
  }, [hasPermission, PERMISSIONS, isRootActor, myRoleId, roles]);

  const canDeleteTarget = useCallback((targetRoleId) => {
    if (!hasPermission(PERMISSIONS.DELETE_USERS) || targetRoleId === CHIEF_ADMIN_ID) return false;
    if (isRootActor) return true;
    if (myRoleId !== ADMIN_ROLE_ID) return false;
    const myRank = rankOfRole(myRoleId, roles);
    const targetRank = rankOfRole(targetRoleId, roles);
    if (myRank === null || targetRank === null) return false;
    return targetRank < myRank;
  }, [hasPermission, PERMISSIONS, isRootActor, myRoleId, roles]);

  const assignableRoles = useMemo(() => (roles || []).filter((r) => {
    if (r.id === CHIEF_ADMIN_ID) return false;
    if (r.id === ADMIN_ROLE_ID && !isRootActor) return false;
    return true;
  }), [roles, isRootActor]);

  const loading = !profileLoaded && !profileError;

  return {
    viewedProfile,
    setViewedProfile,
    loading,
    profileLoaded,
    profileError,
    retryProfile,
    refreshProfile,
    isOwn,
    isDeletedProfile,
    isPendingProfile,
    isLimitedProfile,
    hasTabs,
    canEditNickname,
    canEditAvatar,
    canEditStatus,
    canEditSignature,
    canEditBioProfile,
    canEditAnyAccount,
    canDeleteUsers,
    myVote,
    setMyVote,
    designs,
    defaultDesigns,
    builtinThemeLabel,
    builtinThemeVisible,
    settings,
    roles,
    myRoleId,
    isRootActor,
    canChangeRoleOf,
    canSanctionTarget,
    canDeleteTarget,
    assignableRoles,
  };
};

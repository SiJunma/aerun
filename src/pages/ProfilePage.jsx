// @ts-check
import React, { useCallback, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { User } from 'lucide-react';
import { useAuth } from '../contexts/AuthProvider';
import { useI18n } from '../contexts/I18nProvider';
import ErrorCard from '../components/common/ErrorCard';
import ConfirmModal from '../components/common/ConfirmModal';
import ForumEmptyState from '../components/common/ForumEmptyState';
import ProfilePreviewLayout from '../components/profile/preview/ProfilePreviewLayout';
import ProfileDashboardLayout from '../components/profile/dashboard/ProfileDashboardLayout';
import CharacterEditModal from '../components/profile/modals/CharacterEditModal';
import ReputationVoteModal from '../components/profile/modals/ReputationVoteModal';
import { useProfileData } from '../components/profile/hooks/useProfileData';
import { useProfileForm } from '../components/profile/hooks/useProfileForm';
import { useProfileCharacters } from '../components/profile/hooks/useProfileCharacters';
import { useProfileReputation } from '../components/profile/hooks/useProfileReputation';
import { useProfilePosts } from '../components/profile/hooks/useProfilePosts';
import {
  OWNER_PROFILE_NAV_GROUPS,
  STAFF_PROFILE_NAV_GROUPS,
  PREVIEW_SUBTABS,
  filterProfileNav,
  collectProfileTabPaths,
  canStaffModerateProfile,
  resolveDashboardTab,
} from '../config/profileNavigation';

/**
 * @typedef {{title: string, message: string, confirmText?: string | undefined, onConfirm: () => void}} ConfirmRequest
 */
const ProfilePage = () => {
  const { uid: rawUid } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { profile, hasPermission } = useAuth();
  const { t } = useI18n();

  const targetUid = rawUid === 'me' ? profile?.uid : rawUid;
  const isGuestOnMe = rawUid === 'me' && !profile?.uid;

  /** @type {ConfirmRequest & {show: boolean}} */
  const initialConfirm = {
    show: false,
    onConfirm: () => {},
    title: '',
    message: '',
    confirmText: undefined,
  };
  const [confirmState, setConfirmState] = useState(initialConfirm);

  const requestConfirm = useCallback(/** @param {ConfirmRequest} request */ ({ title, message, confirmText, onConfirm }) => {
    setConfirmState({ show: true, title, message, confirmText, onConfirm });
  }, []);

  // The unchecked hook infers only its initial null. This page reads just the nickname.
  /** @type {import('../components/profile/preview/ProfilePreviewLayout').PreviewData} */
  const profileData = useProfileData(targetUid);
  const {
    viewedProfile,
    setViewedProfile,
    profileError,
    retryProfile,
    isOwn,
    isDeletedProfile,
    isPendingProfile,
    isLimitedProfile,
    canEditAnyAccount,
    canDeleteUsers,
    setMyVote,
    settings,
  } = profileData;

  const navCtx = useMemo(() => ({
    isDeletedProfile,
    isLimitedProfile,
    enableCharacters: settings?.enableCharacters !== false,
    enableReputation: Boolean(settings?.enableReputation),
    enableEconomy: Boolean(settings?.enableEconomy),
    enableRewards: Boolean(settings?.enableRewards),
    enableInventory: Boolean(settings?.enableInventory),
    enableAchievements: Boolean(settings?.enableAchievements),
    enableBlacklist: settings?.enableBlacklist === true,
  }), [isDeletedProfile, isLimitedProfile, settings?.enableCharacters, settings?.enableReputation, settings?.enableEconomy, settings?.enableRewards, settings?.enableInventory, settings?.enableAchievements, settings?.enableBlacklist]);

  const canEnterEditMode = useMemo(() => {
    if (isOwn) return true;
    return canStaffModerateProfile(hasPermission, navCtx);
  }, [isOwn, hasPermission, navCtx]);

  const modeParam = searchParams.get('mode');
  const isEditMode = useMemo(() => {
    if (isGuestOnMe) return false;
    if (modeParam === 'preview') return false;
    if (modeParam === 'edit') return canEnterEditMode;
    return isOwn;
  }, [isGuestOnMe, modeParam, canEnterEditMode, isOwn]);

  // The form hook runs BEFORE the nav groups are derived: the Additional
  // Fields item is data-gated on its projection (see below), so the groups
  // must be built from the settled state, not the static permission tree
  // alone.
  const formState = useProfileForm({
    uid: targetUid,
    isOwn,
    viewedProfile,
    setViewedProfile,
    canEditAnyAccount,
    onRequestConfirm: requestConfirm,
  });

  const navGroups = useMemo(() => {
    const tree = filterProfileNav(isOwn ? OWNER_PROFILE_NAV_GROUPS : STAFF_PROFILE_NAV_GROUPS, hasPermission, navCtx);
    // Additional Fields is a DATA-gated tab on top of the permission tree:
    // the item renders ONLY once the projection has settled non-empty (the
    // account has editable fields for this actor). Until then it is absent
    // from the tree entirely — not rendered-then-removed — so a forum with
    // no field definitions (the common case) never flashes the item while
    // the projection is in flight. The price is the mirror flicker: the
    // item appears shortly after open on the rare account that does have
    // editable fields. A bookmarked ?tab=additional-fields resolves via
    // resolveDashboardTab in the meantime (preview), and the card itself
    // renders nothing empty either (ProfileAdditionalFieldsCard).
    const showAdditionalFields = formState.customFieldsLoaded && formState.customFieldDefs.length > 0;
    if (showAdditionalFields) return tree;
    return tree
      .map((group) => ({
        ...group,
        children: (group.children || []).filter((item) => item.path !== 'additional-fields'),
      }))
      .filter((group) => group.children.length > 0);
  }, [isOwn, hasPermission, navCtx, formState.customFieldsLoaded, formState.customFieldDefs]);
  const visibleDashboardPaths = useMemo(() => collectProfileTabPaths(navGroups), [navGroups]);

  const requestedTab = searchParams.get('tab');
  const highlightLogId = searchParams.get('log');

  const activeDashboardTab = useMemo(
    () => resolveDashboardTab(requestedTab, visibleDashboardPaths, { isOwn, isPendingProfile }),
    [requestedTab, visibleDashboardPaths, isOwn, isPendingProfile]
  );

  // The preview sub-tab is URL-driven in both modes: the public layout and
  // the dashboard's embedded preview read it from ?tab=, and tab clicks
  // write it back via handleSelectPreviewTab. It used to live in a local
  // useState (embeddedPreviewTab) initialised once from the URL, so a plain
  // <Link to="?tab=posts"> (e.g. "All posts" in the About tab) only changed
  // the address bar on your own profile — the dashboard never re-read it.
  const effectivePreviewTab = useMemo(() => {
    if (isDeletedProfile) return 'posts';
    // Legacy values: overview was About, characters (masks) left the
    // public profile entirely (owner, 2026-12-29) — both land on the
    // dashboard, the menu's front door.
    const candidate = (requestedTab === 'overview' || requestedTab === 'characters')
      ? 'dashboard'
      : requestedTab;
    if (candidate && PREVIEW_SUBTABS.includes(candidate)) return candidate;
    // Award notifications link #profile-awards: land on the awards tab.
    if (typeof window !== 'undefined' && window.location.hash === '#profile-awards') {
      return 'awards';
    }
    if (highlightLogId && settings?.enableReputation) return 'reputation';
    if (!isLimitedProfile) return 'dashboard';
    return 'posts';
  }, [isDeletedProfile, requestedTab, highlightLogId, settings?.enableReputation, isLimitedProfile]);

  const reputationActive = Boolean(
    targetUid
    && !isLimitedProfile
    && settings?.enableReputation
    && ((isEditMode && activeDashboardTab === 'reputation')
      || ((!isEditMode || activeDashboardTab === 'preview') && effectivePreviewTab === 'reputation'))
  );

  const postsActive = Boolean(
    targetUid
    && ((!isEditMode || activeDashboardTab === 'preview')
      && (effectivePreviewTab === 'posts' || effectivePreviewTab === 'topics'))
  );

  const charactersState = useProfileCharacters({
    uid: targetUid,
    isOwn,
    onRequestConfirm: requestConfirm,
  });

  const postsState = useProfilePosts({
    uid: targetUid,
    active: postsActive,
    kind: effectivePreviewTab === 'topics' ? 'topics' : 'posts',
    isDeletedProfile,
    canEditAnyAccount,
    canDeleteUsers,
    viewedProfile,
    onRequestConfirm: requestConfirm,
  });

  const reputationState = useProfileReputation({
    uid: targetUid,
    active: reputationActive,
    highlightLogId,
    setViewedProfile,
    setMyVote,
    onPostReputationDelta: postsState.applyPostReputationDelta,
    onRequestConfirm: requestConfirm,
  });

  const handleToggleMode = useCallback(/** @param {'edit' | 'preview'} nextMode */ (nextMode) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('mode', nextMode);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const handleSelectDashboardTab = useCallback(/** @param {string} tabPath */ (tabPath) => {
    // Landing on the dashboard re-reads the profile: its stat tiles
    // (reputation, balance, counters) move under the viewer, and the
    // mount-time snapshot showed the pre-vote number (owner,
    // 2026-12-31).
    if (tabPath === 'dashboard' || tabPath === 'preview') profileData.refreshProfile();
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', tabPath);
      return next;
    }, { replace: true });
  }, [setSearchParams, profileData]);

  const handleSelectPreviewTab = useCallback(/** @param {string} tabKey */ (tabKey) => {
    if (tabKey === 'dashboard') profileData.refreshProfile();
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', tabKey);
      return next;
    }, { replace: true });
  }, [setSearchParams, profileData]);

  if (isGuestOnMe) {
    return (
      <div className="profile-state-container">
        <ForumEmptyState icon={User} title={t('profile.guest_me_notice')} />
      </div>
    );
  }

  if (profileError && !viewedProfile) {
    return (
      <div className="profile-state-container">
        <ErrorCard title={t('profile.load_error')} error={profileError} onRetry={retryProfile} />
      </div>
    );
  }

  return (
    <>
      {isEditMode ? (
        <ProfileDashboardLayout
          targetUid={targetUid}
          navGroups={navGroups}
          activeTab={activeDashboardTab}
          onSelectTab={handleSelectDashboardTab}
          profileData={profileData}
          formState={formState}
          charactersState={charactersState}
          reputationState={reputationState}
          postsState={postsState}
          previewSubTab={effectivePreviewTab}
          onSelectPreviewSubTab={handleSelectPreviewTab}
          highlightLogId={highlightLogId}
          onExitEditMode={() => handleToggleMode('preview')}
          onRequestConfirm={requestConfirm}
        />
      ) : (
        <ProfilePreviewLayout
          targetUid={targetUid}
          profileData={profileData}
          characters={charactersState.characters}
          reputationState={reputationState}
          postsState={postsState}
          requestedTab={effectivePreviewTab}
          onSelectPreviewTab={handleSelectPreviewTab}
          highlightLogId={highlightLogId}
          canEnterEditMode={canEnterEditMode}
          onEnterEditMode={() => handleToggleMode('edit')}
        />
      )}

      <CharacterEditModal
        show={charactersState.showModal}
        onHide={charactersState.handleCloseModal}
        uid={targetUid}
        editingChar={charactersState.editingChar}
        formData={charactersState.formData}
        setFormData={charactersState.setFormData}
        charAvatarPreview={charactersState.charAvatarPreview}
        avatarSlot={charactersState.avatarSlot}
        onUploadAvatar={charactersState.handleCharacterAvatarUpload}
        onAvatarChange={charactersState.handleCharacterAvatarChange}
        onSave={charactersState.handleSaveCharacter}
      />

      <ReputationVoteModal
        show={reputationState.showRepModal}
        onHide={() => reputationState.setShowRepModal(false)}
        targetNickname={viewedProfile?.nickname}
        repValue={reputationState.repValue}
        repComment={reputationState.repComment}
        setRepComment={reputationState.setRepComment}
        submittingRep={reputationState.submittingRep}
        onSubmit={reputationState.handleRepVote}
      />

      <ConfirmModal
        show={confirmState.show}
        onHide={() => setConfirmState((prev) => ({ ...prev, show: false }))}
        onConfirm={confirmState.onConfirm}
        title={confirmState.title}
        message={confirmState.message}
        confirmText={confirmState.confirmText}
      />
    </>
  );
};

export default ProfilePage;

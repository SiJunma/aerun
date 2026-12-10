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

const ProfilePage = () => {
  const { uid: rawUid } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { profile, hasPermission } = useAuth();
  const { t } = useI18n();

  const targetUid = rawUid === 'me' ? profile?.uid : rawUid;
  const isGuestOnMe = rawUid === 'me' && !profile?.uid;

  const [confirmState, setConfirmState] = useState({
    show: false,
    onConfirm: () => {},
    title: '',
    message: '',
    confirmText: undefined,
  });

  const requestConfirm = useCallback(({ title, message, confirmText, onConfirm }) => {
    setConfirmState({ show: true, title, message, confirmText, onConfirm });
  }, []);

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
  }), [isDeletedProfile, isLimitedProfile, settings?.enableCharacters, settings?.enableReputation]);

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

  const navGroups = useMemo(
    () => filterProfileNav(isOwn ? OWNER_PROFILE_NAV_GROUPS : STAFF_PROFILE_NAV_GROUPS, hasPermission, navCtx),
    [isOwn, hasPermission, navCtx]
  );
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
    const candidate = requestedTab === 'overview' ? 'about' : requestedTab;
    if (candidate && PREVIEW_SUBTABS.includes(candidate)) return candidate;
    if (highlightLogId && settings?.enableReputation) return 'reputation';
    // Default landing tab: About. (It used to be Characters whenever masks
    // were enabled, which labelled character-led accounts but buried the
    // bio — About is the profile's own front door now.)
    if (!isLimitedProfile) return 'about';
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
    && ((!isEditMode || activeDashboardTab === 'preview') && effectivePreviewTab === 'posts')
  );

  const formState = useProfileForm({
    uid: targetUid,
    isOwn,
    viewedProfile,
    setViewedProfile,
    canEditAnyAccount,
    onRequestConfirm: requestConfirm,
  });

  const charactersState = useProfileCharacters({
    uid: targetUid,
    isOwn,
    onRequestConfirm: requestConfirm,
  });

  const postsState = useProfilePosts({
    uid: targetUid,
    active: postsActive,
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

  const handleToggleMode = useCallback((nextMode) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('mode', nextMode);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const handleSelectDashboardTab = useCallback((tabPath) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', tabPath);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const handleSelectPreviewTab = useCallback((tabKey) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', tabKey);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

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

import React, { useMemo, useState } from 'react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import ForumBreadcrumbs from '../../common/ForumBreadcrumbs';
import ProfileSkeleton from '../ProfileSkeleton';
import ProfileUserCard from './ProfileUserCard';
import ProfileAboutTab from './tabs/ProfileAboutTab';
import ProfileCharactersTab from './tabs/ProfileCharactersTab';
import ProfileReputationTab from './tabs/ProfileReputationTab';
import ProfilePostsTab from './tabs/ProfilePostsTab';

const PREVIEW_TAB_KEYS = ['about', 'characters', 'reputation', 'posts'];

/**
 * ProfilePreviewLayout — read-only public showcase of a user profile.
 * Can run standalone or embedded inside the Edit Dashboard's Preview tab.
 */
const ProfilePreviewLayout = ({
  targetUid,
  profileData,
  characters,
  reputationState,
  postsState,
  requestedTab,
  onSelectPreviewTab,
  highlightLogId,
  canEnterEditMode,
  onEnterEditMode,
  embedded = false,
}) => {
  const { t } = useI18n();
  const { profile, settings } = useAuth();

  const {
    viewedProfile,
    loading,
    isOwn,
    isDeletedProfile,
    isLimitedProfile,
    canDeleteUsers,
    canEditAnyAccount,
    myVote,
  } = profileData;

  const hasAbout = Boolean(
    !isLimitedProfile
    && profile
    && (viewedProfile?.bio
      || viewedProfile?.contacts
      || viewedProfile?.location
      || viewedProfile?.birthday
      || viewedProfile?.occupation
      || viewedProfile?.interests)
  );
  const hasCharacters = !isLimitedProfile && settings?.enableCharacters !== false;
  const hasReputation = !isLimitedProfile && Boolean(settings?.enableReputation);
  const hasPreviewTabs = !isLimitedProfile || (isDeletedProfile && (canDeleteUsers || canEditAnyAccount));

  const visibleTabs = useMemo(() => {
    if (!hasPreviewTabs) return [];
    if (isDeletedProfile) return ['posts'];
    const list = [];
    if (hasAbout) list.push('about');
    if (hasCharacters) list.push('characters');
    if (hasReputation) list.push('reputation');
    list.push('posts');
    return list;
  }, [hasPreviewTabs, isDeletedProfile, hasAbout, hasCharacters, hasReputation]);

  const [localTab, setLocalTab] = useState(highlightLogId ? 'reputation' : null);

  const activePreviewTab = useMemo(() => {
    if (visibleTabs.length === 0) return '';
    if (isDeletedProfile) return 'posts';
    if (embedded && !onSelectPreviewTab) {
      if (localTab && visibleTabs.includes(localTab)) return localTab;
      if (requestedTab && PREVIEW_TAB_KEYS.includes(requestedTab) && visibleTabs.includes(requestedTab)) {
        return requestedTab;
      }
    } else if (requestedTab && visibleTabs.includes(requestedTab)) {
      return requestedTab;
    }
    if (highlightLogId && visibleTabs.includes('reputation')) return 'reputation';
    if (visibleTabs.includes('characters')) return 'characters';
    return visibleTabs[0];
  }, [visibleTabs, isDeletedProfile, embedded, localTab, requestedTab, highlightLogId, onSelectPreviewTab]);

  const handleSelectTab = (key) => {
    if (embedded && !onSelectPreviewTab) setLocalTab(key);
    if (onSelectPreviewTab) onSelectPreviewTab(key);
  };

  const tabTitles = {
    about: t('profile.tab_about'),
    characters: t('profile.tab_characters'),
    reputation: t('profile.tab_reputation'),
    posts: t('profile.tab_posts'),
  };

  return (
    <div className={`profile-preview-page ${embedded ? 'profile-preview-page--embedded' : ''}`}>
      {!embedded && (
        <>
          <ForumBreadcrumbs
            items={[
              { label: t('nav.members'), to: '/members' },
              { label: viewedProfile?.nickname || t('nav.profile'), active: true },
            ]}
          />
          <h1 className="profile-page-heading">{t('nav.profile')}</h1>
        </>
      )}

      <div className={`profile-preview-grid ${!hasPreviewTabs ? 'profile-preview-grid--centered' : ''}`}>
        <div className="profile-preview-grid__sidebar">
          <ProfileUserCard
            uid={targetUid}
            viewedProfile={viewedProfile}
            loading={loading}
            isOwn={isOwn}
            isDeletedProfile={isDeletedProfile}
            isLimitedProfile={isLimitedProfile}
            myVote={myVote}
            canEnterEditMode={canEnterEditMode}
            embedded={embedded}
            onEnterEditMode={onEnterEditMode}
            onOpenVoteModal={reputationState.openVoteModal}
          />
        </div>

        {hasPreviewTabs && (
          <div className="profile-preview-grid__main">
            {loading || !viewedProfile ? (
              <ProfileSkeleton section="about" />
            ) : (
              <>
                <div className="profile-tabs" role="tablist" aria-label={t('nav.profile')}>
                  {visibleTabs.map((key) => {
                    const isActive = activePreviewTab === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        className={`profile-tabs__tab ${isActive ? 'is-active' : ''}`}
                        onClick={() => handleSelectTab(key)}
                      >
                        {tabTitles[key]}
                      </button>
                    );
                  })}
                </div>

                {activePreviewTab === 'about' && hasAbout && (
                  <ProfileAboutTab viewedProfile={viewedProfile} />
                )}
                {activePreviewTab === 'characters' && hasCharacters && (
                  <ProfileCharactersTab characters={characters} isOwn={isOwn} />
                )}
                {activePreviewTab === 'reputation' && hasReputation && (
                  <ProfileReputationTab
                    uid={targetUid}
                    viewedProfile={viewedProfile}
                    repLogs={reputationState.repLogs}
                    totalRepLogs={reputationState.totalRepLogs}
                    currentPageRep={reputationState.currentPageRep}
                    setCurrentPageRep={reputationState.setCurrentPageRep}
                    loadingRepLogs={reputationState.loadingRepLogs}
                    repPerPage={reputationState.REP_PER_PAGE}
                    highlightLogId={highlightLogId}
                    editingLogId={reputationState.editingLogId}
                    setEditingLogId={reputationState.setEditingLogId}
                    editLogComment={reputationState.editLogComment}
                    setEditLogComment={reputationState.setEditLogComment}
                    savingLogComment={reputationState.savingLogComment}
                    onUpdateLogComment={reputationState.handleUpdateLogComment}
                    onDeleteLogComment={reputationState.handleDeleteLogComment}
                    onDeleteRepLog={reputationState.handleDeleteRepLog}
                  />
                )}
                {activePreviewTab === 'posts' && (
                  <ProfilePostsTab
                    characters={characters}
                    userPosts={postsState.userPosts}
                    totalUserPosts={postsState.totalUserPosts}
                    currentPagePosts={postsState.currentPagePosts}
                    setCurrentPagePosts={postsState.setCurrentPagePosts}
                    loadingUserPosts={postsState.loadingUserPosts}
                    postFilter={postsState.postFilter}
                    setPostFilter={postsState.setPostFilter}
                    postsPerPage={postsState.POSTS_PER_PAGE}
                    isDeletedProfile={isDeletedProfile}
                    canDeleteUsers={canDeleteUsers}
                    onDeleteAllPosts={postsState.handleDeleteAllPosts}
                  />
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ProfilePreviewLayout;

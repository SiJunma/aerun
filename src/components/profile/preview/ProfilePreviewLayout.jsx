import React, { useMemo, useState } from 'react';
import { User, Users, Star, MessageSquare } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import ForumBreadcrumbs from '../../common/ForumBreadcrumbs';
import ProfileSkeleton from '../ProfileSkeleton';
import ProfileUserCard from './ProfileUserCard';
import ProfileStatsCard from './ProfileStatsCard';
import ProfileCustomFieldsCard from './ProfileCustomFieldsCard';
import ProfileEquippedCard from './ProfileEquippedCard';
import ProfileAwardsCard from './ProfileAwardsCard';
import ProfileAchievementBadgesCard from './ProfileAchievementBadgesCard';
import ProfileAboutTab from './tabs/ProfileAboutTab';
import ProfileCharactersTab from './tabs/ProfileCharactersTab';
import ProfileReputationTab from './tabs/ProfileReputationTab';
import ProfilePostsTab from './tabs/ProfilePostsTab';

const PREVIEW_TAB_KEYS = ['about', 'characters', 'reputation', 'posts'];

/**
 * ProfilePreviewLayout — read-only public showcase of a user profile.
 * Can run standalone or embedded inside the Edit Dashboard's Preview tab.
 *
 * Layout (2026-12-10 redesign): a hero header card (banner + avatar +
 * identity + actions), a stats card, a full-width segmented tab bar, then
 * the active tab. The old left sidebar (user card with counters) is gone —
 * the header carries identity, ProfileStatsCard carries the counters.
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
  quickEditPermissions,
  onQuickEdit,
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
  const [economyRefresh, setEconomyRefresh] = useState(0);
  const handleEconomyGranted = () => {
    profileData.refreshProfile?.();
    setEconomyRefresh((n) => n + 1);
  };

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
    if (visibleTabs.includes('about')) return 'about';
    if (visibleTabs.includes('characters')) return 'characters';
    return visibleTabs[0];
  }, [visibleTabs, isDeletedProfile, embedded, localTab, requestedTab, highlightLogId, onSelectPreviewTab]);

  const handleSelectTab = (key) => {
    if (embedded && !onSelectPreviewTab) setLocalTab(key);
    if (onSelectPreviewTab) onSelectPreviewTab(key);
  };

  const tabMeta = {
    about: { title: t('profile.tab_about'), icon: User },
    characters: { title: t('profile.tab_characters'), icon: Users },
    reputation: { title: t('profile.tab_reputation'), icon: Star },
    posts: { title: t('profile.tab_posts'), icon: MessageSquare },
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

      <div className="ui-stack ui-stack--cards profile-preview-stack">
        <ProfileUserCard
          uid={targetUid}
          viewedProfile={viewedProfile}
          loading={loading}
          isOwn={isOwn}
          isDeletedProfile={isDeletedProfile}
          canEnterEditMode={canEnterEditMode}
          embedded={embedded}
          onEnterEditMode={onEnterEditMode}
          quickEditPermissions={quickEditPermissions}
          onQuickEdit={onQuickEdit}
          onEconomyGranted={handleEconomyGranted}
        />

        {hasPreviewTabs && (
          <>
            <ProfileStatsCard
              viewedProfile={viewedProfile}
              loading={loading}
              isLimitedProfile={isLimitedProfile}
              isOwn={isOwn}
              isDeletedProfile={isDeletedProfile}
              myVote={myVote}
              onOpenVoteModal={reputationState.openVoteModal}
            />

            {/* Custom fields sit under the stats on every tab: a visible
                value must stay visible without hunting through tabs
                (brief amendment to CONCEPT §5). The card renders nothing
                when the server sent no visible filled fields. */}
            <ProfileCustomFieldsCard viewedProfile={viewedProfile} />

            {/* Equipped inventory (§7): the profile always shows the
                equipped set; the show-in-posts opt-in gates post cards
                only. Renders nothing when nothing is worn. */}
            <ProfileEquippedCard viewedProfile={viewedProfile} />

            {/* Awards badge grid (§9): secret awards are filtered
                server-side; renders nothing until awards exist. */}
            <ProfileAwardsCard viewedProfile={viewedProfile} refreshKey={economyRefresh} />

            {/* Achievement badges: earned only, no progress; secret
                ones appear only once earned. Renders nothing while
                achievements are off or none are earned. */}
            <ProfileAchievementBadgesCard viewedProfile={viewedProfile} refreshKey={economyRefresh} />

            {loading || !viewedProfile ? (
              <ProfileSkeleton section="about" />
            ) : (
              <>
                <nav className="profile-segments" role="tablist" aria-label={t('nav.profile')}>
                  {visibleTabs.map((key) => {
                    const meta = tabMeta[key];
                    const Icon = meta.icon;
                    const isActive = activePreviewTab === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        className={`profile-segments__tab ${isActive ? 'is-active' : ''}`}
                        onClick={() => handleSelectTab(key)}
                      >
                        <Icon size={16} aria-hidden="true" />
                        <span>{meta.title}</span>
                      </button>
                    );
                  })}
                </nav>

                {activePreviewTab === 'about' && hasAbout && (
                  <ProfileAboutTab uid={targetUid} viewedProfile={viewedProfile} />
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
                    authorName={viewedProfile?.nickname || ''}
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
          </>
        )}
      </div>
    </div>
  );
};

export default ProfilePreviewLayout;

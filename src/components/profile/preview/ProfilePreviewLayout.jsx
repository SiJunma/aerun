import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard, User, Award, Package, Medal, Star, MessageSquare, MessagesSquare,
  Menu, X,
} from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import ForumBreadcrumbs from '../../common/ForumBreadcrumbs';
import ProfileSkeleton from '../ProfileSkeleton';
import ProfileUserCard from './ProfileUserCard';
import ProfileStatsCard from './ProfileStatsCard';
import ProfileCustomFieldsCard from './ProfileCustomFieldsCard';
import ProfileRecentActivityCard from './ProfileRecentActivityCard';
import ProfileAwardsCard from './ProfileAwardsCard';
import ProfileAchievementBadgesCard from './ProfileAchievementBadgesCard';
import ProfileAboutTab from './tabs/ProfileAboutTab';
import ProfileInventoryTab from './tabs/ProfileInventoryTab';
import ProfileReputationTab from './tabs/ProfileReputationTab';
import ProfilePostsTab from './tabs/ProfilePostsTab';

/**
 * ProfilePreviewLayout — read-only public showcase of a user profile.
 * Can run standalone or embedded inside the Edit Dashboard's Preview tab.
 *
 * Layout (owner, 2026-12-29): hero header card full container width,
 * then a two-column body — a sticky vertical menu card (~1/3 width,
 * stretches with scroll) and the active tab's content on the right.
 * On narrow widths the menu folds into its own off-canvas sidebar
 * behind a hamburger toggle bar, like the edit dashboard nav
 * (owner, 2026-12-29) — never wrapped horizontal rows.
 * Menu: Дашборд (stats + recent activity), О себе, gamification tabs
 * (Награды / Инвентарь / Достижения, each gated by its own system
 * toggle), Репутация, Сообщения, Темы. Masks are private now — they
 * live only in the edit dashboard, never here. The menu is a plain
 * list so future sections (wall etc.) slot in as one more entry.
 *
 * @typedef {'nickname' | 'status_line' | 'avatar' | 'hero'} QuickEditPiece
 * @typedef {ReturnType<typeof import('../hooks/useProfileData').useProfileData>} ProfileState
 * @typedef {Omit<ProfileState, 'viewedProfile'> & {viewedProfile: {nickname?: string} | null}} PreviewData
 * @param {{
 *   targetUid: string, profileData: PreviewData, characters: readonly {id: string, name: string}[],
 *   reputationState: ReturnType<typeof import('../hooks/useProfileReputation').useProfileReputation>,
 *   postsState: ReturnType<typeof import('../hooks/useProfilePosts').useProfilePosts>,
 *   requestedTab: string,
 *   onSelectPreviewTab: (tab: string) => void, highlightLogId: string | null,
 *   canEnterEditMode: boolean, onEnterEditMode?: () => void, embedded?: boolean,
 *   quickEditPermissions?: Record<QuickEditPiece, boolean> | null,
 *   onQuickEdit?: ((piece: QuickEditPiece) => void) | undefined
 * }} props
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
  const hasReputation = !isLimitedProfile && Boolean(settings?.enableReputation);
  const hasPreviewTabs = !isLimitedProfile || (isDeletedProfile && (canDeleteUsers || canEditAnyAccount));

  const visibleTabs = useMemo(() => {
    if (!hasPreviewTabs) return [];
    if (isDeletedProfile) return ['posts'];
    const list = ['dashboard'];
    if (hasAbout) list.push('about');
    if (settings?.enableRewards) list.push('awards');
    if (settings?.enableInventory) list.push('inventory');
    if (settings?.enableAchievements) list.push('achievements');
    if (hasReputation) list.push('reputation');
    list.push('posts', 'topics');
    return list;
  }, [hasPreviewTabs, isDeletedProfile, hasAbout, hasReputation,
    settings?.enableRewards, settings?.enableInventory, settings?.enableAchievements]);

  // Embedded (edit dashboard Preview tab) inventory/achievements
  // switch locally: writing ?tab=inventory would jump the dashboard
  // to its own Inventory tab. Every other tab writes the URL as
  // before (posts/topics fetching is URL-driven in ProfilePage). An
  // external URL change (e.g. an "all posts" link) still wins.
  // Local pick carries the requestedTab it was made under: when the
  // URL tab changes externally, the pick no longer matches and the
  // URL wins — no effect needed to clear it.
  const [localPick, setLocalPick] = useState(null);
  const localTab = localPick && localPick.under === requestedTab ? localPick.key : null;
  const [economyRefresh, setEconomyRefresh] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  const handleEconomyGranted = () => {
    profileData.refreshProfile?.();
    setEconomyRefresh((n) => n + 1);
  };

  const activePreviewTab = useMemo(() => {
    if (visibleTabs.length === 0) return '';
    if (isDeletedProfile) return 'posts';
    if (localTab && visibleTabs.includes(localTab)) return localTab;
    if (requestedTab && visibleTabs.includes(requestedTab)) return requestedTab;
    if (highlightLogId && visibleTabs.includes('reputation')) return 'reputation';
    return visibleTabs[0];
  }, [visibleTabs, isDeletedProfile, localTab, requestedTab, highlightLogId]);

  const handleSelectTab = (key) => {
    setMenuOpen(false);
    setLocalPick({ key, under: requestedTab });
    const dashboardTwin = key === 'inventory' || key === 'achievements';
    if (onSelectPreviewTab && (!embedded || !dashboardTwin)) onSelectPreviewTab(key);
  };

  const tabMeta = {
    dashboard: { title: t('profile.tab_dashboard'), icon: LayoutDashboard },
    about: { title: t('profile.tab_about'), icon: User },
    awards: { title: t('economy.awards_title'), icon: Award },
    inventory: { title: t('economy.inventory_title'), icon: Package },
    achievements: { title: t('achievements.title'), icon: Medal },
    reputation: { title: t('profile.tab_reputation'), icon: Star },
    posts: { title: t('profile.tab_posts'), icon: MessageSquare },
    topics: { title: t('profile.tab_topics'), icon: MessagesSquare },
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
          loading || !viewedProfile ? (
            <ProfileSkeleton section="about" />
          ) : (
            <div className="profile-menu-layout">
              {/* Narrow widths: hamburger toggle bar + off-canvas menu
                  sidebar, the edit dashboard nav pattern. Both are
                  display:none while the menu column fits. */}
              <div className="profile-menu-toggle-bar">
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm profile-menu-toggle-btn"
                  onClick={() => setMenuOpen(true)}
                  aria-label={t('profile.nav.menuLabel')}
                  aria-expanded={menuOpen}
                >
                  <Menu size={18} className="ui-mobile-toggle-icon" aria-hidden="true" />
                  <span>{t('profile.nav.navigation')}: {tabMeta[activePreviewTab]?.title || t('nav.profile')}</span>
                </button>
              </div>
              {menuOpen && (
                <div
                  className="profile-menu-backdrop"
                  onClick={() => setMenuOpen(false)}
                  aria-hidden="true"
                />
              )}
              <nav
                className={`ui-card profile-card profile-menu ${menuOpen ? 'is-open' : ''}`}
                role="tablist"
                aria-orientation="vertical"
                aria-label={t('nav.profile')}
              >
                <div className="profile-menu__head">
                  <span className="profile-menu__head-title">{t('nav.profile')}</span>
                  <button
                    type="button"
                    className="ui-btn ui-btn--ghost ui-btn--icon"
                    onClick={() => setMenuOpen(false)}
                    aria-label={t('common.close')}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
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
                      className={`profile-menu__item ${isActive ? 'is-active' : ''}`}
                      onClick={() => handleSelectTab(key)}
                    >
                      <Icon size={18} aria-hidden="true" />
                      <span>{meta.title}</span>
                    </button>
                  );
                })}
              </nav>

              <div className="ui-stack ui-stack--cards profile-menu-content">
                {activePreviewTab === 'dashboard' && (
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
                    {/* Custom fields on the dashboard: a visible value
                        must stay visible without hunting through tabs.
                        Renders nothing with no visible filled fields. */}
                    <ProfileCustomFieldsCard viewedProfile={viewedProfile} />
                    <ProfileRecentActivityCard uid={targetUid} />
                  </>
                )}
                {activePreviewTab === 'about' && hasAbout && (
                  <ProfileAboutTab viewedProfile={viewedProfile} />
                )}
                {activePreviewTab === 'awards' && (
                  <ProfileAwardsCard viewedProfile={viewedProfile} refreshKey={economyRefresh} showEmpty />
                )}
                {activePreviewTab === 'inventory' && (
                  <ProfileInventoryTab viewedProfile={viewedProfile} refreshKey={economyRefresh} />
                )}
                {activePreviewTab === 'achievements' && (
                  <ProfileAchievementBadgesCard viewedProfile={viewedProfile} refreshKey={economyRefresh} showEmpty />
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
                {(activePreviewTab === 'posts' || activePreviewTab === 'topics') && (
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
                    kind={activePreviewTab}
                  />
                )}
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
};

export default ProfilePreviewLayout;

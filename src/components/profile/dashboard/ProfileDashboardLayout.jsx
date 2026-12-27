import React, { useMemo, useState } from 'react';
import { Menu } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import ProfileEditSidebar from './ProfileEditSidebar';
import ProfileDashboardHeader from './ProfileDashboardHeader';
import ProfilePreviewTabContent from './tabs/ProfilePreviewTabContent';
import ProfileAccountCard from './tabs/ProfileAccountCard';
import ProfileAdditionalFieldsCard from './tabs/ProfileAdditionalFieldsCard';
import ProfileCharactersManager from './tabs/ProfileCharactersManager';
import ProfilePreferencesCard from './tabs/ProfilePreferencesCard';
import ProfileDisplayFiltersCard from './tabs/ProfileDisplayFiltersCard';
import ProfileNotificationsCard from './tabs/ProfileNotificationsCard';
import ProfileSecurityCard from './tabs/ProfileSecurityCard';
import ProfileModerationCard from './tabs/ProfileModerationCard';
import ProfileReputationTab from '../preview/tabs/ProfileReputationTab';
import ProfileEconomyCard from './tabs/ProfileEconomyCard';
import ProfileInventoryCard from './tabs/ProfileInventoryCard';
import ProfileAchievementsCard from './tabs/ProfileAchievementsCard';

/**
 * ProfileDashboardLayout — full-width two-column edit/moderation dashboard
 * built on shared `.ui-dashboard-layout` / `.ui-sidebar` primitives.
 */
const ProfileDashboardLayout = ({
  targetUid,
  navGroups,
  activeTab,
  onSelectTab,
  profileData,
  formState,
  charactersState,
  reputationState,
  postsState,
  previewSubTab,
  onSelectPreviewSubTab,
  highlightLogId,
  onExitEditMode,
  onRequestConfirm,
}) => {
  const { t } = useI18n();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const {
    viewedProfile,
    isOwn,
    isLimitedProfile,
  } = profileData;

  const activeItem = useMemo(() => {
    for (const group of navGroups || []) {
      const found = (group.children || []).find((c) => c.path === activeTab);
      if (found) return found;
    }
    return null;
  }, [navGroups, activeTab]);

  return (
    <div id="profile-dashboard" className="ui-dashboard-layout profile-dashboard">
      <ProfileEditSidebar
        groups={navGroups}
        activeTab={activeTab}
        onSelectTab={onSelectTab}
        isOwn={isOwn}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      <div className="ui-dashboard-content profile-dashboard__content">
        <div className="ui-mobile-toggle-bar">
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() => setMobileSidebarOpen(true)}
            aria-label={t('profile.nav.menuLabel')}
          >
            <Menu size={18} className="ui-mobile-toggle-icon" />
            <span>{isOwn ? t('profile.nav.dashboardTitle') : t('profile.nav.moderationTitle')}</span>
          </button>
          <span className="ui-mobile-toggle-current">
            {activeItem ? t(activeItem.title) : ''}
          </span>
        </div>

        <div className="ui-dashboard-body">
          <ProfileDashboardHeader
            viewedProfile={viewedProfile}
            isOwn={isOwn}
            activeSectionTitleKey={activeItem?.title}
            onExitEditMode={onExitEditMode}
          />

          <div className="ui-stack ui-stack--lg profile-tab" data-tab={activeTab}>
            {activeTab === 'preview' && (
              <ProfilePreviewTabContent
                targetUid={targetUid}
                profileData={profileData}
                characters={charactersState.characters}
                reputationState={reputationState}
                postsState={postsState}
                previewSubTab={previewSubTab}
                onSelectPreviewSubTab={onSelectPreviewSubTab}
                highlightLogId={highlightLogId}
              />
            )}

            {activeTab === 'account' && (
              <ProfileAccountCard
                uid={targetUid}
                isOwn={isOwn}
                profileData={profileData}
                formState={formState}
              />
            )}

            {activeTab === 'additional-fields' && (
              <ProfileAdditionalFieldsCard
                isOwn={isOwn}
                formState={formState}
              />
            )}

            {activeTab === 'characters' && (
              <ProfileCharactersManager
                isOwn={isOwn}
                viewedProfile={viewedProfile}
                charactersState={charactersState}
              />
            )}

            {activeTab === 'preferences' && isOwn && (
              <ProfilePreferencesCard
                profileData={profileData}
                formState={formState}
              />
            )}

            {activeTab === 'filter-settings' && isOwn && (
              <ProfileDisplayFiltersCard section="settings" />
            )}

            {activeTab === 'blacklist' && isOwn && (
              <ProfileDisplayFiltersCard section="users" />
            )}

            {activeTab === 'hidden-topics' && isOwn && (
              <ProfileDisplayFiltersCard section="topics" />
            )}

            {activeTab === 'hidden-categories' && isOwn && (
              <ProfileDisplayFiltersCard section="categories" />
            )}

            {activeTab === 'notifications' && isOwn && (
              <ProfileNotificationsCard formState={formState} />
            )}

            {activeTab === 'security' && isOwn && !isLimitedProfile && (
              <ProfileSecurityCard />
            )}

            {activeTab === 'reputation' && !isOwn && (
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
                moderationMode
              />
            )}

            {activeTab === 'balance' && isOwn && (
              <ProfileEconomyCard />
            )}

            {activeTab === 'inventory' && isOwn && (
              <ProfileInventoryCard />
            )}

            {activeTab === 'achievements' && isOwn && (
              <ProfileAchievementsCard />
            )}

            {activeTab === 'moderation' && !isOwn && (
              <ProfileModerationCard
                uid={targetUid}
                profileData={profileData}
                onRequestConfirm={onRequestConfirm}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ProfileDashboardLayout;

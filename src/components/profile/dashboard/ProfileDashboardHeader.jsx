import React from 'react';
import { Eye, ArrowLeft } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import ForumBreadcrumbs from '../../common/ForumBreadcrumbs';

/**
 * ProfileDashboardHeader — breadcrumbs, dashboard title, and button to switch
 * back to the standard Container Public Preview.
 */
const ProfileDashboardHeader = ({
  viewedProfile,
  isOwn,
  activeSectionTitleKey,
  onExitEditMode,
}) => {
  const { t } = useI18n();
  const displayName = viewedProfile?.nickname || t('nav.profile');

  return (
    <header className="profile-dashboard-header">
      <ForumBreadcrumbs
        items={[
          { label: t('nav.members'), to: '/members' },
          { label: displayName, to: viewedProfile?.uid ? `/profile/${viewedProfile.uid}?mode=preview` : '/members' },
          { label: t(activeSectionTitleKey || 'profile.nav.preview'), active: true },
        ]}
      />
      <div className="profile-dashboard-header__row">
        <div className="profile-dashboard-header__titles">
          <h1 className="ui-title">{displayName}</h1>
          <span className="ui-muted">
            {isOwn ? t('profile.nav.dashboardTitle') : t('profile.nav.moderationTitle')}
          </span>
        </div>
        <button
          type="button"
          className="ui-btn ui-btn--secondary ui-btn--sm"
          onClick={onExitEditMode}
        >
          {isOwn ? <Eye size={16} /> : <ArrowLeft size={16} />}
          <span>{isOwn ? t('profile.mode.exitToPreview') : t('profile.mode.backToPreview')}</span>
        </button>
      </div>
    </header>
  );
};

export default ProfileDashboardHeader;

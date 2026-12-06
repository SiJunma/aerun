import React from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle, Settings, ShieldAlert } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';

/**
 * ProfileHeaderActions — action buttons for the profile preview card
 * (Direct Message link, Enter Edit/Moderate Dashboard button).
 */
const ProfileHeaderActions = ({
  uid,
  viewedProfile,
  isOwn,
  isDeletedProfile,
  canEnterEditMode,
  embedded = false,
  onEnterEditMode,
}) => {
  const { t } = useI18n();
  const { profile, hasPermission, PERMISSIONS } = useAuth();

  const canSendDm = hasPermission(PERMISSIONS.USE_DIRECT_MESSAGES)
    && profile?.status !== 'pending'
    && !isDeletedProfile
    && viewedProfile?.status !== 'banned'
    && !isOwn;

  const showEditBtn = !embedded && canEnterEditMode && typeof onEnterEditMode === 'function';

  if (!canSendDm && !showEditBtn) return null;

  return (
    <div className="profile-header-actions">
      {canSendDm && (
        <Link
          to={`/messages/${uid}`}
          className="ui-btn ui-btn--primary ui-btn--sm profile-header-actions__dm"
        >
          <MessageCircle size={14} aria-hidden="true" />
          <span>{t('profile.message_btn')}</span>
        </Link>
      )}
      {showEditBtn && (
        <button
          type="button"
          className="ui-btn ui-btn--secondary ui-btn--sm"
          onClick={onEnterEditMode}
        >
          {isOwn ? <Settings size={14} aria-hidden="true" /> : <ShieldAlert size={14} aria-hidden="true" />}
          <span>{isOwn ? t('profile.mode.enterEdit') : t('profile.mode.enterModerate')}</span>
        </button>
      )}
    </div>
  );
};

export default ProfileHeaderActions;

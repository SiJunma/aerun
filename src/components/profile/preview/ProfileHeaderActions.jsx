import React from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle, Pencil } from 'lucide-react';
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
    <div className="ui-actions profile-header-actions">
      {canSendDm && (
        <Link
          to={`/messages/${uid}`}
          className="ui-btn ui-btn--secondary profile-header-actions__btn"
          aria-label={t('profile.message_btn')}
          title={t('profile.message_btn')}
        >
          <MessageCircle size={16} aria-hidden="true" className="profile-header-actions__icon" />
          <span className="profile-header-actions__label">{t('profile.message_btn')}</span>
        </Link>
      )}
      {showEditBtn && (
        <button
          type="button"
          className="ui-btn ui-btn--secondary profile-header-actions__btn"
          onClick={onEnterEditMode}
        >
          <Pencil size={16} aria-hidden="true" className="profile-header-actions__icon" />
          {/* Two label spans: the full wording on wider screens, the short
              one (no "profile" tail) on mid widths. Both are hidden on
              phones (icon-only buttons) — the sr-only label below keeps
              the accessible name at every width. */}
          <span
            className="profile-header-actions__label profile-header-actions__label--full"
            aria-hidden="true"
          >
            {isOwn ? t('profile.mode.enterEdit') : t('profile.mode.enterModerate')}
          </span>
          <span
            className="profile-header-actions__label profile-header-actions__label--short"
            aria-hidden="true"
          >
            {isOwn ? t('profile.mode.enterEditShort') : t('profile.mode.enterModerateShort')}
          </span>
          <span className="ui-sr-only">
            {isOwn ? t('profile.mode.enterEdit') : t('profile.mode.enterModerate')}
          </span>
        </button>
      )}
    </div>
  );
};

export default ProfileHeaderActions;

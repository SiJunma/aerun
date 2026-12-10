import React from 'react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useDesign } from '../../../contexts/DesignProvider';
import { identityAvatar } from '../../../utils/identity';
import { resolveAvatarUrl } from '../../../api/avatars';
import ForumRoleBadge from '../../common/ForumRoleBadge';
import ProfileSkeleton from '../ProfileSkeleton';
import ProfileHeaderActions from './ProfileHeaderActions';

/**
 * ProfileUserCard — the public profile header: hero banner strip, avatar
 * overlapping it, nickname with the role badge beside it, status line, and
 * message/edit actions.
 *
 * The counters and the reputation vote controls moved out into their own
 * stats card (ProfileStatsCard), so this header stays a header.
 */
const ProfileUserCard = ({
  uid,
  viewedProfile,
  loading,
  isOwn,
  isDeletedProfile,
  canEnterEditMode,
  embedded = false,
  onEnterEditMode,
}) => {
  const { t } = useI18n();
  const { resolvedDesign } = useDesign();

  if (loading || !viewedProfile) {
    return <ProfileSkeleton section="header" />;
  }

  const sidebarAvatarSrc = identityAvatar({
    name: viewedProfile?.nickname || '',
    avatar: viewedProfile?.avatar_url,
    customPlaceholder: resolvedDesign?.placeholderNoAvatar,
    size: 240,
  });
  const sidebarAvatarFallback = identityAvatar({
    name: viewedProfile?.nickname || '',
    avatar: '',
    customPlaceholder: resolvedDesign?.placeholderNoAvatar,
    size: 240,
  });

  // The banner: normalizeUserProfile already resolves hero_url (file-first),
  // but a profile held in local state right after a save can still carry the
  // raw column, so resolution runs again here — idempotent on absolute URLs.
  const heroSrc = resolveAvatarUrl(viewedProfile?.hero_url);

  return (
    <section className="ui-card profile-card profile-header-card" aria-label={viewedProfile?.nickname || t('nav.profile')}>
      <div className="profile-header-card__banner">
        {heroSrc && (
          <img
            src={heroSrc}
            alt=""
            className="profile-header-card__banner-img"
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />
        )}
      </div>

      <div className="profile-header-card__main">
        <div className="profile-header-card__avatar-wrap">
          <img
            src={sidebarAvatarSrc}
            alt={viewedProfile?.nickname || ''}
            className="profile-header-card__avatar"
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.target.onerror = null;
              e.target.src = sidebarAvatarFallback;
            }}
          />
        </div>

        <div className="profile-header-card__identity">
          {isDeletedProfile ? (
            <>
              <span className="profile-badge profile-badge--danger">{t('profile.account_deleted')}</span>
              <h2 className="profile-header-card__nickname">{viewedProfile?.nickname || 'No Nickname'}</h2>
            </>
          ) : (
            <>
              <div className="profile-header-card__name-row">
                <h2 className="profile-header-card__nickname">{viewedProfile?.nickname || 'No Nickname'}</h2>
                <ForumRoleBadge
                  roleId={viewedProfile?.role}
                  status={viewedProfile?.status}
                  userEmail={viewedProfile?.email}
                  isDeleted={isDeletedProfile}
                  className="profile-header-card__role-badge"
                />
              </div>
              {viewedProfile?.status_line && (
                <p className="profile-header-card__status">{viewedProfile.status_line}</p>
              )}
            </>
          )}
        </div>

        <div className="profile-header-card__side">
          <ProfileHeaderActions
            uid={uid}
            viewedProfile={viewedProfile}
            isOwn={isOwn}
            isDeletedProfile={isDeletedProfile}
            canEnterEditMode={canEnterEditMode}
            embedded={embedded}
            onEnterEditMode={onEnterEditMode}
          />
        </div>
      </div>
    </section>
  );
};

export default ProfileUserCard;

import React, { useEffect, useState } from 'react';
import { Calendar, Clock } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useDesign } from '../../../contexts/DesignProvider';
import { identityAvatar } from '../../../utils/identity';
import { resolveAvatarUrl } from '../../../api/avatars';
import ForumRoleBadge from '../../common/ForumRoleBadge';
import Timestamp from '../../common/Timestamp';
import { subscribeToUserOnlineStatus } from '../../../api/rtdb-presence';
import { toMillis } from '../../../utils/dates';
import ProfileSkeleton from '../ProfileSkeleton';
import { useSandboxOptOut } from '../../../contexts/SandboxOptOutContext';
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
  onEconomyGranted,
}) => {
  const { t } = useI18n();
  const { resolvedDesign } = useDesign();
  const sandboxOptOut = useSandboxOptOut();

  // Live presence for the banner card's "last seen" row: connected right now
  // reads "Online now", otherwise the durable last-visit time from the DTO.
  // The same shared /status snapshot the members board rides.
  const [isMetaRevealed, setIsMetaRevealed] = useState(false);
  const [isOnline, setIsOnline] = useState(false);
  useEffect(() => {
    if (!uid || sandboxOptOut) return undefined;
    return subscribeToUserOnlineStatus(uid, setIsOnline);
  }, [uid, sandboxOptOut]);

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

        {/* Registration day + last visit, floating on the banner (the
            members board's JOINED / LAST SEEN pair, pinned to the header
            hero). `created_at` is the day-only registration value the DTO
            serves; `last_seen` is the durable last-click clock. Deleted
            accounts have no dates worth painting. */}
        {!isDeletedProfile && (viewedProfile?.created_at || viewedProfile?.last_seen) && (
          <div
            className={`profile-header-card__banner-meta ${isMetaRevealed ? 'is-revealed' : ''}`}
            role="button"
            tabIndex={0}
            aria-pressed={isMetaRevealed}
            onClick={() => setIsMetaRevealed((revealed) => !revealed)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setIsMetaRevealed((revealed) => !revealed);
              }
            }}
          >
            {viewedProfile?.created_at && (
              <div className="profile-header-card__banner-meta-row">
                <span className="profile-header-card__banner-meta-label">
                  <Calendar size={14} aria-hidden="true" />
                  {t('forum.joined')}
                </span>
                <span className="profile-header-card__banner-meta-value">
                  <Timestamp date={viewedProfile.created_at} />
                </span>
              </div>
            )}
            {viewedProfile?.last_seen && toMillis(viewedProfile.last_seen) > 0 && (
              <div className="profile-header-card__banner-meta-row">
                <span className="profile-header-card__banner-meta-label">
                  <Clock size={14} aria-hidden="true" />
                  {t('forum.last_seen')}
                </span>
                <span className="profile-header-card__banner-meta-value">
                  {isOnline
                    ? t('forum.online_now')
                    : <Timestamp date={viewedProfile.last_seen} />}
                </span>
              </div>
            )}
          </div>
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
            onEconomyGranted={onEconomyGranted}
          />
        </div>
      </div>
    </section>
  );
};

export default ProfileUserCard;

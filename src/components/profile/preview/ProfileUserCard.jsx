import React, { useEffect, useState } from 'react';
import { Calendar, Clock, Pencil } from 'lucide-react';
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
import { TooltipTrigger } from '../../common/Tooltip';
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
  quickEditPermissions,
  onQuickEdit,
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

  // Quick-edit pencils (own profile, Preview tab only — the caller passes
  // permissions + handler only there): each header piece carries its own
  // edit button opening a modal for just that piece, because that is where
  // people look for it. Overlay pieces (banner, avatar) get a solid
  // secondary button so the pencil reads over any picture; inline text
  // pieces (nickname, status) get a bare icon sized to the text beside
  // it — no bordered box (owner, 2026-12-29).
  const quickEditButton = (piece, labelKey, overlayClass) => {
    if (!onQuickEdit || !quickEditPermissions?.[piece] || isDeletedProfile) return null;
    const label = `${t('editor.edit')}: ${t(labelKey)}`;
    return (
      <TooltipTrigger content={label}>
        <button
          type="button"
          className={overlayClass
            ? `ui-btn ui-btn--secondary ui-btn--icon profile-header-card__edit-btn ${overlayClass}`
            : 'ui-btn profile-header-card__edit-btn profile-header-card__edit-btn--inline'}
          aria-label={label}
          onClick={() => onQuickEdit(piece)}
        >
          <Pencil size={16} aria-hidden="true" />
        </button>
      </TooltipTrigger>
    );
  };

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

        {quickEditButton('hero', 'profile.hero', 'profile-header-card__edit-btn--banner')}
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
          {quickEditButton('avatar', 'profile.avatar', 'profile-header-card__edit-btn--avatar')}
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
                {quickEditButton('nickname', 'profile.nickname')}
                <ForumRoleBadge
                  roleId={viewedProfile?.role}
                  status={viewedProfile?.status}
                  userEmail={viewedProfile?.email}
                  isDeleted={isDeletedProfile}
                  className="profile-header-card__role-badge"
                />
              </div>
              {(viewedProfile?.status_line
                || (onQuickEdit && quickEditPermissions?.status_line)) && (
                <div className="profile-header-card__status-row">
                  <p className="profile-header-card__status">
                    {viewedProfile?.status_line || (
                      <span className="profile-header-card__status-empty">
                        {t('profile.status_empty')}
                      </span>
                    )}
                  </p>
                  {quickEditButton('status_line', 'profile.status_line')}
                </div>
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

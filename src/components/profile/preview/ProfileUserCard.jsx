import React from 'react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { useDesign } from '../../../contexts/DesignProvider';
import { identityAvatar } from '../../../utils/identity';
import ForumRoleBadge from '../../common/ForumRoleBadge';
import ProfileSkeleton from '../ProfileSkeleton';
import ProfileHeaderActions from './ProfileHeaderActions';

/**
 * ProfileUserCard — left-column read-only public profile card with avatar,
 * nickname, status, actions, counters, reputation vote controls, and role badge.
 */
const ProfileUserCard = ({
  uid,
  viewedProfile,
  loading,
  isOwn,
  isDeletedProfile,
  isLimitedProfile,
  myVote,
  canEnterEditMode,
  embedded = false,
  onEnterEditMode,
  onOpenVoteModal,
}) => {
  const { t } = useI18n();
  const { profile, settings } = useAuth();
  const { resolvedDesign } = useDesign();

  if (loading || !viewedProfile) {
    return <ProfileSkeleton section="header" />;
  }

  const sidebarAvatarSrc = identityAvatar({
    name: viewedProfile?.nickname || '',
    avatar: viewedProfile?.avatar_url,
    customPlaceholder: resolvedDesign?.placeholderNoAvatar,
    size: 72,
  });
  const sidebarAvatarFallback = identityAvatar({
    name: viewedProfile?.nickname || '',
    avatar: '',
    customPlaceholder: resolvedDesign?.placeholderNoAvatar,
    size: 72,
  });

  const canVote = Boolean(
    profile
    && profile.status !== 'pending'
    && !isOwn
    && profile.role !== 'spectator'
    && viewedProfile?.status !== 'banned'
    && !isDeletedProfile
    && settings?.enableReputation
  );

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">{t('profile.info')}</h2>
      </header>
      <div className="profile-user-card__body">
        <div className="profile-user-card__avatar-wrap">
          <img
            src={sidebarAvatarSrc}
            alt={viewedProfile?.nickname || ''}
            className="profile-user-card__avatar"
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.target.onerror = null;
              e.target.src = sidebarAvatarFallback;
            }}
          />
        </div>

        <div className="profile-user-card__info">
          <div className="profile-user-card__identity">
            {isDeletedProfile ? (
              <div className="profile-user-card__deleted-wrap">
                <span className="profile-badge profile-badge--danger">{t('profile.account_deleted')}</span>
                <h3 className="profile-user-card__nickname">{viewedProfile?.nickname || 'No Nickname'}</h3>
              </div>
            ) : (
              <>
                <h3 className="profile-user-card__nickname">{viewedProfile?.nickname || 'No Nickname'}</h3>
                {viewedProfile?.status_line && (
                  <p className="profile-user-card__status">{viewedProfile.status_line}</p>
                )}
              </>
            )}
          </div>

          <ProfileHeaderActions
            uid={uid}
            viewedProfile={viewedProfile}
            isOwn={isOwn}
            isDeletedProfile={isDeletedProfile}
            canEnterEditMode={canEnterEditMode}
            embedded={embedded}
            onEnterEditMode={onEnterEditMode}
          />

          {!isLimitedProfile && (
            <div className="profile-user-card__stats">
              <div className="profile-user-card__stat-group">
                <div className="profile-user-card__stat">
                  <span className="profile-user-card__stat-label">{t('profile.posts_count')}</span>
                  <div className="profile-user-card__stat-value">{viewedProfile?.post_count || 0}</div>
                </div>
                {settings?.enableGameTopics && (
                  <div className="profile-user-card__stat">
                    <span className="profile-user-card__stat-label">{t('profile.game_posts_count')}</span>
                    <div className="profile-user-card__stat-value">{viewedProfile?.game_post_count || 0}</div>
                  </div>
                )}
              </div>
              <div className="profile-user-card__stat profile-user-card__stat--end">
                <span className="profile-user-card__stat-label">{t('profile.reputation')}</span>
                <div className="profile-user-card__rep-row">
                  <span className="profile-user-card__rep-value">{viewedProfile?.reputation || 0}</span>
                  {canVote && (
                    <div className="profile-user-card__vote-btns">
                      {!myVote ? (
                        <>
                          {settings?.reputationStyle !== 'positive_only' && (
                            <button
                              type="button"
                              className="ui-btn ui-btn--secondary ui-btn--danger profile-user-card__vote-btn"
                              onClick={() => onOpenVoteModal(-1)}
                              aria-label={`${t('profile.rep_give')} (-1)`}
                            >
                              −
                            </button>
                          )}
                          <button
                            type="button"
                            className="ui-btn ui-btn--secondary ui-btn--activate profile-user-card__vote-btn"
                            onClick={() => onOpenVoteModal(1)}
                            aria-label={`${t('profile.rep_give')} (+1)`}
                          >
                            +
                          </button>
                        </>
                      ) : (
                        <span
                          className={`profile-badge ${
                            myVote.value > 0 ? 'profile-badge--success' : 'profile-badge--danger'
                          }`}
                        >
                          {myVote.value > 0 ? `+${myVote.value}` : myVote.value}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="profile-user-card__role">
            <span className="profile-user-card__role-label">{t('profile.account_role')}</span>
            <ForumRoleBadge
              roleId={viewedProfile?.role}
              status={viewedProfile?.status}
              userEmail={viewedProfile?.email}
              isDeleted={isDeletedProfile}
            />
          </div>
        </div>
      </div>
    </section>
  );
};

export default ProfileUserCard;

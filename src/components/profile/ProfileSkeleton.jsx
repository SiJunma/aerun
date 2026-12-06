import React from 'react';
import Skeleton from '../common/Skeleton';

/**
 * ProfileSkeleton — themed skeleton matching the new Preview UserCard & AboutTab.
 */
const ProfileSkeleton = ({ section = 'header' }) => {
  if (section === 'header') {
    return (
      <section className="ui-card profile-card">
        <header className="ui-card__header profile-card__header">
          <div className="profile-skeleton-card-header-bar">
            <Skeleton width="40%" height="1rem" />
          </div>
        </header>
        <div className="profile-user-card__body">
          <div className="profile-user-card__avatar-wrap">
            <Skeleton variant="avatar" width={72} height={72} />
          </div>
          <div className="profile-user-card__info">
            <div className="profile-user-card__identity">
              <Skeleton width="140px" height="1.5rem" />
              <Skeleton width="100px" height="0.875rem" />
            </div>
            <div className="profile-user-card__stats">
              <div className="profile-user-card__stat">
                <Skeleton width="45px" height="0.875rem" />
                <Skeleton width="45px" height="1.2rem" />
              </div>
              <div className="profile-user-card__stat profile-user-card__stat--end">
                <Skeleton width="45px" height="0.875rem" />
                <Skeleton width="45px" height="1.2rem" />
              </div>
            </div>
            <div className="profile-user-card__role">
              <Skeleton width="80px" height="1.4rem" />
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <div className="profile-skeleton-card-header-bar">
          <Skeleton width="30%" height="1rem" />
        </div>
      </header>
      <div className="ui-card__body">
        <div className="profile-about-section">
          <Skeleton width="20%" height="0.875rem" />
          <div className="profile-skeleton-row">
            <Skeleton width="100%" height="1.25rem" />
            <Skeleton width="70%" height="1.25rem" />
          </div>
        </div>
        <div className="profile-about-section">
          <Skeleton width="20%" height="0.875rem" />
          <div className="profile-grid-2">
            <div className="profile-skeleton-row">
              <Skeleton width="30%" height="0.875rem" />
              <Skeleton width="60%" height="1rem" />
            </div>
            <div className="profile-skeleton-row">
              <Skeleton width="30%" height="0.875rem" />
              <Skeleton width="40%" height="1rem" />
            </div>
          </div>
        </div>
        <div className="profile-about-section profile-about-section--last">
          <Skeleton width="20%" height="0.875rem" />
          <Skeleton width="100%" height="1.25rem" />
        </div>
      </div>
    </section>
  );
};

export default ProfileSkeleton;

import React from 'react';
import Skeleton from '../common/Skeleton';

/**
 * ProfileSkeleton — themed skeletons for the public profile surfaces:
 * the hero header, the stats card, and the about card.
 */
const ProfileSkeleton = ({ section = 'header' }) => {
  if (section === 'header') {
    return (
      <section className="ui-card profile-card profile-header-card" aria-hidden="true">
        <div className="profile-header-card__banner" />
        <div className="profile-header-card__main">
          <div className="profile-header-card__avatar-wrap">
            <Skeleton variant="avatar" width={116} height={116} />
          </div>
          <div className="profile-header-card__identity">
            <Skeleton width="180px" height="1.75rem" />
            <Skeleton width="110px" height="0.875rem" />
          </div>
        </div>
      </section>
    );
  }

  if (section === 'stats') {
    return (
      <section className="ui-card profile-card profile-stats-card" aria-hidden="true">
        <header className="ui-card__header profile-card__header">
          <div className="profile-skeleton-card-header-bar">
            <Skeleton width="18%" height="1rem" />
          </div>
        </header>
        <div className="profile-stats-card__grid">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="profile-stats-card__tile">
              <Skeleton variant="avatar" width={40} height={40} />
              <Skeleton width="64px" height="1.25rem" />
            </div>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section className="ui-card profile-card" aria-hidden="true">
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

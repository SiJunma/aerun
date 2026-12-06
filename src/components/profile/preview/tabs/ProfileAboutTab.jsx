import React from 'react';
import { User, ClipboardList, MapPin, Cake, Briefcase, Heart, Share2 } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';

/**
 * ProfileAboutTab — read-only display of biography, personal info, and contacts.
 */
const ProfileAboutTab = ({ viewedProfile }) => {
  const { t } = useI18n();
  const { profile } = useAuth();

  const hasInfoFields = Boolean(
    profile?.uid
    && (viewedProfile?.location || viewedProfile?.birthday || viewedProfile?.occupation || viewedProfile?.interests)
  );

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">{t('profile.tab_about')}</h2>
      </header>
      <div className="ui-card__body">
        {viewedProfile?.bio && (
          <div className={`profile-about-section ${!hasInfoFields && !viewedProfile?.contacts ? 'profile-about-section--last' : ''}`}>
            <h3 className="profile-about-heading">
              <User size={16} aria-hidden="true" />
              <span>{t('profile.bio')}</span>
            </h3>
            <div className="post-content profile-about-bio">
              {viewedProfile.bio}
            </div>
          </div>
        )}

        {hasInfoFields && (
          <div className={`profile-about-section ${!viewedProfile?.contacts ? 'profile-about-section--last' : ''}`}>
            <h3 className="profile-about-heading">
              <ClipboardList size={16} aria-hidden="true" />
              <span>{t('profile.information')}</span>
            </h3>
            <div className="profile-grid-2">
              {viewedProfile?.location && (
                <div className="profile-about-info-item">
                  <MapPin size={18} className="profile-about-info-icon" aria-hidden="true" />
                  <div>
                    <span className="profile-about-info-label">{t('profile.location')}</span>
                    <div className="profile-about-info-value">{viewedProfile.location}</div>
                  </div>
                </div>
              )}
              {viewedProfile?.birthday && (
                <div className="profile-about-info-item">
                  <Cake size={18} className="profile-about-info-icon" aria-hidden="true" />
                  <div>
                    <span className="profile-about-info-label">{t('profile.birthday')}</span>
                    <div className="profile-about-info-value">{viewedProfile.birthday}</div>
                  </div>
                </div>
              )}
              {viewedProfile?.occupation && (
                <div className="profile-about-info-item">
                  <Briefcase size={18} className="profile-about-info-icon" aria-hidden="true" />
                  <div>
                    <span className="profile-about-info-label">{t('profile.occupation')}</span>
                    <div className="profile-about-info-value">{viewedProfile.occupation}</div>
                  </div>
                </div>
              )}
              {viewedProfile?.interests && (
                <div className="profile-about-info-item">
                  <Heart size={18} className="profile-about-info-icon" aria-hidden="true" />
                  <div>
                    <span className="profile-about-info-label">{t('profile.interests')}</span>
                    <div className="profile-about-info-value">{viewedProfile.interests}</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {viewedProfile?.contacts && (
          <div className="profile-about-section profile-about-section--last">
            <h3 className="profile-about-heading">
              <Share2 size={16} aria-hidden="true" />
              <span>{t('profile.contacts')}</span>
            </h3>
            <div className="profile-about-contacts">
              {viewedProfile.contacts}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

export default ProfileAboutTab;

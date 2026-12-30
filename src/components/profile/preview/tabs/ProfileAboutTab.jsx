import React, { useMemo } from 'react';
import { MapPin, Cake, Briefcase, Share2, Smile } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import BBCode from '../../../common/BBCode';
import ForumRoleBadge from '../../../common/ForumRoleBadge';

/**
 * ProfileAboutTab — the public "About" surface: the rich bio in its own
 * card (BBCode, full post rendering), then the personal-info card.
 * Recent activity moved to the dashboard tab (owner, 2026-12-29).
 */
const ProfileAboutTab = ({ viewedProfile }) => {
  const { t } = useI18n();
  const { profile } = useAuth();

  const hasPersonalFields = Boolean(
    profile?.uid
    && (viewedProfile?.location || viewedProfile?.birthday || viewedProfile?.occupation),
  );

  const infoItems = useMemo(() => [
    viewedProfile?.location && { icon: MapPin, label: t('profile.location'), value: viewedProfile.location },
    viewedProfile?.birthday && { icon: Cake, label: t('profile.birthday'), value: viewedProfile.birthday },
    viewedProfile?.occupation && { icon: Briefcase, label: t('profile.occupation'), value: viewedProfile.occupation },
    viewedProfile?.contacts && { icon: Share2, label: t('profile.contacts'), value: viewedProfile.contacts },
    viewedProfile?.status_line && { icon: Smile, label: t('common.status'), value: viewedProfile.status_line },
  ].filter(Boolean), [viewedProfile, t]);

  const hasInfoCard = hasPersonalFields || infoItems.length > 0;

  if (!viewedProfile?.bio && !hasInfoCard) return null;

  return (
    <div className="ui-stack ui-stack--cards profile-about-stack">
      {viewedProfile?.bio && (
        <section className="ui-card profile-card">
          <header className="ui-card__header profile-card__header">
            <h2 className="ui-card__title">{t('profile.bio')}</h2>
          </header>
          <div className="ui-card__body">
            <div className="post-content profile-about-bio">
              <BBCode authorId={viewedProfile?.uid} authorRole={viewedProfile?.role}>
                {viewedProfile.bio}
              </BBCode>
            </div>
          </div>
        </section>
      )}

      {hasInfoCard && (
        <div className="profile-about-columns">
          {hasInfoCard && (
            <section className="ui-card profile-card profile-about-info-card">
              <header className="ui-card__header profile-card__header">
                <h2 className="ui-card__title">{t('profile.information')}</h2>
              </header>
              <div className="ui-card__body">
                <dl className="profile-about-info-list">
                  {infoItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <div key={item.label} className="profile-about-info-row">
                        <dt className="profile-about-info-label">
                          <Icon size={16} className="profile-about-info-icon" aria-hidden="true" />
                          <span>{item.label}</span>
                        </dt>
                        <dd className="profile-about-info-value">{item.value}</dd>
                      </div>
                    );
                  })}
                  {viewedProfile?.role && (
                    <div className="profile-about-info-row">
                      <dt className="profile-about-info-label">
                        <span>{t('profile.account_role_value')}</span>
                      </dt>
                      <dd className="profile-about-info-value">
                        <ForumRoleBadge
                          roleId={viewedProfile.role}
                          status={viewedProfile?.status}
                          userEmail={viewedProfile?.email}
                        />
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            </section>
          )}

        </div>
      )}
    </div>
  );
};

export default ProfileAboutTab;

import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Cake, Briefcase, Share2, Smile, ArrowRight } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { toMillis } from '../../../../utils/dates';
import { fetchUserPosts } from '../../../../api/forum';
import BBCode from '../../../common/BBCode';
import ForumRoleBadge from '../../../common/ForumRoleBadge';
import Skeleton from '../../../common/Skeleton';
import { useSandboxOptOut } from '../../../../contexts/SandboxOptOutContext';

const ACTIVITY_COUNT = 4;

/**
 * relativeTime phrases a timestamp the way the redesign mockup does —
 * "2 hours ago" / "Yesterday" / "3 days ago" — via Intl, so both locales
 * pluralise correctly. Past a week it falls back to the locale date: a
 * relative phrase stops being useful information by then.
 */
const relativeTime = (value, lang) => {
  const ms = toMillis(value);
  if (!ms) return '';
  const diffSec = Math.round((Date.now() - ms) / 1000);
  if (diffSec < -60) return '';
  const locale = lang === 'ru' ? 'ru-RU' : 'en-US';
  const rtf = new Intl.RelativeTimeFormat(locale, { style: 'long' });
  if (diffSec < 90) return rtf.format(0, 'second');
  if (diffSec < 90 * 60) return rtf.format(-Math.round(diffSec / 60), 'minute');
  if (diffSec < 36 * 3600) return rtf.format(-Math.round(diffSec / 3600), 'hour');
  if (diffSec < 7 * 86400) return rtf.format(-Math.round(diffSec / 86400), 'day');
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(ms);
};

/**
 * ProfileAboutTab — the public "About" surface, laid out as in the redesign
 * mockup: the rich bio in its own card (BBCode, full post rendering), then a
 * row with the personal-info card beside the recent-activity card. Recent
 * posts read the same endpoint as the Posts tab (first page, newest first)
 * and degrade to one quiet line when the member has not posted.
 */
const ProfileAboutTab = ({ uid, viewedProfile }) => {
  const { t, lang } = useI18n();
  const { profile } = useAuth();
  const sandboxOptOut = useSandboxOptOut();

  const hasPersonalFields = Boolean(
    profile?.uid
    && (viewedProfile?.location || viewedProfile?.birthday || viewedProfile?.occupation),
  );

  const [recentPosts, setRecentPosts] = useState(null);

  useEffect(() => {
    if (!uid || sandboxOptOut) return undefined;
    let cancelled = false;
    fetchUserPosts(uid, 1, ACTIVITY_COUNT, 'all')
      .then((res) => { if (!cancelled) setRecentPosts(res?.posts || []); })
      .catch(() => { if (!cancelled) setRecentPosts([]); });
    return () => { cancelled = true; };
  }, [uid, sandboxOptOut]);

  const infoItems = useMemo(() => [
    viewedProfile?.location && { icon: MapPin, label: t('profile.location'), value: viewedProfile.location },
    viewedProfile?.birthday && { icon: Cake, label: t('profile.birthday'), value: viewedProfile.birthday },
    viewedProfile?.occupation && { icon: Briefcase, label: t('profile.occupation'), value: viewedProfile.occupation },
    viewedProfile?.contacts && { icon: Share2, label: t('profile.contacts'), value: viewedProfile.contacts },
    viewedProfile?.status_line && { icon: Smile, label: t('common.status'), value: viewedProfile.status_line },
  ].filter(Boolean), [viewedProfile, t]);

  const hasInfoCard = hasPersonalFields || infoItems.length > 0;
  const showActivity = recentPosts !== null;

  if (!viewedProfile?.bio && !hasInfoCard && !showActivity) return null;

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

      {(hasInfoCard || showActivity) && (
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

          {showActivity && (
            <section className="ui-card profile-card profile-about-activity-card">
              <header className="ui-card__header profile-card__header">
                <h2 className="ui-card__title">{t('profile.recent_activity')}</h2>
                <Link to={`/profile/${uid}?tab=posts`} className="profile-about-activity__all">
                  <span>{t('profile.all_posts')}</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </header>
              <div className="ui-card__body">
                {recentPosts === null ? (
                  <div className="ui-stack profile-about-activity__skeleton" aria-hidden="true">
                    <Skeleton width="70%" height="1rem" />
                    <Skeleton width="55%" height="1rem" />
                    <Skeleton width="65%" height="1rem" />
                  </div>
                ) : recentPosts.length === 0 ? (
                  <p className="profile-about-activity__empty">{t('profile.no_activity')}</p>
                ) : (
                  <ul className="profile-about-activity__list">
                    {recentPosts.map((post) => (
                      <li key={post.id} className="profile-about-activity__item">
                        <Link
                          to={`/topic/${post.topic_id}?post=${post.id}`}
                          className="profile-about-activity__text"
                        >
                          {t('profile.post_in_topic', { topic: post.topic_title || '…' })}
                        </Link>
                        <span className="profile-about-activity__time">
                          {post.created_at ? relativeTime(post.created_at, lang) : '…'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};

export default ProfileAboutTab;

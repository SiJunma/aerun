import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { toMillis } from '../../../utils/dates';
import { fetchUserPosts } from '../../../api/forum';
import Skeleton from '../../common/Skeleton';
import { useSandboxOptOut } from '../../../contexts/SandboxOptOutContext';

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
 * ProfileRecentActivityCard — the dashboard's recent-activity block
 * (owner, 2026-12-29: stats + recent activity on the Дашборд tab).
 * Extracted from the About tab, where it used to sit beside the
 * personal-info card. Recent posts read the same endpoint as the
 * Сообщения tab (first page, newest first).
 */
const ProfileRecentActivityCard = ({ uid }) => {
  const { t, lang } = useI18n();
  const sandboxOptOut = useSandboxOptOut();
  const [recentPosts, setRecentPosts] = useState(null);

  useEffect(() => {
    if (!uid || sandboxOptOut) return undefined;
    let cancelled = false;
    fetchUserPosts(uid, 1, ACTIVITY_COUNT, 'all')
      .then((res) => { if (!cancelled) setRecentPosts(res?.posts || []); })
      .catch(() => { if (!cancelled) setRecentPosts([]); });
    return () => { cancelled = true; };
  }, [uid, sandboxOptOut]);

  return (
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
  );
};

export default ProfileRecentActivityCard;

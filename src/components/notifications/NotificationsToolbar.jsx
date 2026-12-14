import React from 'react';
import { Bell, CheckCheck, Trash2 } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import ForumBreadcrumbs from '../common/ForumBreadcrumbs';

// NotificationsToolbar — page header + bulk actions (M3 extraction).
// Pure presentation: counts and handlers come from the page, which keeps
// subscription, optimistic marks and deletes.
const NotificationsToolbar = ({ unreadCount, hasNotifications, onMarkAllRead, onDeleteAll }) => {
  const { t } = useI18n();
  return (
    <>
      <nav id="topic-breadcrumbs-top" className="notifications-breadcrumbs" aria-label="breadcrumb">
        <ForumBreadcrumbs
          items={[{ label: t('notifications.title'), active: true }]}
        />
      </nav>

      <header id="notifications-header" className="notifications-header">
        <div className="notifications-header__title-wrap">
          <div className="notifications-header__icon">
            <Bell size={28} />
          </div>
          <div>
            <h2 className="notifications-header__title">
              {t('notifications.title')}
              {unreadCount > 0 && (
                <span className="ui-badge ui-badge--inline notifications-header__count-badge">
                  {unreadCount}
                </span>
              )}
            </h2>
          </div>
        </div>
        <div className="ui-actions notifications-header__actions">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="ui-btn ui-btn--outline-primary notifications-header__action-btn"
            >
              <CheckCheck size={14} />
              {t('notifications.mark_all_read', 'Прочитать все')}
            </button>
          )}
          {hasNotifications && (
            <button
              type="button"
              onClick={onDeleteAll}
              className="ui-btn ui-btn--outline-danger notifications-header__action-btn"
            >
              <Trash2 size={14} />
              {t('notifications.delete_all', 'Очистить все')}
            </button>
          )}
        </div>
      </header>
    </>
  );
};

export default NotificationsToolbar;

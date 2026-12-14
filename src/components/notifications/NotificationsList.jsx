import React from 'react';
import { BellOff } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import ForumSpinner from '../common/ForumSpinner';
import ForumEmptyState from '../common/ForumEmptyState';
import ForumPagination from '../common/ForumPagination';
import NotificationItem from './NotificationItem';

// NotificationsList — loading / empty / paged list body (M3 extraction).
// Page decides visibility and pagination; rows render via NotificationItem.
const NotificationsList = ({
  loading,
  notifications,
  currentItems,
  currentPage,
  totalPages,
  itemsPerPage,
  deletingId,
  isRootAdmin,
  currentUserId,
  onMarkRead,
  onDelete,
  onPageChange,
}) => {
  const { t } = useI18n();
  return (
    <>
      {notifications.length > 0 && totalPages > 1 && (
        <div className="notifications-pagination notifications-pagination--top">
          <ForumPagination
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={onPageChange}
          />
        </div>
      )}

      {loading ? (
        <div className="notifications-loading">
          <ForumSpinner variant="block" labelKey="common.loading" />
        </div>
      ) : notifications.length === 0 ? (
        <ForumEmptyState
          icon={BellOff}
          title={t('notifications.no_notifications')}
          description={t('notifications.we_will_notify')}
        />
      ) : (
        <>
          <section id="notifications-list" className="notifications-list">
            {currentItems.map((n, idx) => (
              <NotificationItem
                key={n.id}
                notification={n}
                index={idx}
                currentPage={currentPage}
                itemsPerPage={itemsPerPage}
                totalCount={notifications.length}
                deletingId={deletingId}
                isRootAdmin={isRootAdmin}
                currentUserId={currentUserId}
                onMarkRead={onMarkRead}
                onDelete={onDelete}
              />
            ))}
          </section>

          {totalPages > 1 && (
            <div className="notifications-pagination notifications-pagination--bottom">
              <ForumPagination
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={onPageChange}
                centered
              />
            </div>
          )}
        </>
      )}
    </>
  );
};

export default NotificationsList;

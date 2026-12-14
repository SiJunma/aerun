import React, { useEffect, useState } from 'react';
import { TooltipTrigger } from '../components/common/Tooltip';
import { useAuth } from '../contexts/AuthProvider';
import { useI18n } from '../contexts/I18nProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import {
  subscribeToUserNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  deleteAllUserNotifications
} from '../api/notifications';
import NotificationsToolbar from '../components/notifications/NotificationsToolbar';
import NotificationsList from '../components/notifications/NotificationsList';
import { useToast } from '../contexts/ToastProvider';
import { refreshUnreadCounts } from '../api/dms';

const NotificationsPage = () => {
  const { profile, recordActivity, isRootAdmin } = useAuth();
  const { t } = useI18n();
  const { showToast } = useToast();
  const [deletingId, setDeletingId] = useState(null);

  // True until the notifications subscription delivers its first value.
  // The list starts as [] and the empty state used to render on that
  // initial [] — so the "no notifications" banner flashed for a second
  // on every visit before the real list arrived. The empty state is only
  // honest after the first delivery.
  const [isLoadingNotifs, setIsLoadingNotifs] = useState(true);

  const [userActive, setUserActive] = useState([]);
  
  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 15;

  const { setPageTitle } = usePageTitle();

  useEffect(() => {
    setPageTitle(t('notifications.title'));
  }, [setPageTitle, t]);

  useEffect(() => {
    // Personal notifications (limit 100 newest).
    //
    // There is no second "admin broadcast" subscription. It called the same
    // caller-scoped endpoint with the same account id, so the page was polling
    // the identical resource twice and then rendering the union below — every
    // notification appeared two rows deep for anyone who could moderate.
    //
    // No uid guard here on purpose: subscribeToUserNotifications calls the
    // callback back immediately with [] when there is no uid, which is what
    // flips the loading state off for that case too.
    const unsub = subscribeToUserNotifications(profile?.uid, (notifs) => {
      setUserActive(notifs);
      // The shared resource hands over its cached value immediately when
      // another page already loaded it, and delivers after the first read
      // otherwise — either way, this first emission is what the empty
      // state has been waiting on.
      setIsLoadingNotifs(false);
    });
    return () => unsub();
  }, [profile?.uid]);

  // Client-side filter: respect user's in_app notification preferences
  const notifSettings = profile?.settings?.notifications;
  const filterByPrefs = (n) => {
    const isMention = n.type === 'POST_MENTIONED' || n.type === 'post_mentioned';
    if (n.type === 'topic_reply'       && notifSettings?.topic_reply?.in_app       === false) return false;
    if (n.type === 'post_quoted'       && notifSettings?.post_quoted?.in_app       === false) return false;
    if (isMention                      && notifSettings?.post_quoted?.in_app       === false) return false; // Reuse post_quoted setting for mentions
    if (n.type === 'post_hide_addressed' && notifSettings?.post_quoted?.in_app     === false) return false;
    if (n.type === 'reputation_change' && notifSettings?.reputation_change?.in_app === false) return false;
    if (n.type === 'post_reaction'     && notifSettings?.post_reaction?.in_app     === false) return false;
    if (n.type === 'new_registration'  && notifSettings?.new_registration?.in_app  === false) return false;
    return true;
  };

  const getNotifTs = (item) => {
    if (!item?.created_at) return 0;
    if (typeof item.created_at === 'number') return item.created_at;
    if (typeof item.created_at?.toMillis === 'function') return item.created_at.toMillis();
    return 0;
  };

  // One list: the admin broadcast rows were the caller's own notifications
  // fetched a second time under the same endpoint and account, so the union
  // below rendered every notification twice.
  const activeNotifs = [...userActive]
    .filter(filterByPrefs)
    .sort((a, b) => getNotifTs(b) - getNotifTs(a));

  const handleMarkRead = (e, id) => {
    if (e) e.stopPropagation();
    recordActivity();

    // Update the list the member is looking at first. Without this the row stays
    // bold until the next tick — the click looks like it did nothing. The server
    // response still decides the truth: on failure the mark is rolled back,
    // which puts the row back to unread.
    setUserActive(prev => prev.map(n => (n.id === id ? { ...n, read: true } : n)));

    markNotificationRead(id)
      .then(() => {
        // The navbar bell and the tab title render the SERVER's
        // /me/unread-counts number, not this page's list — without an explicit
        // re-read the badge keeps the last polled value until the next tick
        // (or a reload). Same refresh topics and DMs already do after a read.
        refreshUnreadCounts(profile?.uid);
      })
      .catch(err => {
        console.error('[markNotificationRead]', err);
        showToast(err.message, 'danger');
        setUserActive(prev => prev.map(n => (n.id === id ? { ...n, read: false } : n)));
      });
  };

  const handleDelete = (e, id) => {
    if (e) e.stopPropagation();
    recordActivity();
    
    // Trigger animation first
    setDeletingId(id);

    // Wait for animation to finish before calling API
    setTimeout(() => {
      deleteNotification(id)
        .then(() => {
          // Drop the row locally as well. `archived:true` rows are filtered out
          // of the next read, so without this an archived notification keeps
          // occupying its slot — and would disappear on its own seconds later,
          // looking like a glitch.
          setUserActive(prev => prev.filter(n => n.id !== id));
          showToast(t('notifications.deleted_toast', 'Уведомление удалено'));
          setDeletingId(null);
        })
        .catch(err => {
          console.error('[deleteNotification]', err);
          showToast(err.message, 'danger');
          setDeletingId(null);
        });
    }, 300);
  };

  const handleMarkAllRead = async () => {
    recordActivity();

    // Optimistic: clear the unread marks immediately, then let the server's
    // answer stand. If a request fails the toast says so AND the marks come
    // back, because the marks are not a lie we are allowed to keep.
    setUserActive(prev => prev.map(n => ({ ...n, read: true })));

    try {
      if (profile?.uid && userActive.length > 0) {
        await markAllNotificationsRead(profile.uid, userActive);
        // Same staleness as the single read above: the badge counts the whole
        // inbox server-side, so re-read it instead of waiting for the tick.
        refreshUnreadCounts(profile.uid);
      }
      showToast(t('notifications.all_read_toast', 'Все уведомления прочитаны'));
    } catch (err) {
      console.error('[handleMarkAllRead]', err);
      showToast(err.message, 'danger');
      // Roll the marks back so the page matches the server.
      setUserActive(prev => prev.map(n => ({ ...n, read: false })));
    }
  };

  const handleDeleteAll = async () => {
    recordActivity();
    try {
      if (profile?.uid) {
        await deleteAllUserNotifications(profile.uid);
      }
      // Clear locally too. Archived rows are filtered out of the next read, so
      // leaving them rendered until then shows the list contradicting itself.
      setUserActive([]);
      showToast(t('notifications.all_deleted_toast', 'Все уведомления очищены'));
    } catch (err) {
      console.error('[deleteAllNotifications]', err);
      showToast(err.message, 'danger');
    }
  };

  const unreadCount = activeNotifs.filter(n => !n.read).length;
  const currentSet = activeNotifs;

  // Pagination logic
  const totalPages = Math.ceil(currentSet.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const currentItems = currentSet.slice(startIndex, startIndex + itemsPerPage);

  const handlePageChange = (page) => {
    setCurrentPage(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };


  return (
    <main id="notifications-page" className="notifications-page">
      <NotificationsToolbar
        unreadCount={unreadCount}
        hasNotifications={activeNotifs.length > 0}
        onMarkAllRead={handleMarkAllRead}
        onDeleteAll={handleDeleteAll}
      />

      <NotificationsList
        loading={isLoadingNotifs}
        notifications={currentSet}
        currentItems={currentItems}
        currentPage={currentPage}
        totalPages={totalPages}
        itemsPerPage={itemsPerPage}
        deletingId={deletingId}
        isRootAdmin={isRootAdmin}
        currentUserId={profile?.uid}
        onMarkRead={handleMarkRead}
        onDelete={handleDelete}
        onPageChange={handlePageChange}
      />
    </main>
  );
};

export default NotificationsPage;

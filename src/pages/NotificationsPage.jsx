import React, { useEffect, useState } from 'react';
import { Bell, BellOff, CheckCheck, UserCheck, Clock, Trash2, X, MessageSquare, TrendingUp, TrendingDown, Quote, AtSign, Smile, EyeOff } from 'lucide-react';
import { resolveReactionUrl } from '../api/reactions';
import { useAuth } from '../contexts/AuthProvider';
import { useI18n } from '../contexts/I18nProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import ForumBreadcrumbs from '../components/common/ForumBreadcrumbs';
import {
  subscribeToUserNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  deleteAllUserNotifications
} from '../api/notifications';
import ForumSpinner from '../components/common/ForumSpinner';
import { Link } from 'react-router-dom';
import ForumPagination from '../components/common/ForumPagination';
import ForumEmptyState from '../components/common/ForumEmptyState';
import Timestamp from '../components/common/Timestamp';
import { useToast } from '../contexts/ToastProvider';
import { refreshUnreadCounts } from '../api/dms';

const TYPE_META = {
  new_registration: {
    icon: <UserCheck size={18} />,
    labelKey: 'notifications.types.new_registration',
    color: 'primary'
  },
  topic_reply: {
    icon: <MessageSquare size={18} />,
    labelKey: 'notifications.types.topic_reply',
    color: 'info'
  },
  post_quoted: {
    icon: <Quote size={18} />,
    labelKey: 'notifications.types.post_quoted',
    color: 'secondary'
  },
  reputation_change: {
    // Dynamic icon, set in render
    labelKey: 'notifications.types.reputation_change',
    color: 'success'
  },
  post_reaction: {
    // Dynamic icon, set in render
    labelKey: 'notifications.types.post_reaction',
    color: 'primary'
  },
  role_change: {
    icon: <UserCheck size={18} />,
    labelKey: 'notifications.types.role_change',
    color: 'warning'
  },
  post_mentioned: {
    icon: <AtSign size={18} />,
    labelKey: 'notifications.types.post_mentioned',
    color: 'secondary'
  },
  // DMs are signalled only by the DM unread counter on the envelope icon,
  // never by the notifications feed (Firebase parity: onDmMessageCreated
  // never wrote to the notifications collection). No 'dm' entry here.
  POST_MENTIONED: {
    icon: <AtSign size={18} />,
    labelKey: 'notifications.types.post_mentioned',
    color: 'secondary'
  },
  post_hide_addressed: {
    icon: <EyeOff size={18} />,
    labelKey: 'notifications.types.post_hide_addressed',
    color: 'secondary'
  }
};

// Renders a translated sentence with one placeholder picked out in the
// accent colour (nicknames, role names): the template is asked for a marker
// instead of the value, then split on it, so the highlighted part lands in
// the right place in every locale instead of being glued on with .replace().
const renderHighlighted = (text, marker, value) => {
  const parts = String(text ?? '').split(marker);
  if (parts.length < 2) return text;
  return (
    <>
      {parts[0]}
      <span className="notif-accent">{value}</span>
      {parts.slice(1).join(marker)}
    </>
  );
};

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

  const renderNotification = (n, idx) => {
    const meta = TYPE_META[n.type];
    const { payload } = n;
    const isDeleting = deletingId === n.id;
    // Reverse numbering: newest (top) gets the highest number
    const globalIndex = currentSet.length - ((currentPage - 1) * itemsPerPage + idx);

    // One footer for every notification type: a single post link (same label,
    // never "View post → → Topic") plus the shared Mark as Read button.
    // The header already names the topic, so the footer link carries no topic.
    const markRead = () => {
      if (!n.read) handleMarkRead(null, n.id);
    };

    const footerLink = (() => {
      if (!payload) return null;
      if (n.type === 'new_registration') return { to: '/admin?tab=users', label: t('notifications.manage_users') };
      if (n.type === 'topic_reply') return { to: `/topic/${payload.topic_id}?post=${payload.first_post_id}`, label: t('notifications.view_post') };
      if (n.type === 'post_quoted' || n.type === 'post_mentioned' || n.type === 'POST_MENTIONED' || n.type === 'post_hide_addressed') return { to: `/topic/${payload.topic_id}?post=${payload.post_id}`, label: t('notifications.view_post') };
      if (n.type === 'role_change') return { to: `/profile/${profile?.uid}`, label: t('notifications.view_profile') };
      if (n.type === 'reputation_change') {
        return payload.post_id
          ? { to: `/topic/${payload.topic_id}?post=${payload.post_id}`, label: t('notifications.view_post') }
          : { to: `/profile/${profile?.uid}`, label: t('notifications.view_profile') };
      }
      if (n.type === 'post_reaction') return { to: `/topic/${payload.topic_id}?post=${payload.post_id || ''}`, label: t('notifications.view_post') };
      return null;
    })();

    return (
      <article
        key={n.id}
        className={`notification-card ${!n.read ? 'unread-notif' : 'read-notif'} ${isDeleting ? 'archiving-exit' : ''}`}
      >
        <div className="notif-card-body">
          <button
            type="button"
            className="notif-delete-btn"
            onClick={(e) => handleDelete(e, n.id)}
            title={t('notifications.delete', 'Удалить')}
            aria-label={t('notifications.delete', 'Удалить')}
          >
            <X size={18} />
          </button>
          <div className="notif-row">
            <div className="notif-icon-col">
              <div className="icon-box-small">
                {n.type === 'reputation_change' ? (
                  payload?.value > 0 ? <TrendingUp size={18} className="notif-trend-up" /> : <TrendingDown size={18} className="notif-trend-down" />
                ) : n.type === 'post_reaction' ? (
                  // Grouped notification: several reactions from one user on
                  // one post share a card — the circle keeps a generic mark
                  // and the reactions themselves render as a strip below the
                  // text (see the post_reaction body below).
                  Array.isArray(payload?.reactions) && payload.reactions.length > 1 ? (
                    <Smile size={18} />
                  ) : payload?.reaction_image_url ? (
                    <img
                      src={resolveReactionUrl(payload.reaction_image_url)}
                      alt={payload.reaction_key || 'reaction'}
                      className="notif-reaction-thumb"
                    />
                  ) : payload?.reaction_emoji ? (
                    <span className="notif-reaction-emoji">{payload.reaction_emoji}</span>
                  ) : (
                    <Smile size={18} />
                  )
                ) : (
                  meta?.icon ?? <Bell size={18} />
                )}
              </div>
            </div>
            <div className="notif-content-col">
              <div className="notif-head">
                  <span className="notif-type">
                    {n.type === 'topic_reply' ? (
                      (() => {
                        const fullText = t('notifications.types.topic_reply', { count: payload.post_count, topic: '|||TOPIC|||' });
                        const parts = fullText.split('|||TOPIC|||');
                        return (
                          <>
                            {parts[0]}
                            <Link 
                              to={`/topic/${payload.topic_id}?post=${payload.last_post_id}`}
                              className="notif-topic-link"
                              onClick={() => !n.read && handleMarkRead(null, n.id)}
                            >
                              {payload.topic_title}
                            </Link>
                            {parts[1]}
                          </>
                        );
                      })()
                    ) : (n.type === 'post_quoted' || n.type === 'post_mentioned' || n.type === 'POST_MENTIONED' || n.type === 'post_hide_addressed') ? (
                      (() => {
                        const typeKey = n.type === 'post_quoted'
                          ? 'post_quoted'
                          : n.type === 'post_hide_addressed'
                            ? 'post_hide_addressed'
                            : 'post_mentioned';
                        const fullText = t(`notifications.types.${typeKey}`, { topic: '|||TOPIC|||' });
                        const parts = fullText.split('|||TOPIC|||');
                        return (
                          <>
                            {parts[0]}
                            <Link 
                              to={`/topic/${payload.topic_id}?post=${payload.post_id}`}
                              className="notif-topic-link"
                              onClick={() => !n.read && handleMarkRead(null, n.id)}
                            >
                              {payload.topic_title}
                            </Link>
                            {parts[1]}
                          </>
                        );
                      })()
                    ) : n.type === 'reputation_change' && payload?.topic_title ? (
                      (() => {
                        const typeLabel = meta?.labelKey ? t(meta.labelKey) : n.type;
                        return (
                          <>
                            {typeLabel} {t('notifications.in_topic')}
                            <Link 
                              to={`/topic/${payload.topic_id}?post=${payload.post_id || ''}`}
                              className="notif-topic-link"
                              onClick={() => !n.read && handleMarkRead(null, n.id)}
                            >
                              {payload.topic_title}
                            </Link>
                          </>
                        );
                      })()
                    ) : n.type === 'post_reaction' && payload?.topic_title ? (
                      (() => {
                        const typeLabel = meta?.labelKey ? t(meta.labelKey) : n.type;
                        return (
                          <>
                            {typeLabel} {t('notifications.in_topic')}
                            <Link
                              to={`/topic/${payload.topic_id}?post=${payload.post_id || ''}`}
                              className="notif-topic-link"
                              onClick={() => !n.read && handleMarkRead(null, n.id)}
                            >
                              {payload.topic_title}
                            </Link>
                          </>
                        );
                      })()
                    ) : n.type === 'dm' ? (
                      (() => {
                        // Deep link to the conversation with the sender. The DM
                        // routes address a USER, not a conversation, so the
                        // sender_uid in the payload is what makes this a real jump
                        // rather than a link that lands on the message list.
                        //
                        // Comments in this position must live INSIDE the IIFE: a
                        // bare // placed directly in JSX children is not a comment
                        // at all, it becomes literal text in the rendered row.
                        //
                        // The phrase comes from the dictionary, not a hardcoded
                        // ternary, so a third locale needs no change here.
                        const typeLabel = meta?.labelKey
                          ? t(meta.labelKey, t('notifications.direct_message'))
                          : t('notifications.direct_message');
                        const preview = (payload?.preview || '').trim();
                        return (
                          <>
                            {typeLabel}{' '}
                            {payload?.sender_uid ? (
                              <Link
                                to={`/messages/${payload.sender_uid}`}
                                className="notif-topic-link"
                                onClick={() => !n.read && handleMarkRead(null, n.id)}
                              >
                                {payload?.sender_nickname || payload.sender_uid}
                              </Link>
                            ) : (
                              <span>{payload?.sender_nickname || typeLabel}</span>
                            )}
                            {preview && (
                              <span className="notif-dm-preview">
                                «{preview.length > 60 ? `${preview.slice(0, 60)}…` : preview}»
                              </span>
                            )}
                          </>
                        );
                      })()
                    ) : (
                      (meta?.labelKey ? t(meta.labelKey) : n.type)
                    )}
                  </span>
                  {!n.read && (
                    <span className="badge-new">
                      {t('notifications.new_badge')}
                    </span>
                  )}
              </div>

              {n.type === 'new_registration' && payload && (
                <div>
                  <div className="notif-reg-line">
                    <span className="notif-reg-nickname">{payload.nickname}</span>
                    {isRootAdmin && payload.email && (
                      <span className="notif-reg-email">{payload.email}</span>
                    )}
                  </div>
                  {payload.admin_message && (
                    <div
                      className="message-preview-box">
                      {payload.admin_message}
                    </div>
                  )}
                </div>
              )}
              {n.type === 'role_change' && payload && (
                <div>
                  <div className="notif-text">
                    {renderHighlighted(t('notifications.role_changed_to', { role: '|||ROLE|||' }), '|||ROLE|||', payload.new_role_name || payload.new_role)}
                  </div>
                </div>
              )}
              {n.type === 'reputation_change' && payload && (
                <div>
                  <div className="notif-text">
                    {renderHighlighted(t(payload.value > 0 ? 'notifications.reputation_increased' : 'notifications.reputation_decreased', { user: '|||USER|||' }), '|||USER|||', payload.voter_nickname)}
                  </div>
                  {payload.comment && (
                    <div
                      className="message-preview-box">
                      {payload.comment}
                    </div>
                  )}
                </div>
              )}
              {n.type === 'post_reaction' && payload && (
                <div>
                  <div className="notif-text">
                    {renderHighlighted(
                      t('notifications.reacted_to_post', { user: '|||USER|||' }),
                      '|||USER|||',
                      payload.reactor_nickname || t('post_voters.user')
                    )}
                  </div>
                  {Array.isArray(payload.reactions) && payload.reactions.length > 1 && (
                    <div className="notif-reaction-strip">
                      {payload.reactions.map((r, i) => (
                        r?.reaction_image_url ? (
                          <img
                            key={r.reaction_key || i}
                            src={resolveReactionUrl(r.reaction_image_url)}
                            alt={r.reaction_key || 'reaction'}
                            className="notif-reaction-thumb"
                          />
                        ) : r?.reaction_emoji ? (
                          <span key={r.reaction_key || i} className="notif-reaction-emoji">
                            {r.reaction_emoji}
                          </span>
                        ) : null
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div className="notif-meta">
                <span className="notif-time">
                  <Clock size={12} />
                  <Timestamp date={n.created_at} />
                </span>
              </div>

              {(footerLink || !n.read) && (
                <div className="notif-footer">
                  {footerLink && (
                    <Link
                      to={footerLink.to}
                      className="notif-view-link"
                      onClick={markRead}
                    >
                      {footerLink.label}
                    </Link>
                  )}

                  {!n.read && (
                    <button
                      type="button"
                      className="notif-mark-btn"
                      onClick={(e) => handleMarkRead(e, n.id)}
                    >
                      <CheckCheck size={14} />
                      <span>{t('notifications.mark_as_read')}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="notif-index-corner">#{globalIndex}</div>
        </div>
      </article>
    );
  };

  return (
    <div className="notif-page">
      <ForumBreadcrumbs 
        items={[{ label: t('notifications.title'), active: true }]} 
      />

      <div className="notif-page-head">
        <div className="notif-page-title-wrap">
          <div className="icon-box">
            <Bell size={28} />
          </div>
          <div>
            <h2 className="notif-page-title">
              {t('notifications.title')}
              {unreadCount > 0 && (
                <span className="notif-count-badge">
                  {unreadCount}
                </span>
              )}
            </h2>
          </div>
        </div>
        <div className="notif-page-actions">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="notif-btn notif-btn--primary"
            >
              <CheckCheck size={14} />
              {t('notifications.mark_all_read', 'Прочитать все')}
            </button>
          )}
          {activeNotifs.length > 0 && (
            <button
              type="button"
              onClick={handleDeleteAll}
              className="notif-btn notif-btn--danger"
            >
              <Trash2 size={14} />
              {t('notifications.delete_all', 'Очистить все')}
            </button>
          )}
        </div>
      </div>

      {currentSet.length > 0 && totalPages > 1 && (
        <div className="notif-pagination-top">
          <ForumPagination
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={handlePageChange}
          />
        </div>
      )}

      {isLoadingNotifs ? (
        <div className="forum-view-empty forum-view-loading">
          <ForumSpinner size="md" />
          {t('common.loading')}
        </div>
      ) : currentSet.length === 0 ? (
        <ForumEmptyState
          icon={BellOff}
          title={t('notifications.no_notifications')}
          description={t('notifications.we_will_notify')}
        />
      ) : (
        <>
          <div className="notif-list">
            {currentItems.map((n, idx) => renderNotification(n, idx))}
          </div>
          
          {totalPages > 1 && (
            <div className="notif-pagination-bottom">
              <ForumPagination
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={handlePageChange}
                centered
              />
            </div>
          )}
        </>
      )}

    </div>
  );
};

export default NotificationsPage;

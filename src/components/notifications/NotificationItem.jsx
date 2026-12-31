import React from 'react';
import { Link } from 'react-router-dom';
import { Award, Bell, CalendarClock, CalendarX, CheckCheck, CheckCircle2, Clock, DatabaseBackup, Gift, Medal, Package, Smile, TrendingDown, TrendingUp, UserCheck, MessageSquare, Quote, AtSign, EyeOff, Wallet, X, XCircle } from 'lucide-react';
import { scheduledReasonKey } from '../../utils/scheduled';
import { TooltipTrigger } from '../common/Tooltip';
import ForumAuthorAvatar from '../common/ForumAuthorAvatar';
import Timestamp from '../common/Timestamp';
import { resolveReactionUrl } from '../../api/reactions';
import { resolveAvatarUrl } from '../../utils/identity';
import { useI18n } from '../../contexts/I18nProvider';
import { resolveField } from '../../utils/text';

// Type → leading icon + dictionary key. The visual colour of a type lives
// in CSS (styles/notifications.css, keyed on data-notification-type), never
// in JS data — a theme repaints a type by class/attribute, not by editing
// this table. reputation_change / post_reaction icons are dynamic (set in
// render, from the payload), so they carry no static icon here.
const TYPE_META = {
  new_registration: {
    icon: <UserCheck size={18} />,
    labelKey: 'notifications.types.new_registration'
  },
  topic_reply: {
    icon: <MessageSquare size={18} />,
    labelKey: 'notifications.types.topic_reply'
  },
  post_quoted: {
    icon: <Quote size={18} />,
    labelKey: 'notifications.types.post_quoted'
  },
  reputation_change: {
    // Dynamic icon, set in render
    labelKey: 'notifications.types.reputation_change'
  },
  post_reaction: {
    // Dynamic icon, set in render
    labelKey: 'notifications.types.post_reaction'
  },
  role_change: {
    icon: <UserCheck size={18} />,
    labelKey: 'notifications.types.role_change'
  },
  post_mentioned: {
    icon: <AtSign size={18} />,
    labelKey: 'notifications.types.post_mentioned'
  },
  POST_MENTIONED: {
    icon: <AtSign size={18} />,
    labelKey: 'notifications.types.post_mentioned'
  },
  post_hide_addressed: {
    icon: <EyeOff size={18} />,
    labelKey: 'notifications.types.post_hide_addressed'
  },
  scheduled_post_published: {
    icon: <CalendarClock size={18} />,
    labelKey: 'notifications.types.scheduled_post_published'
  },
  scheduled_post_failed: {
    icon: <CalendarX size={18} />,
    labelKey: 'notifications.types.scheduled_post_failed'
  },
  economy_award: {
    icon: <Award size={18} />,
    labelKey: 'notifications.types.economy_award'
  },
  achievement_unlocked: {
    icon: <Medal size={18} />,
    labelKey: 'notifications.types.achievement_unlocked'
  },
  economy_item_gift: {
    icon: <Package size={18} />,
    labelKey: 'notifications.types.economy_item_gift'
  },
  economy_grant: {
    icon: <Wallet size={18} />,
    labelKey: 'notifications.types.economy_grant'
  },
  economy_gift: {
    icon: <Gift size={18} />,
    labelKey: 'notifications.types.economy_gift'
  },
  post_approved: {
    icon: <CheckCircle2 size={18} />,
    labelKey: 'notifications.types.post_approved'
  },
  post_rejected: {
    icon: <XCircle size={18} />,
    labelKey: 'notifications.types.post_rejected'
  },
  backup_failed: {
    icon: <DatabaseBackup size={18} />,
    labelKey: 'notifications.types.backup_failed'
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
      <span className="notification-item__accent">{value}</span>
      {parts.slice(1).join(marker)}
    </>
  );
};

// NotificationItem — one notification card (M3 extraction from
// NotificationsPage). Same article per type; handlers and flags come
// from the page by props, no network/subscription here.
const NotificationItem = ({ notification: n, index, itemsPerPage, totalCount, deletingId, isRootAdmin, currentUserId, onMarkRead, onDelete, currentPage: currentPageForIndex = 1 }) => {
  const { t, lang } = useI18n();

  const meta = TYPE_META[n.type];
  const { payload } = n;
  const idx = index;
  const isDeleting = deletingId === n.id;
  // Reverse numbering: newest (top) gets the highest number
  const globalIndex = totalCount - ((currentPageForIndex - 1) * itemsPerPage + idx);

  // One footer for every notification type: a single post link (same label,
  // never "View post → → Topic") plus the shared Mark as Read button.
  // The header already names the topic, so the footer link carries no topic.
  const markRead = () => {
    if (!n.read) onMarkRead(null, n.id);
  };

  const footerLink = (() => {
    if (!payload) return null;
    if (n.type === 'new_registration') return { to: '/admin?tab=users', label: t('notifications.manage_users') };
    if (n.type === 'topic_reply') return { to: `/topic/${payload.topic_id}?post=${payload.first_post_id}`, label: t('notifications.view_post') };
    if (n.type === 'post_quoted' || n.type === 'post_mentioned' || n.type === 'POST_MENTIONED' || n.type === 'post_hide_addressed') return { to: `/topic/${payload.topic_id}?post=${payload.post_id}`, label: t('notifications.view_post') };
    if (n.type === 'role_change') return { to: `/profile/${currentUserId}`, label: t('notifications.view_profile') };
    if (n.type === 'reputation_change') {
      return payload.post_id
        ? { to: `/topic/${payload.topic_id}?post=${payload.post_id}`, label: t('notifications.view_post') }
        : { to: `/profile/${currentUserId}`, label: t('notifications.view_profile') };
    }
    if (n.type === 'post_reaction') return { to: `/topic/${payload.topic_id}?post=${payload.post_id || ''}`, label: t('notifications.view_post') };
    if (n.type === 'scheduled_post_published') return { to: `/topic/${payload.topic_id}?post=${payload.post_id || ''}`, label: t('notifications.view_post') };
    if (n.type === 'scheduled_post_failed') return { to: '/drafts?tab=scheduled', label: t('notifications.view_scheduled') };
    if (n.type === 'economy_award') return { to: `/profile/${currentUserId}?tab=awards`, label: t('notifications.view_awards') };
    if (n.type === 'achievement_unlocked') return { to: `/profile/${currentUserId}?tab=achievements`, label: t('notifications.view_awards') };
    if (n.type === 'economy_item_gift' || n.type === 'economy_grant' || n.type === 'economy_gift') return { to: `/profile/${currentUserId}`, label: t('notifications.view_profile') };
    // Premoderation verdicts and backup failures used to have NO action
    // link at all (owner, 2026-12-30) — only the mark-read button.
    if (n.type === 'post_approved' || n.type === 'post_rejected') return { to: `/topic/${payload.topic_id}?post=${payload.post_id || ''}`, label: t('notifications.view_post') };
    if (n.type === 'backup_failed') return { to: '/admin?tab=backups', label: t('notifications.view_backups') };
    if (n.type === 'dm' && payload.sender_uid) return { to: `/messages/${payload.sender_uid}`, label: t('notifications.view_messages') };
    return null;
  })();

  // Who caused it — and the card reads WHO → WHAT → WHERE, in that
  // order, like every other announcement on the forum ("Грей Ривер
  // ответил(а) Вам в теме Флуд"). The sender is resolved server-side at
  // read time (n.sender, the AuthorRef-shaped projection): the avatar
  // follows the account, the name prefers the as-posted payload name
  // (author_nickname is the mask name when posted under one). Two types
  // have no single human sender to headline: new_registration (the
  // newcomer is named in the body instead) and a GROUPED reaction
  // (several reactors share one card — their names stay in the body).
  const senderName = (
    payload?.author_nickname
    || payload?.voter_nickname
    || payload?.reactor_nickname
    || n.sender?.display_name
    || ''
  ).trim();
  const isGroupedReaction = n.type === 'post_reaction'
    && Array.isArray(payload?.reactions) && payload.reactions.length > 1;
  const sender = n.sender && senderName && !n.type.startsWith('economy_') && n.type !== 'achievement_unlocked' && n.type !== 'new_registration' && n.type !== 'scheduled_post_published' && n.type !== 'scheduled_post_failed' && n.type !== 'backup_failed' && !isGroupedReaction
    ? n.sender
    : null;

  // The sender identity atom (avatar + nickname, one indivisible unit —
  // author-meta.css), shown only when there is a sender; the nickname
  // links to their profile. Without one (legacy rows) the headline
  // simply starts from the action.
  const senderIdentity = sender ? (
    <span className="author-meta__identity notification-item__sender">
      <ForumAuthorAvatar
        author={sender}
        userId={sender.user_id}
        fallbackName={senderName}
        initialAvatar={sender.avatar_url}
        size={20}
        className="author-avatar__img author-meta__avatar notification-item__sender-avatar"
      />
      {sender.user_id ? (
        <Link
          to={`/profile/${sender.user_id}`}
          className="author-meta__name notification-item__sender-name notification-item__sender-link"
          onClick={() => !n.read && onMarkRead(null, n.id)}
        >
          {senderName}
        </Link>
      ) : (
        <span className="author-meta__name notification-item__sender-name">{senderName}</span>
      )}
    </span>
  ) : null;

  // "… in topic {topic}" — the WHERE tail shared by the post types. Its
  // verb is the neutral "in topic", NOT the reply verb: the reply verb
  // belongs to topic_reply's own action phrase, and reusing it here made
  // every other type read "quoted your post replied in topic …". The
  // topic stays a link (and still marks the card read).
  const topicTail = (postId) => (
    <span className="notification-item__action">
      {' '}{t('notifications.in_topic')}
      <Link
        to={`/topic/${payload.topic_id}?post=${postId || ''}`}
        className="notification-item__topic-link"
        onClick={() => !n.read && onMarkRead(null, n.id)}
      >
        {payload.topic_title}
      </Link>
    </span>
  );

  // Economy notices read as a sentence with the thing's name, never the
  // raw type (owner, 2026-12-29: "Arin economy_award"). Legacy payloads
  // without a title fall back to the plain sentence.
  const plainReason = String(payload?.reason || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const reasonTail = plainReason ? ` — ${plainReason}` : '';
  const economyText = (() => {
    if (!payload) return meta?.labelKey ? t(meta.labelKey) : n.type;
    const messageTail = payload.message ? ` — ${payload.message}` : '';
    switch (n.type) {
      case 'economy_award': {
        const title = resolveField(payload.award_title, lang);
        const base = title ? t('notifications.award_received', { title }) : t('notifications.award_received_plain');
        // Granted for a post: the «за пост в теме …» tail renders as
        // JSX with the topic link (awardPostTail below) and carries
        // the reason after it, so the sentence reads title → post →
        // reason instead of burying the post behind the reason.
        return payload.post_id ? base : base + reasonTail;
      }
      case 'achievement_unlocked': {
        const titles = (payload.items || []).map((item) => resolveField(item.title, lang)).filter(Boolean);
        if (titles.length === 1) return t('notifications.achievement_unlocked_text', { title: titles[0] });
        if (titles.length > 1) return t('notifications.achievements_unlocked_text', { titles: titles.join(', ') });
        return t('notifications.types.achievement_unlocked');
      }
      case 'economy_item_gift': {
        const title = resolveField(payload.item_name, lang);
        const qty = payload.quantity > 1 ? ` ×${payload.quantity}` : '';
        return (title ? t('notifications.item_received', { title }) : t('notifications.item_received_plain')) + qty + messageTail;
      }
      case 'economy_grant': {
        const amount = payload.amount > 0 ? `+${payload.amount}` : `${payload.amount ?? ''}`;
        return t('notifications.balance_changed_text', { amount }) + reasonTail;
      }
      case 'economy_gift': {
        const title = resolveField(payload.good_title, lang);
        return (title ? t('notifications.gift_received', { title }) : t('notifications.gift_received_plain')) + messageTail;
      }
      default:
        return '';
    }
  })();

  // «— за пост в теме «<тема>» #N» for a post-granted award (owner,
  // 2026-12-30). Legacy payloads carry only post_id (no topic), so
  // they say «за пост» unlinked rather than nothing.
  const awardPostTail = n.type === 'economy_award' && payload?.post_id ? (
    <>
      {' — '}
      {payload.topic_id && payload.topic_title ? (
        <>
          {t('notifications.award_for_post_in_topic')}{' '}
          <Link
            to={`/topic/${payload.topic_id}?post=${payload.post_id}`}
            className="notification-item__topic-link"
            onClick={() => !n.read && onMarkRead(null, n.id)}
          >
            {payload.topic_title}
          </Link>
          {payload.post_number ? ` #${payload.post_number}` : ''}
        </>
      ) : (
        t('notifications.award_for_post')
      )}
      {reasonTail}
    </>
  ) : null;

  // The badge's own picture replaces the generic medal on award and
  // achievement cards (owner, 2026-12-31). The server resolves it at
  // read time from the definition (per level for awards), so rows
  // written before the picture existed in the payload show it too.
  // No picture and no emoji icon — the generic type icon stays.
  const badgeItems = n.type === 'achievement_unlocked' && Array.isArray(payload?.items)
    ? payload.items
    : [];
  const badgeImage = n.type === 'economy_award'
    ? payload?.award_image_url
    : badgeItems[0]?.image_url;
  const badgeIcon = n.type === 'economy_award'
    ? payload?.award_icon
    : badgeItems[0]?.icon;
  const hasBadgeLook = Boolean(badgeImage || badgeIcon);

  return (
    <article
      key={n.id}
      id={`notification-${n.id}`}
      data-notification-id={n.id}
      data-notification-type={n.type}
      className={`notification-item ${!n.read ? 'is-unread' : 'is-read'}${isDeleting ? ' is-deleting' : ''}`}
    >
      <div className="notification-item__body">
        {/* Unread marker, pinned to the card's top-right corner in front
            of the delete button — it never travels with the headline's
            line wraps (it used to sit inline and drift under the text
            at narrow widths). */}
        {!n.read && (
          <span className="ui-badge ui-badge--inline notification-item__new-badge">
            {t('notifications.new_badge')}
          </span>
        )}
        <TooltipTrigger content={t('notifications.delete', 'Удалить')}><button
   type="button"
   className="ui-btn notification-item__delete-btn"
   onClick={(e) => onDelete(e, n.id)}
   aria-label={t('notifications.delete', 'Удалить')}>
          <X size={18} />
        </button></TooltipTrigger>
        <div className="notification-item__row">
          <div className="notification-item__icon-col">
            <div className={`notification-item__icon${hasBadgeLook ? ' notification-item__icon--badge' : ''}`}>
              {n.type === 'reputation_change' ? (
                payload?.value > 0 ? <TrendingUp size={18} className="notification-item__icon--trend-up" /> : <TrendingDown size={18} className="notification-item__icon--trend-down" />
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
                    className="notification-item__reaction-thumb"
                  />
                ) : payload?.reaction_emoji ? (
                  <span className="notification-item__reaction-emoji">{payload.reaction_emoji}</span>
                ) : (
                  <Smile size={18} />
                )
              ) : hasBadgeLook ? (
                badgeImage ? (
                  <img
                    src={resolveAvatarUrl(badgeImage)}
                    alt=""
                    className="notification-item__badge-thumb"
                  />
                ) : (
                  <span className="notification-item__badge-emoji">{badgeIcon}</span>
                )
              ) : (
                meta?.icon ?? <Bell size={18} />
              )}
            </div>
          </div>
          <div className="notification-item__content">
            <div className="notification-item__head">
                {/* WHO → WHAT → WHERE. The sender identity (avatar +
                    linked nickname) leads when the event has one; the
                    action phrase follows; the topic link closes the
                    sentence. Types without a single sender (grouped
                    reactions, new registrations, legacy rows) start
                    from the action alone. */}
                <span className="notification-item__summary">
                  {senderIdentity}
                  {n.type === 'topic_reply' ? (
                    <>
                      <span className="notification-item__action">{t('notifications.answered', 'ответил(а) Вам')}</span>
                      {payload?.topic_title ? topicTail(payload.post_id || payload.first_post_id) : null}
                    </>
                  ) : (n.type === 'post_quoted' || n.type === 'post_mentioned' || n.type === 'POST_MENTIONED' || n.type === 'post_hide_addressed') ? (
                    (() => {
                      const verbKey = n.type === 'post_quoted'
                        ? 'quoted_your_post'
                        : n.type === 'post_hide_addressed'
                          ? 'shared_hidden'
                          : 'mentioned_you';
                      return (
                        <>
                          <span className="notification-item__action">{t(`notifications.${verbKey}`)}</span>
                          {payload?.topic_title ? topicTail(payload.post_id) : null}
                        </>
                      );
                    })()
                  ) : n.type === 'reputation_change' ? (
                    <>
                      <span className="notification-item__action">{t(payload.value > 0 ? 'notifications.reputation_increased_head' : 'notifications.reputation_decreased_head')}</span>
                      {payload?.topic_title ? topicTail(payload.post_id) : null}
                    </>
                  ) : n.type === 'post_reaction' ? (
                    <>
                      <span className="notification-item__action">{t('notifications.reacted_head')}</span>
                      {payload?.topic_title ? topicTail(payload.post_id) : null}
                    </>
                  ) : (n.type === 'post_approved' || n.type === 'post_rejected') ? (
                    <>
                      <span className="notification-item__action">{t(meta.labelKey)}</span>
                      {payload?.topic_title ? topicTail(payload.post_id) : null}
                    </>
                  ) : ['economy_award', 'achievement_unlocked', 'economy_item_gift', 'economy_grant', 'economy_gift'].includes(n.type) ? (
                    <span className="notification-item__action">{economyText}{awardPostTail}</span>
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
                              className="notification-item__topic-link"
                              onClick={() => !n.read && onMarkRead(null, n.id)}
                            >
                              {payload?.sender_nickname || payload.sender_uid}
                            </Link>
                          ) : (
                            <span>{payload?.sender_nickname || typeLabel}</span>
                          )}
                          {preview && (
                            <span className="notification-item__dm-preview">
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
            </div>

            {n.type === 'new_registration' && payload && (
              <div>
                <div className="notification-item__reg-line">
                  <span className="notification-item__reg-nickname">{payload.nickname}</span>
                  {isRootAdmin && payload.email && (
                    <span className="notification-item__reg-email">{payload.email}</span>
                  )}
                </div>
                {payload.admin_message && (
                  <div
                    className="notification-item__preview-box">
                    {payload.admin_message}
                  </div>
                )}
              </div>
            )}
            {(n.type === 'scheduled_post_published' || n.type === 'scheduled_post_failed') && payload && (
              <div>
                <div className="notification-item__text">
                  {n.type === 'scheduled_post_published'
                    ? t(payload.pending ? 'notifications.scheduled_pending_text' : 'notifications.scheduled_published_text', { topic: payload.topic_title || '' })
                    : t('notifications.scheduled_failed_text', {
                      topic: payload.topic_title || '',
                      reason: t(scheduledReasonKey(payload.reason)),
                    })}
                </div>
              </div>
            )}
            {n.type === 'role_change' && payload && (
              <div>
                <div className="notification-item__text">
                  {renderHighlighted(t('notifications.role_changed_to', { role: '|||ROLE|||' }), '|||ROLE|||', payload.new_role_name || payload.new_role)}
                </div>
              </div>
            )}
            {n.type === 'reputation_change' && payload?.comment && (
              <div
                className="notification-item__preview-box">
                {payload.comment}
              </div>
            )}
            {n.type === 'post_reaction' && payload && (
              <div>
                {/* Grouped reaction: the reactors are named in the body;
                    a single reactor is already the headline sender. */}
                {isGroupedReaction && (
                  <div className="notification-item__text">
                    {renderHighlighted(
                      t('notifications.reacted_to_post', { user: '|||USER|||' }),
                      '|||USER|||',
                      payload.reactor_nickname || t('post_voters.user')
                    )}
                  </div>
                )}
                {Array.isArray(payload.reactions) && payload.reactions.length > 1 && (
                  <div className="notification-item__reaction-strip">
                    {payload.reactions.map((r, i) => (
                      r?.reaction_image_url ? (
                        <img
                          key={r.reaction_key || i}
                          src={resolveReactionUrl(r.reaction_image_url)}
                          alt={r.reaction_key || 'reaction'}
                          className="notification-item__reaction-thumb"
                        />
                      ) : r?.reaction_emoji ? (
                        <span key={r.reaction_key || i} className="notification-item__reaction-emoji">
                          {r.reaction_emoji}
                        </span>
                      ) : null
                    ))}
                  </div>
                )}
              </div>
            )}
            {/* Several achievements in one notice: every badge shows,
                like the grouped-reaction strip. A single one already
                fills the icon slot. */}
            {badgeItems.length > 1 && (
              <div className="notification-item__badge-strip">
                {badgeItems.map((item, i) => (
                  item?.image_url ? (
                    <img
                      key={item.def_id || i}
                      src={resolveAvatarUrl(item.image_url)}
                      alt=""
                      className="notification-item__badge-strip-thumb"
                    />
                  ) : item?.icon ? (
                    <span key={item.def_id || i} className="notification-item__badge-strip-emoji">
                      {item.icon}
                    </span>
                  ) : null
                ))}
              </div>
            )}
            <div className="notification-item__meta">
              <span className="notification-item__time">
                <Clock size={12} />
                <Timestamp date={n.created_at} />
              </span>
            </div>

            {(footerLink || !n.read) && (
              <footer className="notification-item__footer">
                {footerLink && (
                  <Link
                    to={footerLink.to}
                    className="notification-item__view-link"
                    onClick={markRead}
                  >
                    {footerLink.label}
                  </Link>
                )}

                {!n.read && (
                  <button
                    type="button"
                    className="ui-btn ui-btn--link notification-item__mark-btn"
                    onClick={(e) => onMarkRead(e, n.id)}
                  >
                    <CheckCheck size={14} />
                    <span>{t('notifications.mark_as_read')}</span>
                  </button>
                )}
              </footer>
            )}
          </div>
        </div>

        <div className="notification-item__index-corner">#{globalIndex}</div>
      </div>
    </article>
  );
};

export default NotificationItem;

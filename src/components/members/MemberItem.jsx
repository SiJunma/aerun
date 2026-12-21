import React from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Clock, MessageCircle } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useDesign } from '../../contexts/DesignProvider';
import { identityAvatar } from '../../utils/identity';
import ForumRoleBadge from '../common/ForumRoleBadge';
import CurrencyAmount from '../common/CurrencyAmount';
import { useAuth } from '../../contexts/AuthProvider';

// MemberItem — one member entry/card (M1 extraction from MembersPage).
// The SAME article serves both presentations: `data-view` on the page
// root restyles the same nodes, so this component never branches on the
// view. All data arrives by props in the `toMembersRow` shape; the
// helpers (dates, presence, DM gate) are computed by the page and
// passed in — this component touches no network and reads no page state.
const MemberItem = ({ user: u, online, lastSeenMs, showGamePosts, showReputation, canMessage, formatDate, formatLastSeen, formatNumber }) => {
  const { t, lang } = useI18n();
  const { settings } = useAuth();
  const { resolvedDesign } = useDesign();
  const joined = u.created_at || u.registered_at || u.joined_at;
  const lastSeen = lastSeenMs;

  const getRoleBadge = (member) => (
    <ForumRoleBadge
      roleId={member.role}
      status={member.status}
      userEmail={member.email}
    />
  );

  return (
    <article
      key={u.id}
      id={`member-${u.id}`}
      className={`ui-card member-item${online ? ' is-online' : ''}`}
      data-user-id={u.id}
      data-group-id={u.role || ''}
    >
      <div className="member-user">
        <div className="member-avatar-wrap">
          <img
            className="ui-avatar member-avatar"
            src={identityAvatar({
              name: u.nickname || '',
              avatar: u.avatar_url,
              customPlaceholder: resolvedDesign?.placeholderNoAvatar,
              size: 40,
            })}
            width={40}
            height={40}
            loading="lazy"
            decoding="async"
            alt={u.nickname || ''}
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.target.onerror = null;
              e.target.src = identityAvatar({
                name: u.nickname || '',
                avatar: '',
                customPlaceholder: resolvedDesign?.placeholderNoAvatar,
                size: 40,
              });
            }}
          />
          {online && (
            <span
              className="member-online-indicator"
              role="img"
              aria-label={t('forum.online_now')}
            />
          )}
        </div>
        <div className="member-identity">
          <Link to={`/profile/${u.id}`} className="member-name">
            {u.nickname || 'User'}
          </Link>
          {u.status_line && (
            <span className="member-title">{u.status_line}</span>
          )}
        </div>
      </div>

      <div className="member-stats">
        <div className="member-stat member-posts">
          <span className="member-stat__value">{formatNumber(u.post_count)}</span>
          <span className="member-stat__label">{t('forum.posts')}</span>
        </div>
        {showGamePosts && (
          <div className="member-stat member-game-posts">
            <span className="member-stat__value">{formatNumber(u.game_post_count)}</span>
            <span className="member-stat__label">{t('forum.game_posts_count')}</span>
          </div>
        )}
        <div className="member-stat member-topics">
          <span className="member-stat__value">{formatNumber(u.topics_count)}</span>
          <span className="member-stat__label">{t('forum.topics_count')}</span>
        </div>
        {showReputation && (
          <div className="member-stat member-reputation">
            <span className="member-stat__value">{formatNumber(u.reputation)}</span>
            <span className="member-stat__label">{t('forum.rep')}</span>
          </div>
        )}
        {/* Economy: the server sends economy_balance only when the
            members surface is on AND this reader may see it; the
            client gate keeps the row economy-only regardless. */}
        {settings?.enableEconomy && u.economy_balance !== undefined && (
          <div className="member-stat member-economy" data-economy-balance="">
            <span className="member-stat__value">
              <CurrencyAmount amount={u.economy_balance} currency={settings?.economyCurrency} lang={lang} />
            </span>
            <span className="member-stat__label">{t('economy.balance_label')}</span>
          </div>
        )}
      </div>
        <div className="member-meta-rows">
          <div className="member-meta-row">
            <span className="member-meta-row__label">{t('forum.role')}</span>
            <span className="member-meta-row__value">{getRoleBadge(u)}</span>
          </div>
          <div className="member-meta-row member-meta-row--date">
            <span className="member-meta-row__label">{t('forum.joined')}</span>
            <span className="member-meta-row__value">{formatDate(joined)}</span>
          </div>
          <div className="member-meta-row member-meta-row--date">
            <span className="member-meta-row__label">{t('forum.last_seen')}</span>
            <span className={`member-meta-row__value${online ? ' is-online' : ''}`}>
              {online ? t('forum.online_now') : formatLastSeen(lastSeen)}
            </span>
          </div>
        </div>

        <div className="member-dates">
          <div className="member-registered">
            <span className="member-date__label">{t('forum.joined')}</span>
            <span className="member-date__value">
              <Calendar size={14} aria-hidden="true" />
              <span>{formatDate(joined)}</span>
            </span>
          </div>
          <div className={`member-last-visit${online ? ' is-online' : ''}`}>
            <span className="member-date__label">{t('forum.last_seen')}</span>
            <span className="member-date__value">
              <Clock size={14} aria-hidden="true" />
              <span>{online ? t('forum.online_now') : formatLastSeen(lastSeen)}</span>
            </span>
          </div>
        </div>

        {/* LIST header row, right corner (owner mockup 2026-12-10): the
            stats moved to their own full-width tile row below, so the
            badge no longer competes with them for one row's width. In
            CARDS this node is hidden — the card's meta rows carry it. */}
        <div className="member-role">{getRoleBadge(u)}</div>

        {/* Phone header divider: its own full-width grid row, so the
            grid's column-gap cannot punch a hole in the rule. */}
        <div className="member-divider" aria-hidden="true" />

        <div className="member-actions">
          <Link to={`/profile/${u.id}`} className="ui-btn ui-btn--outlined">
            {t('profile.view_profile')}
          </Link>
          {canMessage && (
            <Link to={`/messages/${u.id}`} className="ui-btn ui-btn--primary">
              <MessageCircle size={16} aria-hidden="true" />
              <span>{t('profile.message_btn')}</span>
            </Link>
          )}
        </div>
    </article>
  );
};

export default MemberItem;

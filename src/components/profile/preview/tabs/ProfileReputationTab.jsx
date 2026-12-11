import React from 'react';
import { Link } from 'react-router-dom';
import { Lock, TrendingUp, MessageSquare, User, Settings, Trash2 } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import ForumEmptyState from '../../../common/ForumEmptyState';
import ForumPagination from '../../../common/ForumPagination';
import Skeleton from '../../../common/Skeleton';
import Timestamp from '../../../common/Timestamp';
import Tooltip from '../../../common/Tooltip';
import useChartTooltip from '../../../../hooks/useChartTooltip';

/**
 * ProfileReputationTab — CSS Grid reputation history with `?log=` deep-link
 * highlight, privacy gating, voter comment edit/delete, and optional moderation controls.
 */
const ProfileReputationTab = ({
  uid,
  viewedProfile,
  repLogs,
  totalRepLogs,
  currentPageRep,
  setCurrentPageRep,
  loadingRepLogs,
  repPerPage,
  highlightLogId,
  editingLogId,
  setEditingLogId,
  editLogComment,
  setEditLogComment,
  savingLogComment,
  onUpdateLogComment,
  onDeleteLogComment,
  onDeleteRepLog,
  moderationMode = false,
}) => {
  const { t } = useI18n();
  const { profile, hasPermission, PERMISSIONS } = useAuth();
  // Shared tooltip for the vote-type icon (hover on desktop, tap on touch).
  const { tooltip: typeTooltip, show: showTypeTooltip, showHover: showTypeTooltipHover, hide: hideTypeTooltip } = useChartTooltip();

  const isGuest = !profile?.uid;
  const canOverride = hasPermission(PERMISSIONS.DELETE_OTHERS_REPUTATION)
    || hasPermission(PERMISSIONS.ADMIN_ACCESS);

  const canDeleteRepLog = (log) => {
    if (!log) return false;
    if (log.voter_id === profile?.uid) {
      return hasPermission(PERMISSIONS.DELETE_SELF_REPUTATION)
        || hasPermission(PERMISSIONS.DELETE_OTHERS_REPUTATION);
    }
    return hasPermission(PERMISSIONS.DELETE_OTHERS_REPUTATION);
  };

  // Comment edit/delete mirror the SERVER's ownership rule
  // (editReputationHandler / deleteReputationHandler in reputation.go):
  // `_self_` requires the entry to be yours (voter_id === you), `_others_`
  // covers somebody else's entry wherever it sits — including on YOUR OWN
  // profile. Gating these buttons on authorship alone hid them on your own
  // profile even when the role held the `_others_` keys, which is exactly
  // where a staff member needs them most.
  const canEditRepComment = (log) => {
    if (!log || !profile?.uid) return false;
    if (log.voter_id === profile.uid) {
      return hasPermission(PERMISSIONS.EDIT_SELF_REPUTATION)
        || hasPermission(PERMISSIONS.EDIT_OTHERS_REPUTATION);
    }
    return hasPermission(PERMISSIONS.EDIT_OTHERS_REPUTATION);
  };

  const canDeleteRepComment = (log) => {
    if (!log || !profile?.uid) return false;
    if (log.voter_id === profile.uid) {
      return hasPermission(PERMISSIONS.DELETE_SELF_REPUTATION)
        || hasPermission(PERMISSIONS.DELETE_OTHERS_REPUTATION);
    }
    return hasPermission(PERMISSIONS.DELETE_OTHERS_REPUTATION);
  };

  const historyHidden = viewedProfile?.settings?.rep_show_history === false
    && profile?.uid !== uid
    && !canOverride;
  const commentsHidden = isGuest
    || (viewedProfile?.settings?.rep_show_comments === false && profile?.uid !== uid && !canOverride);
  const historyAdminBypass = !isGuest
    && viewedProfile?.settings?.rep_show_history === false
    && profile?.uid !== uid
    && canOverride;
  const commentsAdminBypass = !isGuest
    && viewedProfile?.settings?.rep_show_comments === false
    && profile?.uid !== uid
    && canOverride;

  const totalPagesRep = Math.ceil(totalRepLogs / repPerPage);
  const visibleRepLogs = historyHidden
    ? repLogs.filter((l) => l.voter_id === profile?.uid)
    : repLogs;

  const hasAnyDeleteCol = visibleRepLogs.some(canDeleteRepLog)
    && (moderationMode || hasPermission(PERMISSIONS.DELETE_OTHERS_REPUTATION) || hasPermission(PERMISSIONS.DELETE_SELF_REPUTATION));

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">
          {moderationMode ? t('profile.nav.moderation_reputation') : t('profile.tab_reputation')}
        </h2>
      </header>

      {historyHidden && visibleRepLogs.length === 0 ? (
        <div className="profile-empty-wrap">
          <ForumEmptyState
            icon={Lock}
            title={t('profile.rep_history_hidden', 'История репутации скрыта')}
          />
        </div>
      ) : loadingRepLogs ? (
        <div className="profile-skeleton-wrap">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="profile-skeleton-row">
              <Skeleton width="60%" height="1.5rem" />
              <Skeleton width="40%" height="0.8rem" />
            </div>
          ))}
        </div>
      ) : visibleRepLogs.length === 0 ? (
        <div className="profile-empty-wrap">
          <ForumEmptyState
            icon={TrendingUp}
            title={t('profile.no_rep_logs', 'Записей о репутации нет.')}
          />
        </div>
      ) : (
        <div className="profile-rep-grid">
          {totalPagesRep > 1 && (
            <div className="profile-rep-pagination">
              <ForumPagination
                currentPage={currentPageRep}
                totalPages={totalPagesRep}
                onPageChange={setCurrentPageRep}
              />
            </div>
          )}

          {historyAdminBypass && (
            <div className="profile-rep-admin-note">
              <Lock size={14} aria-hidden="true" />
              <span>{t('profile.rep_history_admin_note')}</span>
            </div>
          )}

          <div className={`profile-rep-head ${hasAnyDeleteCol ? 'profile-rep-head--actions' : ''}`}>
            <span>{t('profile.rep_date')}</span>
            <span className="profile-rep-cell--center" title={t('profile.vote_type')}>
              {t('profile.reputation_type_col')}
            </span>
            <span>{t('profile.rep_from')}</span>
            <span>{t('profile.rep_comment')}</span>
            {hasAnyDeleteCol && <span />}
          </div>

          {visibleRepLogs.map((log) => {
            const isAllowed = log.isAllowed !== false;
            const rowDeletable = canDeleteRepLog(log);
            const isPostVote = Boolean(log.post_id || log.topic_id);
            const voteTooltip = isPostVote
              ? (isAllowed && log.topic_title
                ? `${t('profile.post_vote')}: ${log.topic_title}${log.post_number ? `, #${log.post_number}` : ''}`
                : `${t('profile.post_vote')}${!isAllowed ? ` (${t('forum.private_topic')})` : ''}`)
              : t('profile.profile_vote');

            return (
              <article
                key={log.id}
                id={`rep-log-${log.id}`}
                className={`profile-rep-row ${hasAnyDeleteCol ? 'profile-rep-row--actions' : ''} ${
                  highlightLogId === log.id ? 'is-highlighted' : ''
                }`}
              >
                <div className="profile-rep-cell profile-rep-cell--date">
                  <span className="profile-rep-mobile-label">{t('profile.rep_date')}:</span>
                  {log.created_at ? <Timestamp date={log.created_at} /> : '...'}
                </div>

                <div className="profile-rep-cell profile-rep-cell--center">
                  <span className="profile-rep-mobile-label">{t('profile.reputation_type_col')}:</span>
                  {/* The post link used to ride on the "+1" value badge;
                      the vote value now reads off the comment wrapper's
                      colour, so the link moved onto the type icon it
                      belongs to. No link when the post is unreachable
                      (private topic): the icon stays a plain marker. The
                      shared Tooltip (hover/tap) replaces the old native
                      `title` on this cell. */}
                  {isPostVote && log.topic_id && isAllowed ? (
                    <Link
                      to={`/topic/${log.topic_id}${log.post_id ? `?post=${log.post_id}` : ''}`}
                      className="profile-rep-type-link"
                      aria-label={voteTooltip}
                      onClick={(e) => showTypeTooltip(e, voteTooltip)}
                      onMouseEnter={(e) => showTypeTooltipHover(e, voteTooltip)}
                      onMouseLeave={hideTypeTooltip}
                    >
                      <MessageSquare size={16} aria-hidden="true" />
                    </Link>
                  ) : (
                    <span
                      className="profile-rep-type-icon"
                      aria-label={voteTooltip}
                      role="img"
                      tabIndex={0}
                      onClick={(e) => showTypeTooltip(e, voteTooltip)}
                      onMouseEnter={(e) => showTypeTooltipHover(e, voteTooltip)}
                      onMouseLeave={hideTypeTooltip}
                      onFocus={(e) => showTypeTooltipHover(e, voteTooltip)}
                      onBlur={hideTypeTooltip}
                    >
                      {isPostVote ? <MessageSquare size={16} aria-hidden="true" /> : <User size={16} aria-hidden="true" />}
                    </span>
                  )}
                  {/* Mobile-only: the icon above is meaningless without its
                      tooltip, so phones read the same words as text (topic
                      title + post number, or "Profile"). Hidden on wide
                      screens by CSS. For a reachable post vote this text
                      is the link itself; the icon link above is hidden on
                      phones. */}
                  {isPostVote && log.topic_id && isAllowed ? (
                    <Link
                      to={`/topic/${log.topic_id}${log.post_id ? `?post=${log.post_id}` : ''}`}
                      className="profile-rep-type-text profile-rep-type-text--link"
                    >
                      {voteTooltip}
                    </Link>
                  ) : (
                    <span className="profile-rep-type-text">{voteTooltip}</span>
                  )}
                </div>

                <div className="profile-rep-cell">
                  <span className="profile-rep-mobile-label">{t('profile.rep_from')}:</span>
                  {log.voter_id ? (
                    <Link to={`/profile/${log.voter_id}`} className="profile-rep-voter-link">
                      {log.voter_nickname || 'User'}
                    </Link>
                  ) : (
                    <span className="ui-muted">{log.voter_nickname || t('profile.anonymous')}</span>
                  )}
                </div>

                <div className="profile-rep-cell profile-rep-cell--comment">
                  <span className="profile-rep-mobile-label">{t('profile.rep_comment')}:</span>
                  {isGuest ? (
                    <span className="ui-muted">{t('profile.rep_comments_guest_hidden')}</span>
                  ) : (commentsHidden && log.voter_id !== profile?.uid) ? (
                    <span className="ui-muted">{t('profile.rep_comments_hidden')}</span>
                  ) : editingLogId === log.id ? (
                    <div className="profile-rep-comment-edit">
                      <textarea
                        rows={2}
                        className="ui-form__textarea profile-textarea--compact"
                        value={editLogComment}
                        onChange={(e) => setEditLogComment(e.target.value)}
                        placeholder={t('profile.your_comment_placeholder')}
                      />
                      <div className="ui-actions">
                        <button
                          type="button"
                          className="ui-btn ui-btn--secondary ui-btn--sm"
                          onClick={() => setEditingLogId(null)}
                          disabled={savingLogComment}
                        >
                          {t('common.cancel')}
                        </button>
                        <button
                          type="button"
                          className="ui-btn ui-btn--primary ui-btn--sm"
                          onClick={() => onUpdateLogComment(log.id)}
                          disabled={savingLogComment}
                        >
                          {savingLogComment ? t('common.loading') : t('common.save')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    // The comment wrapper carries the vote now: its colour
                    // is the old "+1" badge (success = positive vote,
                    // danger = negative), and its icon buttons edit/delete
                    // the comment itself. No comment, no wrapper — the bare
                    // vote ("+1"/"-1") in the same sign colour, no fill.
                    !log.comment ? (
                      <span className={`profile-rep-vote-text ${
                        log.value > 0 ? 'profile-rep-vote-text--pos' : 'profile-rep-vote-text--neg'
                      }`}>
                        {log.value > 0 ? `+${log.value}` : log.value}
                      </span>
                    ) : (
                    <div className={`profile-rep-comment-wrap ${
                      log.value > 0 ? 'profile-rep-comment-wrap--pos' : 'profile-rep-comment-wrap--neg'
                    }`}>
                      <span className="profile-rep-comment-text">
                        {commentsAdminBypass && log.comment && <Lock size={12} aria-hidden="true" />}{' '}
                        {log.comment}
                      </span>
                      {(canEditRepComment(log) || canDeleteRepComment(log)) && (
                        <div className="ui-actions profile-rep-comment-actions">
                          {canEditRepComment(log) && (
                            <button
                              type="button"
                              className="ui-btn ui-btn--ghost ui-btn--icon"
                              onClick={() => {
                                setEditLogComment(log.comment || '');
                                setEditingLogId(log.id);
                              }}
                              title={t('profile.edit_comment')}
                              aria-label={t('profile.edit_comment')}
                            >
                              <Settings size={14} />
                            </button>
                          )}
                          {log.comment && canDeleteRepComment(log) && (
                            <button
                              type="button"
                              className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--icon"
                              onClick={() => onDeleteLogComment(log)}
                              title={t('profile.delete_comment')}
                              aria-label={t('profile.delete_comment')}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    )
                  )}
                </div>

                {hasAnyDeleteCol && (
                  <div className="profile-rep-cell profile-rep-cell--end profile-rep-cell--delete">
                    {rowDeletable && (
                      <button
                        type="button"
                        className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--icon"
                        title={t('profile.rep_delete')}
                        aria-label={t('profile.rep_delete')}
                        onClick={() => onDeleteRepLog(log)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {typeTooltip && (
            <Tooltip anchorEl={typeTooltip.el} onClose={hideTypeTooltip}>
              {typeTooltip.text}
            </Tooltip>
          )}

          {totalPagesRep > 1 && (
            <div className="profile-rep-pagination profile-rep-pagination--bottom">
              <ForumPagination
                currentPage={currentPageRep}
                totalPages={totalPagesRep}
                onPageChange={setCurrentPageRep}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default ProfileReputationTab;

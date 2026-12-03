import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Heart, ThumbsDown, User as UserIcon, RefreshCw, Award, Smile } from 'lucide-react';
import Button from './Button';
import ForumModal from './ForumModal';
import Timestamp from './Timestamp';
import { fetchPostVoters } from '../../api/reputation';
import { fetchPostReactions, resolveReactionUrl } from '../../api/reactions';
import { resolveAvatarUrl } from '../../api/avatars';
import { useI18n } from '../../contexts/I18nProvider';
import { useReactions } from '../../contexts/ReactionsProvider';
import ForumSpinner from './ForumSpinner';

/**
 * PostVotersModal
 * Displays reputation votes and Discord-style post reactions for a specific post.
 */
const PostVotersModal = ({
  show,
  onHide,
  postId,
  postNumber,
  initialTab = null,
  hasReputationActivity = true,
  hasReactions = false,
  enableReactions = true,
  initialReactionKey = null,
}) => {
  const { t, lang } = useI18n();
  const { reactionsEnabled: ctxReactionsEnabled = true } = useReactions() || {};
  const reactionsFeatureEnabled = enableReactions && ctxReactionsEnabled;
  const effectiveHasReactions = reactionsFeatureEnabled && hasReactions;

  const resolvedDefaultTab = useMemo(() => {
    if (reactionsFeatureEnabled && initialTab === 'reactions' && (effectiveHasReactions || !hasReputationActivity)) {
      return 'reactions';
    }
    if (initialTab === 'reputation' && hasReputationActivity) {
      return 'reputation';
    }
    if (hasReputationActivity) return 'reputation';
    if (effectiveHasReactions) return 'reactions';
    return 'reputation';
  }, [reactionsFeatureEnabled, initialTab, hasReputationActivity, effectiveHasReactions]);

  const [activeTab, setActiveTab] = useState(resolvedDefaultTab);

  const [voters, setVoters] = useState([]);
  const [votersLoading, setVotersLoading] = useState(false);
  const [votersError, setVotersError] = useState(null);
  const [votersLoaded, setVotersLoaded] = useState(false);

  const [reactionGroups, setReactionGroups] = useState([]);
  const [reactionsLoading, setReactionsLoading] = useState(false);
  const [reactionsError, setReactionsError] = useState(null);
  const [reactionsLoaded, setReactionsLoaded] = useState(false);
  const [selectedReactionKey, setSelectedReactionKey] = useState(initialReactionKey);

  useEffect(() => {
    if (show) {
      setActiveTab(resolvedDefaultTab);
      setSelectedReactionKey(initialReactionKey);
    } else {
      setVoters([]);
      setVotersError(null);
      setVotersLoaded(false);
      setReactionGroups([]);
      setReactionsError(null);
      setReactionsLoaded(false);
      setSelectedReactionKey(null);
    }
  }, [show, postId, resolvedDefaultTab, initialReactionKey]);

  const loadVoters = useCallback(async () => {
    if (!postId) return;
    setVotersLoading(true);
    setVotersError(null);
    try {
      const data = await fetchPostVoters(postId, 50);
      setVoters(data?.voters || []);
      setVotersLoaded(true);
    } catch (err) {
      console.error('[PostVotersModal] Failed to load voters:', err);
      setVotersError(t('post_voters.load_error'));
    } finally {
      setVotersLoading(false);
    }
  }, [postId, t]);

  const loadReactions = useCallback(async () => {
    if (!postId) return;
    setReactionsLoading(true);
    setReactionsError(null);
    try {
      const data = await fetchPostReactions(postId);
      const groups = data?.reactions || [];
      setReactionGroups(groups);
      setReactionsLoaded(true);
      setSelectedReactionKey((prev) => {
        if (prev && groups.some((g) => g.key === prev)) return prev;
        return groups[0]?.key || null;
      });
    } catch (err) {
      console.error('[PostVotersModal] Failed to load reactions:', err);
      setReactionsError(t('post_voters.reactions_load_error'));
    } finally {
      setReactionsLoading(false);
    }
  }, [postId, t]);

  useEffect(() => {
    if (!show || !postId) return;
    if (activeTab === 'reputation' && !votersLoaded && !votersLoading && hasReputationActivity) {
      loadVoters();
    }
    if (reactionsFeatureEnabled && activeTab === 'reactions' && !reactionsLoaded && !reactionsLoading) {
      loadReactions();
    }
  }, [
    show,
    postId,
    activeTab,
    votersLoaded,
    votersLoading,
    reactionsFeatureEnabled,
    reactionsLoaded,
    reactionsLoading,
    hasReputationActivity,
    loadVoters,
    loadReactions,
  ]);

  const activeReactionGroup = useMemo(() => {
    if (reactionGroups.length === 0) return null;
    return reactionGroups.find((g) => g.key === selectedReactionKey) || reactionGroups[0];
  }, [reactionGroups, selectedReactionKey]);

  const showBothTabs = hasReputationActivity && effectiveHasReactions;
  const modalTitle = t('post_voters.title', { postNumber: postNumber || '' });

  return (
    <ForumModal
      show={show}
      onHide={onHide}
      title={modalTitle}
      className="post-voters-modal"
      size="md"
    >
      {showBothTabs && (
        <div className="post-voters-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'reputation'}
            className={`post-voters-tab ${activeTab === 'reputation' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('reputation')}
          >
            <Award size={15} />
            <span>{t('post_voters.tab_reputation')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'reactions'}
            className={`post-voters-tab ${activeTab === 'reactions' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('reactions')}
          >
            <Smile size={15} />
            <span>{t('post_voters.tab_reactions')}</span>
          </button>
        </div>
      )}

      {activeTab === 'reputation' && (
        <div className="post-voters-scroll">
          {votersLoading && (
            <div className="post-voters-state">
              <ForumSpinner size="sm" />
              <span className="post-voters-state__text">{t('post_voters.loading')}</span>
            </div>
          )}

          {!votersLoading && votersError && (
            <div className="post-voters-state">
              <div className="post-voters-state__error">{votersError}</div>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw size={14} />}
                onClick={loadVoters}
              >
                {t('post_voters.retry')}
              </Button>
            </div>
          )}

          {!votersLoading && !votersError && voters.length === 0 && (
            <div className="post-voters-state">
              <span className="post-voters-state__text">{t('post_voters.none')}</span>
            </div>
          )}

          {!votersLoading && !votersError && voters.length > 0 && (
            <div className="post-voters-list">
              {voters.map((voter, idx) => {
                const isPositive = (voter.value ?? 1) > 0;
                const hasAvatar = !!voter.avatar_url;
                const voterName = voter.voter_nickname || t('post_voters.user');

                return (
                  <div key={voter.log_id || voter.id || `voter-${idx}`} className="post-voter-card">
                    <div className="post-voter-row">
                      <div className="post-voter-avatar-wrapper">
                        {hasAvatar ? (
                          <img
                            src={resolveAvatarUrl(voter.avatar_url)}
                            alt={voterName}
                            className="post-voter-avatar"
                          />
                        ) : (
                          <div className="post-voter-avatar-placeholder">
                            <UserIcon size={20} className="post-voter-avatar-icon" />
                          </div>
                        )}

                        <div className={`post-voter-avatar-badge ${isPositive ? 'positive' : 'negative'}`}>
                          {isPositive ? (
                            <Heart size={10} className="post-voter-badge-heart" fill="currentColor" />
                          ) : (
                            <ThumbsDown size={10} className="post-voter-badge-minus" />
                          )}
                        </div>
                      </div>

                      <div className="post-voter-meta">
                        {voter.voter_id ? (
                          <Link
                            to={`/profile/${voter.voter_id}`}
                            className="post-voter-name"
                            onClick={onHide}
                          >
                            {voterName}
                          </Link>
                        ) : (
                          <span className="post-voter-name post-voter-name--anonymous">
                            {t('post_voters.anonymous')}
                          </span>
                        )}

                        <Timestamp date={voter.created_at} className="post-voter-date" />
                      </div>
                    </div>

                    {voter.comment && voter.comment.trim() && (
                      <>
                        <div className="post-voter-divider" />
                        <div className="post-voter-comment topic-text-pre-wrap">
                          {voter.comment}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'reactions' && reactionsFeatureEnabled && (
        <div className="post-reactions-modal-body">
          {reactionsLoading && (
            <div className="post-voters-state">
              <ForumSpinner size="sm" />
              <span className="post-voters-state__text">{t('common.loading')}</span>
            </div>
          )}

          {!reactionsLoading && reactionsError && (
            <div className="post-voters-state">
              <div className="post-voters-state__error">{reactionsError}</div>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw size={14} />}
                onClick={loadReactions}
              >
                {t('post_voters.retry')}
              </Button>
            </div>
          )}

          {!reactionsLoading && !reactionsError && reactionGroups.length === 0 && (
            <div className="post-voters-state">
              <span className="post-voters-state__text">{t('post_voters.reactions_none')}</span>
            </div>
          )}

          {!reactionsLoading && !reactionsError && reactionGroups.length > 0 && (
            <div className="post-reactions-split">
              <div className="post-reactions-sidebar" role="tablist">
                {reactionGroups.map((grp) => {
                  const isActive = activeReactionGroup?.key === grp.key;
                  const imgUrl = resolveReactionUrl(grp.image_url);
                  const label = grp.label?.[lang] || grp.label?.en || grp.label?.ru || grp.key;
                  return (
                    <button
                      key={grp.key}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      title={label}
                      className={`post-reactions-chip ${isActive ? 'is-active' : ''}`}
                      onClick={() => setSelectedReactionKey(grp.key)}
                    >
                      {imgUrl ? (
                        <img src={imgUrl} alt={label} className="post-reactions-chip__img" />
                      ) : (
                        <span className="post-reactions-chip__emoji">{grp.emoji || grp.key}</span>
                      )}
                      <span className="post-reactions-chip__count">{grp.count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="post-reactions-users">
                {(activeReactionGroup?.users || []).map((u, idx) => {
                  const hasAvatar = !!u.avatar_url;
                  const nickname = u.nickname || t('post_voters.user');
                  return (
                    <div key={`${u.id || 'user'}-${idx}`} className="post-reaction-user-row">
                      {hasAvatar ? (
                        <img
                          src={resolveAvatarUrl(u.avatar_url)}
                          alt={nickname}
                          className="post-reaction-user-avatar"
                        />
                      ) : (
                        <div className="post-reaction-user-avatar-placeholder">
                          <UserIcon size={16} className="post-voter-avatar-icon" />
                        </div>
                      )}

                      <div className="post-reaction-user-info">
                        {u.id ? (
                          <Link
                            to={`/profile/${u.id}`}
                            className="post-voter-name"
                            onClick={onHide}
                          >
                            {nickname}
                          </Link>
                        ) : (
                          <span className="post-voter-name">{nickname}</span>
                        )}
                        <Timestamp date={u.created_at} className="post-voter-date" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </ForumModal>
  );
};

export default PostVotersModal;

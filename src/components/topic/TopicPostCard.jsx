import React, { useState, useRef, useEffect } from 'react';
import { TooltipTrigger } from '../common/Tooltip';
import { postProfileImageVars } from '../../utils/profileFieldImages';
import { Link } from 'react-router-dom';
import { Pin, Edit, Award, Send, FilePen, Dices, Mail, Heart, User, MessageCircle, Quote, Trash2, Share2, SmilePlus, Type, Coins, Clock, ShieldCheck, ShieldX, EllipsisVertical, Ban, Eye, EyeOff, CalendarClock } from 'lucide-react';
import { approvePost, rejectPost } from '../../api/forum';
import ForumAuthorAvatar from '../common/ForumAuthorAvatar';
import ForumAuthorName from '../common/ForumAuthorName';
import Timestamp from '../common/Timestamp';
import BBCode from '../common/BBCode';
import Skeleton from '../common/Skeleton';
import CopyQuoteButton from '../common/CopyQuoteButton';
import PostReactionsBar from './PostReactionsBar';
import { useReactions } from '../../contexts/ReactionsProvider';
import { useBlacklist } from '../../contexts/BlacklistProvider';
import { copyLink } from '../../utils/share';
import { resolveField } from '../../utils/text';
import ProfileFieldValue from '../common/ProfileFieldValue';
import CurrencyAmount from '../common/CurrencyAmount';
import EconomyWidget from './EconomyWidget';
import ForumModal from '../common/ForumModal';

/**
 * TopicPostCard: semantic DOM per SPEC_forum-topic-view-theme-dom.md.
 *
 * One DOM for desktop AND mobile (no duplicated markup): the layout lives in
 * src/styles/topic-view.css — .topic-post > .topic-post-inner > .post-author +
 * .post-body > .post-header/.post-content/.post-signature/.post-meta-row/
 * .post-footer. State modifiers: .is-draft, .is-pinned-first. No bootstrap,
 * no inline styles, no utility classes — all colors are CSS variables
 * (theme-variables.css) so each theme can override them.
 */
export const TopicPostCard = ({
  post,
  postNumber,
  topic,
  topicId,
  isPinnedFirstPost = false,
  isDraft = false,
  isScheduled = false,
  scheduledLabel = '',
  onRescheduleScheduled,
  isEditing = false,
  user,
  profile,
  settings,
  hasPermission,
  PERMISSIONS,
  category,
  authorStats = {},
  getLiveAuthorStatus,
  getLiveAuthorSignature,
  isAuthorOnline,
  getRoleBadge,
  canEditPost,
  canDeleteTopic,
  onQuote,
  onStartEdit,
  onDeletePost,
  onPublishDraft,
  onShowVoters,
  onShowVoteInfo,
  onQuoteAuthor,
  myVotes = {},
  editingChildren = null,
  onOpenDm,
  onGrantEconomy,
  onGrantAward,
  onWidgetAction,
  onOpenRepVote,
  onToggleReaction,
  enableReactions = true,
  lang,
  t,
  showToast,
  skeleton = false,
  skeletonLines = 3,
  // Search deep-link (Sprint 6): arrive with ?post=<id>&highlight=<query>.
  isSearchTarget = false,
  highlightQuery = '',
}) => {
  // Reaction picker state (moved from PostReactionsBar) — must be before early returns
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showCharTip, setShowCharTip] = useState(false);
  // Premoderation panel state (declared with the other hooks, above every
  // early return — rules-of-hooks).
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef(null);
  const [modBusy, setModBusy] = useState(false);
  const [modReasonOpen, setModReasonOpen] = useState(false);
  const [modReason, setModReason] = useState('');
  const blacklist = useBlacklist();
  const [blacklistExpanded, setBlacklistExpanded] = useState(false);
  const addBtnRef = useRef(null);
  const contentRef = useRef(null);

  // Search deep-link highlight (Sprint 6): wrap query-term occurrences in
  // the ALREADY-RENDERED BBCode output. Text nodes only, code/pre skipped,
  // so BBCode markup can never be broken by the marking. Runs once per
  // target/query; the marks are plain <mark class="search-highlight"> and
  // the theme tokens style them.
  useEffect(() => {
    if (!isSearchTarget || !highlightQuery || !contentRef.current) return undefined;
    const root = contentRef.current;
    const terms = highlightQuery
      .split(/\s+/)
      .map((w) => w.replace(/["*]/g, '').trim())
      .filter((w) => w.length >= 2);
    if (terms.length === 0) return undefined;
    const lowerTerms = terms.map((w) => w.toLowerCase());
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest('code, pre, mark')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const targets = [];
    let node = walker.nextNode();
    while (node) {
      targets.push(node);
      node = walker.nextNode();
    }
    targets.forEach((textNode) => {
      const text = textNode.nodeValue;
      const lower = text.toLowerCase();
      let fragment = null;
      let cursor = 0;
      let matchedAny = false;
      // Left-to-right scan, longest terms first at each position.
      const sorted = [...lowerTerms].sort((a, b) => b.length - a.length);
      let i = 0;
      while (i < text.length) {
        const hit = sorted.find((term) => lower.startsWith(term, i));
        if (!hit) {
          i += 1;
          continue;
        }
        if (!fragment) fragment = document.createDocumentFragment();
        fragment.appendChild(document.createTextNode(text.slice(cursor, i)));
        const mark = document.createElement('mark');
        mark.className = 'search-highlight';
        mark.textContent = text.slice(i, i + hit.length);
        fragment.appendChild(mark);
        i += hit.length;
        cursor = i;
        matchedAny = true;
      }
      if (matchedAny && fragment) {
        fragment.appendChild(document.createTextNode(text.slice(cursor)));
        textNode.parentNode.replaceChild(fragment, textNode);
      }
    });
    return undefined;
  }, [isSearchTarget, highlightQuery, post?.content]);

  useEffect(() => {
    if (!moreOpen) return undefined;
    const onPointerDown = (event) => {
      if (moreRef.current && !moreRef.current.contains(event.target)) setMoreOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [moreOpen]);

  const { reactionsEnabled: ctxReactionsEnabled = true } = useReactions() || {};
  const reactionsFeatureEnabled = enableReactions && ctxReactionsEnabled;

  if (skeleton) {
    // Скелетон-ветка живого компонента: та же оболочка и классы (.topic-post →
    // .topic-post-inner → .post-author 200px + .post-body), контент — полосками.
    // Нет id/якорей, нет data-хуков, нет живых ссылок/кнопок. Предзаполненный
    // текст скрыт через visibility: hidden, чтобы сохранить высоту строк.
    const lineWidths = ['100%', '100%', '85%', '60%', '40%', '100%', '70%', '45%'];
    const contentLines = Array.from({ length: Math.max(1, skeletonLines) }, (_, i) => {
      const width = lineWidths[i % lineWidths.length];
      return <Skeleton key={i} width={width} height="1.25rem" />;
    });
    return (<>
      <article className="topic-post">
        <div className="topic-post-inner">
          <aside className="post-author">
            <div className="post-author__content">
              <div className="post-author__name">
                <Skeleton width="100%" height="1rem" />
              </div>
              <div className="post-author__status">
                <Skeleton width="60%" height="0.875rem" />
              </div>
              <div className="post-author__avatar">
                {/* Размер аватара — только из CSS (.post-author__avatar-skeleton:
                    150px на десктопе, 70px на мобиле, как живой аватар).
                    Инлайн 150×150 не слушается медиазапросов и на мобиле
                    раздувал колонку аватара в огромную плашку. */}
                <Skeleton variant="avatar" className="post-author__avatar-skeleton" />
              </div>
              <dl className="post-author__meta">
                <div className="post-author__meta-row">
                  {/* Ширины в px: на мобиле dl живёт в auto-колонке грида
                      автора, и полоски в % там схлопываются в ноль. */}
                  <Skeleton width={64} height="1rem" />
                  <Skeleton width={36} height="1rem" />
                </div>
                <div className="post-author__meta-row">
                  <Skeleton width={64} height="1rem" />
                  <Skeleton width={36} height="1rem" />
                </div>
              </dl>
              <div className="post-author__role">
                <Skeleton width={84} height="1rem" />
              </div>
              <div className="post-author__contact">
                <Skeleton width={64} height="1rem" />
              </div>
            </div>
          </aside>
          <div className="post-body">
            <header className="post-header">
              {/* Таймштамп слева, номер поста справа — как в живом посте.
                  Было 35% × 30px: полоска в два раза выше строки таймштампа. */}
              <Skeleton width={180} height="0.9rem" />
              <Skeleton width={40} height="0.9rem" />
            </header>
            <div className="post-content">
              <span className="post-content__spacer" aria-hidden="true">{' '.repeat(180)}</span>
              {contentLines}
            </div>
            <footer className="post-footer">
              <div className="post-footer__links">
                {/* Кнопки — отдельными квадратиками, а не одной сплошной
                    полоской: в живом футере это отдельные кнопки (на мобиле
                    только иконки 16px), а отступы между ними даёт gap
                    контейнера. Размер — из CSS (.post-footer__btn-skeleton). */}
                <Skeleton className="post-footer__btn-skeleton" />
                <Skeleton className="post-footer__btn-skeleton" />
              </div>
              <div className="post-footer__spacer" />
              <div className="post-footer__actions">
                <Skeleton className="post-footer__btn-skeleton" />
                <Skeleton className="post-footer__btn-skeleton" />
                <Skeleton className="post-footer__btn-skeleton" />
              </div>
            </footer>
          </div>
        </div>
      </article>
    </>);
  }
  if (!post) return null;

  const authorId = post.author?.user_id || post.author?.user_id;
  const authorData = authorId === user?.uid ? profile : authorStats[authorId];
  // S8 entity hook: the account role of the post AUTHOR (never the viewer).
  // A mask post carries no role of its own in the AuthorRef DTO, so it
  // inherits the owning account's role; a guest post has no account.
  const authorRole = authorId
    ? (authorData?.role || post.author?.role || post.author?.role_id || 'player')
    : 'guest';
  const postCount = authorData?.post_count ?? post.author?.posts_count ?? 0;
  // Local drafts and optimistic replies may not have a server author yet.
  const gameCount = settings?.enableGameTopics && settings?.showGamePostCountInPosts
    ? post.author?.game_post_count ?? (authorId && authorId === user?.uid ? profile?.game_post_count : undefined)
    : undefined;
  const gameCounter = Number.isInteger(gameCount) && gameCount >= 0 && (
    <TooltipTrigger content={t('profile.game_posts_count')}>
      <button type="button" className="ui-btn ui-btn--link post-author__game-count" aria-label={`${t('profile.game_posts_count')}: ${gameCount}`}>
        {gameCount}
      </button>
    </TooltipTrigger>
  );
  const reputation = authorData?.reputation ?? post.author?.reputation ?? 0;
  const liveStatus = getLiveAuthorStatus?.(post);
  const liveSignature = getLiveAuthorSignature?.(post);
  const isOnline = isAuthorOnline?.(post);

  const topicLocked = !!(topic?.is_locked);
  const canModerateLocked = hasPermission?.(PERMISSIONS.CLOSE_TOPICS);

  // Delete rights: respect topic lock, self/other delete permissions, topic
  // forbid_delete_posts (role denial still takes priority, topic author
  // bypasses for own posts, moderators/admins bypass), and never allow
  // deleting the topic's first post unless the user can delete the topic.
  const isFirstPost = postNumber === 1;
  const isOwnPost = !!(post.author?.user_id && post.author.user_id === user?.uid);
  const canDeleteSelf = hasPermission?.(PERMISSIONS.DELETE_SELF_POST);
  const canDeleteOthers = hasPermission?.(PERMISSIONS.DELETE_OTHERS_POSTS);
  const isTopicAuthor = !!(user?.uid && (topic?.author?.user_id || topic?.author_id) === user.uid);
  const isTopicStaff = !!(
    hasPermission?.(PERMISSIONS.EDIT_OTHERS_TOPICS)
    || hasPermission?.(PERMISSIONS.MODERATE_CONTENT)
    || canDeleteOthers
  );
  const blockedByTopicDeleteBan = !post.is_draft
    && !isFirstPost
    && Boolean(topic?.forbid_delete_posts)
    && !(isTopicAuthor && isOwnPost)
    && !isTopicStaff;

  // Premoderation (§2/§4): the state rides on every post the reader may see.
  // A pending post is badged for its author and actioned by staff; a
  // rejected post shows the author the reason. Neither may be quoted,
  // voted on or reacted to until approval — the server refuses (409), and
  // the card hides those affordances up front. Declared before every
  // consumer below: reading it earlier is a TDZ ReferenceError.
  const moderationState = post.moderation_state || 'approved';
  const isPendingApproval = moderationState === 'pending';
  const isRejected = moderationState === 'rejected' && !post.is_draft;
  const isUnapproved = isPendingApproval || isRejected;
  // A rejected post returned to its author arrives as their draft in this
  // topic (is_draft=true server-side); the draft payload carries the
  // rejection receipt, so the card shows Draft + the reason it came back.
  const isReturnedDraft = !!post.is_draft && moderationState === 'rejected';
  const canModeratePost = !!(user && hasPermission?.(PERMISSIONS.MODERATE_CONTENT));

  // Blacklist (CONCEPT_Blacklist.md §2/§7): a blocked author's ordinary
  // post collapses to a stub in place — same article, same id, same
  // number, so pagination and anchors never move. The opening post is
  // NEVER collapsed (it carries the topic's context); it gets an
  // informational badge instead. Drafts and unapproved posts are
  // moderation surfaces, not reading surfaces, and stay untouched.
  const authorBlocked = Boolean(blacklist?.enabled)
    && Boolean(post.author?.user_id)
    && blacklist.isUserBlocked(post.author.user_id);
  const isOpeningPost = isFirstPost || isPinnedFirstPost;
  const collapseBlocked = authorBlocked && !isOpeningPost && !isDraft
    && !post.is_draft && !isUnapproved && !blacklistExpanded;

  // Quoting keys off the same gate as voting/reacting below.
  const canQuote = !isUnapproved;

  // One negative queue decision, not two: for a moderator facing an
  // unapproved post, Reject IS the removal — it carries the reason and
  // leaves the author a resubmit path, which a hard Delete would
  // silently destroy. So the generic Delete is suppressed for staff
  // on other people's unapproved posts (their own pending post keeps
  // the author's Delete, drafts keep theirs — a draft has no queue
  // decision to make). Ordinary approved posts are untouched.
  const canDelete = (!topicLocked || canModerateLocked)
    && (post.is_draft
      || (authorId === user?.uid ? canDeleteSelf : canDeleteOthers))
    && !(isFirstPost && !canDeleteTopic)
    && !blockedByTopicDeleteBan
    && !(isUnapproved && canModeratePost && !isOwnPost);

  const canEdit = canEditPost?.(post) && (!topicLocked || canModerateLocked);

  // Extra post actions live behind the footer's vertical-ellipsis menu at
  // its far right edge, not as extra footer links: the familiar footer
  // (Delete / Edit / Quote) stays untouched however many secondary
  // actions a feature adds. Today the menu carries the economy doors
  // (§15.8 п.5) — currency grant and award, staff only, account author
  // only, never on a draft or a guest post; the server re-checks all of
  // it, these items are just the door.
  // The two grant doors belong to different systems and appear
  // independently: currency with the economy, awards with rewards.
  const canGrantCurrency = !isDraft && Boolean(post.author?.user_id)
    && Boolean(settings?.enableEconomy)
    && Boolean(hasPermission?.(PERMISSIONS.ECONOMY_GRANT)) && Boolean(onGrantEconomy);
  const canGrantAward = !isDraft && Boolean(post.author?.user_id)
    && Boolean(settings?.enableRewards)
    && Boolean(hasPermission?.(PERMISSIONS.ECONOMY_GRANT)) && Boolean(onGrantAward);
  const hasMoreActions = canGrantCurrency || canGrantAward;


  // Reputation voting is gated on authentication and the USE_REPUTATION
  // permission (and, above, on approval state).
  const handleApprove = async () => {
    if (modBusy) return;
    setModBusy(true);
    try {
      await approvePost(post.id, `approve-${post.id}-${Date.now()}`);
      showToast?.(t('forum.premoderation.approved'), 'success');
    } catch (e) {
      showToast?.(e?.message || t('forum.premoderation.failed'), 'danger');
    } finally {
      setModBusy(false);
    }
  };

  const handleReject = async () => {
    if (modBusy) return;
    setModBusy(true);
    try {
      await rejectPost(post.id, modReason.trim(), `reject-${post.id}-${Date.now()}`);
      showToast?.(t('forum.premoderation.rejected'), 'success');
      setModReasonOpen(false);
      setModReason('');
    } catch (e) {
      showToast?.(e?.message || t('forum.premoderation.failed'), 'danger');
    } finally {
      setModBusy(false);
    }
  };

  const canVote = user && hasPermission?.(PERMISSIONS.USE_REPUTATION) && !isUnapproved;
  const canReact = reactionsFeatureEnabled && !!(user && !isOwnPost && hasPermission?.(PERMISSIONS.USE_REACTIONS)) && !isUnapproved;
  const reactions = reactionsFeatureEnabled && Array.isArray(post.reactions) ? post.reactions : [];
  const postReactionsTotal = reactions.reduce((sum, rx) => sum + (rx.count || 0), 0);

  // Reputation values must be declared BEFORE the JSX below — it evaluates
  // `{postRepValue}` eagerly, and a later `const` would throw a TDZ
  // ReferenceError on the very first render of the card.
  const postRepValue = post.karma || 0;
  const postRepVotesCount = post.reputation_votes_count || 0;
  const userVote = post.my_vote ?? myVotes[post.id];
  const maxPostsPerTopic = settings?.maxPostsPerTopic ?? 1000;
  const canReply = Boolean(
    hasPermission?.(PERMISSIONS.POST_REPLY, { category })
    && (!topicLocked || canModerateLocked)
    && topic?.viewer_can_post !== false
    && (topic?.posts_count ?? 0) < maxPostsPerTopic
  );
  const charCount = (post.content || '').length;

  const authorDataForDm = authorId === user?.uid ? profile : authorStats[authorId];
  const isDeletedAuthor = authorDataForDm === null || post.author?.deleted === true || post.author?.deleted === true;
  // `post.author` — the server AuthorRef DTO — carries no role at all, so the
  // old `post.author?.role_id` fallback was always undefined; the role comes
  // from the authorStats row or nothing.
  const isBannedAuthor = authorDataForDm?.status === 'banned';
  const canDm = !!(
    user &&
    authorId &&
    authorId !== user.uid &&
    hasPermission?.(PERMISSIONS.USE_DIRECT_MESSAGES) &&
    profile?.status !== 'pending' &&
    !isDeletedAuthor &&
    !isBannedAuthor
  );

  if (collapseBlocked) {
    return (
      <article
        id={`post-${post.id}`}
        data-post-id={post.id}
        data-blacklist-collapsed=""
        className="topic-post topic-post--blacklist-collapsed"
      >
        <div className="ui-notice ui-notice--muted blacklist-post-stub">
          <Ban size={16} aria-hidden="true" />
          <span>
            {t('blacklist.post_hidden', { name: post.author?.display_name || '' })}
            {' '}
            <Timestamp date={post.published_at || post.created_at} className="post-date" />
            {postNumber !== undefined ? ` · #${postNumber}` : ''}
          </span>
          <button
            type="button"
            className="ui-btn ui-btn--ghost ui-btn--sm"
            onClick={() => setBlacklistExpanded(true)}
          >
            <Eye size={16} aria-hidden="true" /> {t('blacklist.post_expand')}
          </button>
        </div>
      </article>
    );
  }

  return (<>
    <article
      id={`post-${post.id}`}
      data-post-id={post.id}
      data-user-role={authorRole}
      className={`topic-post ${isPinnedFirstPost ? 'is-pinned-first' : ''} ${isDraft ? 'is-draft' : ''} ${isPendingApproval ? 'is-pending' : ''} ${isRejected ? 'is-rejected' : ''} ${isSearchTarget ? 'topic-post--search-target' : ''}`}
    >
      {/* Premoderation (§4) rides the DRAFT template: the state chip
          takes the draft chip's seat in the post header (below), and the
          staff Approve/Reject actions are footer link-buttons next to
          Delete/Edit — no strip or panel above the card. The dashed
          frame (.is-pending/.is-rejected) stays on the article. */}

      {/* Pinned marker strip */}
      {isPinnedFirstPost && (
        <div className="pinned-first-post-strip">
          <Pin size={13} fill="currentColor" />
          <span className="pinned-first-post-strip__label">
            {t?.('forum.first_post_pinned_label') || 'Pinned First Post'}
          </span>
        </div>
      )}

      {authorBlocked && isOpeningPost && (
        <div className="ui-notice ui-notice--warning blacklist-op-badge" data-blacklist-op-badge="">
          <Ban size={16} aria-hidden="true" />
          <span>{t('blacklist.op_badge')}</span>
        </div>
      )}
      {authorBlocked && !isOpeningPost && blacklistExpanded && (
        <div className="ui-notice ui-notice--muted blacklist-post-stub">
          <span className="ui-badge ui-badge--inline ui-badge--warning">{t('blacklist.post_blocked_badge')}</span>
          <button
            type="button"
            className="ui-btn ui-btn--ghost ui-btn--sm"
            onClick={() => setBlacklistExpanded(false)}
          >
            <EyeOff size={16} aria-hidden="true" /> {t('blacklist.post_collapse')}
          </button>
        </div>
      )}

      <div className="topic-post-inner">
        {/* Author Sidebar */}
        <aside className="post-author" style={postProfileImageVars(post.author?.custom_fields)}>
          <div className="post-author__content">
            {/* 1. Name */}
            <div className="post-author__name">
              <ForumAuthorName
                userId={authorId}
                characterId={post.author?.character_id}
                isCharacter={!!post.author?.is_character}
                author={post.author}
                fallbackName={post.author?.display_name}
                onClick={onQuoteAuthor}
              />
            </div>

            {/* 2. Status */}
            {liveStatus === 'LOADING' ? (
              <div className="skeleton post-author__status-skeleton" />
            ) : liveStatus ? (
              <div className="post-author__status">
                <span className="post-author__status-text">{liveStatus}</span>
              </div>
            ) : null}

            {/* 3. Avatar */}
            <div className="post-author__avatar">
              <ForumAuthorAvatar
                userId={authorId}
                characterId={post.author?.character_id}
                isCharacter={!!post.author?.is_character}
                author={post.author}
                initialAvatar={post.author?.avatar_url}
                size={150}
                className="post-author__avatar-img"
                isOnline={isOnline}
              />
            </div>

            {/* 4. Stats — desktop: text labels in <dl>; mobile: icons + numbers */}
            {post.author?.user_id && (
              <>
                <dl className="post-author__meta">
                  <div className="post-author__meta-row">
                    <dt className="post-author__meta-label">
                      <span className="post-author__meta-label--full">{t('forum.posts_count_label')}:</span>
                      <span className="post-author__meta-label--short">{t('forum.posts_short')}:</span>
                    </dt>
                    <Mail className="post-author__meta-icon" aria-hidden="true" size={15} />
                    <dd>{postCount}{gameCounter}</dd>
                  </div>

                  <div className="post-author__meta-row">
                    <dt className="post-author__meta-label">
                      <span className="post-author__meta-label--full">{t('forum.reputation_label')}:</span>
                      <span className="post-author__meta-label--short">{t('forum.rep_short')}:</span>
                    </dt>
                    <Heart className="post-author__meta-icon" aria-hidden="true" size={15} />
                    <dd>{reputation}</dd>
                  </div>

                  {/* Economy (§3): the ACCOUNT wallet next to reputation —
                      the server only sends the key when the posts surface
                      is on AND this reader may see the balance, so an
                      absent key renders nothing (never a fake zero).
                      Mask posts show the owner's wallet (§1). */}
                  {settings?.enableEconomy && post.author?.economy_balance !== undefined && (
                    <div className="post-author__meta-row post-author__meta-row--economy" data-economy-balance="">
                      <dt className="post-author__meta-label">{t('economy.balance_label')}:</dt>
                      <dd><CurrencyAmount amount={post.author.economy_balance} currency={settings?.economyCurrency} lang={lang} /></dd>
                    </div>
                  )}
                  {/* Earned-total is a PROFILE-page stat (§15.8 п.1), not a
                      post-card row: the sidebar keeps the balance only. */}

                  {/* Custom profile fields (§6): after reputation, in
                      sort order (the DTO object preserves the server's
                      order by key insertion — the backend built it in
                      definition order). Only fields the admin opted into
                      posts AND this reader may see arrive here; the
                      owner is not an exception. The mobile icon-only
                      row below deliberately does NOT grow.
                      pf-<key> + data-profile-field are the theme
                      contract, layered UNDER the meta-row base. */}
                  {post.author?.custom_fields && Object.values(post.author.custom_fields)
                    .filter((field) => field?.value)
                    .map((field) => {
                      const label = resolveField(field.label, lang) || field.key;

                      return (
                        <div
                          key={field.key}
                          className={`post-author__meta-row post-author__meta-row--custom-field pf-${field.key}`}
                          data-profile-field={field.key}
                          data-profile-field-type={field.type}
                        >
                          {!field.hide_label_in_posts && (
                            <dt className="post-author__meta-label">{label}:</dt>
                          )}
                          <dd>
                            <ProfileFieldValue field={{ ...field, label }} />
                          </dd>
                        </div>
                      );
                    })}

                  {/* Equipped inventory (§7, phase 4): the server sends
                      equipped_items ONLY when the author opted into
                      showing them in posts — an absent key renders
                      nothing, exactly like a hidden balance. */}
                  {settings?.enableRewards && Array.isArray(post.author?.equipped_items) && post.author.equipped_items.map((item) => (
                    <div
                      key={item.id}
                      className="post-author__meta-row post-author__meta-row--equipped"
                      data-equipped-item=""
                    >
                      <dt className="post-author__meta-label">{resolveField(item.def?.name, lang) || item.item_def_id}:</dt>
                      <dd>
                        {item.def?.icon ? `${item.def.icon} ` : ''}
                        {item.def?.rarity_tier || ''}
                        {item.quantity > 1 ? ` ×${item.quantity}` : ''}
                      </dd>
                    </div>
                  ))}
                </dl>

                {/* Mobile: icon-only stats */}
                <div className="post-author__stats-mobile">
                  <div className="post-author__stat">
                    <Mail size={20} />
                    <span>{postCount}{gameCounter}</span>
                  </div>
                  <div className="post-author__stat">
                    <Heart size={20} />
                    <span>{reputation}</span>
                  </div>
                </div>
              </>
            )}

            {/* 6. Role/Mask */}
            <div className="post-author__role">{getRoleBadge?.(post)}</div>

            {/* Desktop profile links. The link itself needs only the
                account id (already in the DTO) — gating it on authorStats
                made the sidebar contact block vanish whenever the stats
                hydration had not (or could not) run for this author, e.g.
                the pinned first post on later pages. The PM link keeps
                its canDm gate, which checks the hydrated record. */}
            {(() => {
              if (!post.author?.user_id) return null;

              return (
                <div className="post-author__contact">
                  <Link to={`/profile/${post.author?.user_id}`} className="footer-link">
                    {t?.('profile.view_profile') || 'Profile'}
                  </Link>
                  {canDm && onOpenDm && (
                    <Link
                      to={`/messages/${post.author?.user_id}`}
                      className="footer-link"
                      onClick={() => onOpenDm(post.author?.user_id)}
                    >
                      {t('forum.pm_label')}
                    </Link>
                  )}
                </div>
              );
            })()}
          </div>
        </aside>

        {/* Content Area */}
        <div className="post-body">
          {/* Header Strip: Time, # / draft-or-moderation chip. Premoderation
              (§4) rides the draft template exactly: the state chip takes
              the DRAFT chip's seat (left of the timestamp), paint (the
              same grey pill) and the italic note on the right where the
              post number sits. A draft and an unapproved post never
              coincide (a draft is unpublished by definition), so the
              seats never collide. */}
          <header className={`post-header ${isDraft || isUnapproved ? 'is-draft' : ''}`}>
            {/* Unpublished posts (draft, pending, rejected) carry NO
                timestamp — the draft template hides it, and a queued
                post has not been published yet either. */}
            {!isDraft && !isUnapproved && (
              <small className="post-meta">
                {post._isOptimistic ? (
                  <Timestamp date={post.published_at || post.moderated_at || post.created_at} className="post-date" />
                ) : (
                  <a
                    href={`/topic/${topicId}?post=${post.id}`}
                    className="post-date post-permalink"
                    onClick={(e) => {
                      e.preventDefault();
                      const url = `${window.location.origin}/topic/${topicId}?post=${post.id}`;
                      copyLink({
                        url,
                        onCopied: () => showToast?.(t('forum.link_copied'), 'success'),
                        onError: () => showToast?.(t('forum.copy_failed'), 'danger')
                      });
                    }}
                  >
                    <Timestamp date={post.published_at || post.moderated_at || post.created_at} className="post-date" />
                  </a>
                )}
                {post.edited_at && !post._isOptimistic && settings?.showEditedNote !== false && topic?.show_edited_note !== false && !post.hide_edited_note && (
                  <span className="post-edited-badge">
                    {`(${t('forum.edited_label')} `}<Timestamp date={post.edited_at} />)
                  </span>
                )}
              </small>
            )}
            {isReturnedDraft ? (
              <>
                <span className="post-draft-badge">
                  <ShieldX size={11} />
                  {t('forum.premoderation.rejected_author')}
                </span>
                <span className="post-draft-note">{post.moderation_reason || t('forum.only_you')}</span>
              </>
            ) : isScheduled ? (
              <>
                <span className="post-draft-badge post-scheduled-badge">
                  <CalendarClock size={11} />
                  {scheduledLabel}
                </span>
                <span className="post-draft-note">
                  {post.scheduled_status === 'stale'
                    ? t('scheduled.stale_badge')
                    : post.scheduled_status === 'failed'
                      ? t('scheduled.failed_badge')
                      : t('forum.only_you')}
                </span>
              </>
            ) : isDraft ? (
              <>
                <span className="post-draft-badge">
                  <FilePen size={11} />
                  {t('forum.draft_label')}
                </span>
                <span className="post-draft-note">{t('forum.only_you')}</span>
              </>
            ) : isPendingApproval ? (
              <>
                <span className="post-draft-badge">
                  <Clock size={11} />
                  {canModeratePost
                    ? t('forum.premoderation.pending_staff')
                    : t('forum.premoderation.pending_author')}
                </span>
                <span className="post-draft-note">{post.moderation_reason || t('forum.premoderation.pending_note')}</span>
              </>
            ) : isRejected ? (
              <>
                <span className="post-draft-badge">
                  <ShieldX size={11} />
                  {t('forum.premoderation.rejected_author')}
                </span>
                <span className="post-draft-note">{post.moderation_reason || t('forum.premoderation.rejected_note')}</span>
              </>
            ) : postNumber !== undefined ? (
              <div className="post-number">#{postNumber}</div>
            ) : null}
          </header>

          {isEditing && editingChildren ? (
            <div className="post-editor">{editingChildren}</div>
          ) : (
            <div className="post-content" ref={contentRef}>
              <BBCode rolls={post.rolls} authorId={authorId} authorRole={post.author?.role} disableDice={Boolean(topic?.forbid_dice)}>
                {post.content}
              </BBCode>

              {/* Economy widgets (§5): separate entities rendered under
                  the content — never part of the text, so a quote copies
                  only BBCode and never duplicates a widget. */}
              {Array.isArray(post.economy_widgets) && post.economy_widgets.map((w) => (
                <EconomyWidget
                  key={w.id}
                  widget={w}
                  currency={settings?.economyCurrency}
                  lang={lang}
                  t={t}
                  onAction={onWidgetAction ? (widget, action, extra) => onWidgetAction(widget, action, extra) : undefined}
                />
              ))}

              {liveSignature && (
                <div className="post-signature">
                  <BBCode>{liveSignature}</BBCode>
                </div>
              )}
            </div>
          )}


          {/* Reputation section at bottom - matches reference HTML.
              A draft has no karma at all — it is not published yet.
              While editing the card shows only the editor — no karma row
              (same as the footer below). */}
          {!isDraft && !isEditing && (
            post.author?.user_id
            || (post.rolls && Object.keys(post.rolls).length > 0)
            || reactions.length > 0
            || canReact
          ) && (
            <div className="post-meta-row">
              <div className="post-meta-left">
                {post.rolls && Object.keys(post.rolls).length > 0 && (
                  <div className="post-dice-slot">
                    <div className="post-dice">
                      <Dices size={14} />
                      <span>{t('forum.dice_total', { count: Object.keys(post.rolls).length })}</span>
                    </div>
                  </div>
                )}
                {reactionsFeatureEnabled && (
                  <PostReactionsBar
                    post={post}
                    canReact={canReact}
                    onToggleReaction={onToggleReaction}
                    onOpenReactionsModal={(p, reactionKey) => onShowVoters?.(p, postNumber, { tab: 'reactions', reactionKey })}
                    lang={lang}
                    t={t}
                    addBtnRef={addBtnRef}
                    pickerOpen={pickerOpen}
                    setPickerOpen={setPickerOpen}
                  />
                )}
              </div>
              <div className="post-rep">
                {/* Reaction add button (only when canReact) */}
                {canReact && (
                  <TooltipTrigger content={t('reactions.add')}><button
 type="button"
 className="ui-btn rep-eye-btn"
 ref={addBtnRef}
 aria-label={t('reactions.add')}
 aria-expanded={pickerOpen}
 onClick={() => setPickerOpen((prev) => !prev)}>
                    <SmilePlus size={15} />
                  </button></TooltipTrigger>
                )}

                {/* Post reputation badge (only for account-authored posts) */}
                {post.author?.user_id && (post.author.user_id === user?.uid ? (
                  /* Own post: always show disabled award badge regardless of vote state */
                  <TooltipTrigger content={t('forum.post_reputation_own')}><div className="post-rep__own">
                    <Award size={14} />
                    <strong>{postRepValue}</strong>
                  </div></TooltipTrigger>
                ) : userVote ? (
                  /* Already voted (current user voted) */
                  <TooltipTrigger content={t('forum.post_reputation_voted')}><div
 className="post-rep__voted"
 onClick={() => onShowVoteInfo?.(userVote)}>
                    <Award size={14} />
                    <strong>{postRepValue}</strong>
                  </div></TooltipTrigger>
                ) : myVotes[post.id] ? (
                  /* Has voted (another user voted) — this shouldn't happen since myVotes is per-user */
                  <TooltipTrigger content={t('forum.post_reputation_voted_readonly')}><div
 className="post-rep__voted">
                    <Award size={14} />
                    <strong>{postRepValue}</strong>
                  </div></TooltipTrigger>
                ) : canVote ? (
                  /* Can vote */
                  <TooltipTrigger content={t('forum.post_reputation_tooltip')}><div
 className="post-rep__trigger"
 onClick={() => onOpenRepVote?.(post, postNumber)}>
                    <Award size={14} />
                    <strong>{postRepValue}</strong>
                  </div></TooltipTrigger>
                ) : (
                  /* Guest or missing permission: show value but block voting */
                  <TooltipTrigger content={t('forum.post_reputation_no_vote')}><div
 className="post-rep__own">
                    <Award size={14} />
                    <strong>{postRepValue}</strong>
                  </div></TooltipTrigger>
                ))}

                {/* Eye button: view who voted or reacted — at far right */}
                {(postRepVotesCount > 0 || postRepValue !== 0 || postReactionsTotal > 0) && (
                  <TooltipTrigger content={t('forum.view_voters')}><button
 type="button"
 className="ui-btn rep-eye-btn"
 onClick={() => onShowVoters?.(post, postNumber)}>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="lucide lucide-eye"
                      aria-hidden="true"
                    >
                      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0"></path>
                      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"></path>
                      <circle cx={12} cy={12} r={3}></circle>
                    </svg>
                  </button></TooltipTrigger>
                )}
              </div>
            </div>
          )}

          {/* Footer Actions Strip */}
          {!isEditing && (
            <footer className="post-footer">
              {/* Mobile-only links (Profile/PM): the sidebar contact is hidden
                  on mobile, so the footer carries them instead. */}
              <div className="post-footer__links">
                {authorId && (
                  <Link className="footer-link footer-link--icon" to={`/profile/${authorId}`} data-discover="true">
                    <User size={16} />
                    <span className="footer-link__label">{t?.('profile.view_profile') || 'Profile'}</span>
                  </Link>
                )}
                {canDm && onOpenDm && (
                  <Link
                    className="footer-link footer-link--icon"
                    to={`/messages/${authorId}`}
                    data-discover="true"
                    onClick={() => onOpenDm(authorId)}
                  >
                    <MessageCircle size={16} />
                    <span className="footer-link__label">{t('forum.pm_label')}</span>
                  </Link>
                )}
              </div>
              <div className="post-footer__spacer" />
              <div className="post-footer__actions">
                {/* The chip never renders on the opening post (postNumber
                    1 — including the pinned opening post on pages 2+), and
                    a moderator can hide it per post as well. */}
                {topic?.show_char_count_chips && !isDraft && !isFirstPost && !post.hide_char_count_chip && (
                  <TooltipTrigger content={t('forum.char_count_tooltip')}><button
 type="button"
 className="ui-btn post-char-chip"
 aria-label={t('forum.char_count_tooltip')}
 onClick={() => setShowCharTip((prev) => !prev)}
 onBlur={() => setShowCharTip(false)}>
                    <Type size={14} aria-hidden="true" className="post-char-chip__icon" />
                    <span className="post-char-chip__label">{t('forum.chars')}</span>
                    <span className="post-char-chip__value">{charCount}</span>
                    {showCharTip && (
                      <span className="post-char-chip__popover" role="tooltip">
                        {t('forum.char_count_tooltip')}
                      </span>
                    )}
                  </button></TooltipTrigger>
                )}
                {canDelete && onDeletePost && (
                  <button
                    type="button"
                    className="ui-btn footer-link footer-link--delete footer-link--icon"
                    onClick={() => onDeletePost?.(post)}
                  >
                    <Trash2 size={16} />
                    <span className="footer-link__label">{t('forum.delete_action')}</span>
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className="ui-btn footer-link footer-link--edit footer-link--icon"
                    onClick={() => onStartEdit?.(post, postNumber === 1)}
                  >
                    <Edit size={16} />
                    <span className="footer-link__label">{t('forum.edit_action')}</span>
                  </button>
                )}
                {/* Premoderation (§4): staff Publish/Reject ride the footer
                    at its right end — Publish is the draft Publish
                    template verbatim (Send icon, far right), Reject
                    sits beside it as a danger link-button. Reject is
                    offered only on a PENDING post: an already-rejected
                    one is decided, and the server answers the second
                    rejection as a no-op — the poster's remaining verb
                    is Publish (undo the rejection) or leave it. */}
                {isUnapproved && canModeratePost && (
                  <>
                    {isPendingApproval && (
                    <button
                      type="button"
                      className="ui-btn footer-link footer-link--reject footer-link--icon"
                      disabled={modBusy}
                      onClick={() => setModReasonOpen((v) => !v)}
                    >
                      <ShieldX size={16} />
                      <span className="footer-link__label">{t('forum.premoderation.reject')}</span>
                    </button>
                    )}
                    <button
                      type="button"
                      className="ui-btn footer-link footer-link--publication footer-link--icon"
                      disabled={modBusy}
                      onClick={handleApprove}
                    >
                      <Send size={16} />
                      <span className="footer-link__label">{t('forum.publish_action')}</span>
                    </button>
                  </>
                )}
                {isScheduled ? (
                  <>
                    <button
                      type="button"
                      className="ui-btn footer-link footer-link--quote footer-link--icon"
                      onClick={() => onQuote?.(post)}
                    >
                      <Quote size={16} />
                      <span className="footer-link__label">{t('forum.quote_action')}</span>
                    </button>
                    {onRescheduleScheduled && (
                      <button
                        type="button"
                        className="ui-btn footer-link footer-link--publication footer-link--icon"
                        onClick={() => onRescheduleScheduled(post)}
                      >
                        <CalendarClock size={16} />
                        <span className="footer-link__label">{t('scheduled.reschedule')}</span>
                      </button>
                    )}
                  </>
                ) : isDraft ? (
                  <button
                    type="button"
                    className="ui-btn footer-link footer-link--publication footer-link--icon"
                    onClick={() => onPublishDraft?.(post.id)}
                  >
                    <Send size={16} />
                    <span className="footer-link__label">{t('forum.publish_action')}</span>
                  </button>
                ) : (canReply && canQuote) && onQuote ? (
                  <button
                    type="button"
                    className="ui-btn footer-link footer-link--quote footer-link--icon"
                    onClick={() => onQuote?.(post)}
                  >
                    <Quote size={16} />
                    <span className="footer-link__label">{t('forum.quote_action')}</span>
                  </button>
                ) : canQuote ? (
                  // Premoderation (§2): the copy-for-quote fallback must not
                  // undo the quote gate above — copying an unapproved post's
                  // BBCode is still quoting it.
                  <CopyQuoteButton
                    post={post}
                    topicId={topicId}
                    authorName={post.author?.display_name || 'User'}
                    showToast={showToast}
                    t={t}
                  />
                ) : null}
                {hasMoreActions && (
                  <div ref={moreRef} className={`ui-dropdown post-more ${moreOpen ? 'is-open' : ''}`}>
                    <button
                      type="button"
                      className="ui-btn footer-link post-more__toggle no-caret"
                      aria-haspopup="menu"
                      aria-expanded={moreOpen}
                      aria-label={t('forum.more_actions')}
                      onClick={() => setMoreOpen((v) => !v)}
                    >
                      <EllipsisVertical size={18} aria-hidden="true" />
                    </button>
                    <div className="ui-dropdown__menu post-more__menu" role="menu">
                      {canGrantCurrency && (
                        <button
                          type="button"
                          className="ui-dropdown__item"
                          role="menuitem"
                          data-economy-grant=""
                          onClick={() => { setMoreOpen(false); onGrantEconomy?.(post); }}
                        >
                          <Coins size={16} aria-hidden="true" />
                          {t('economy.post_grant_currency_btn')}
                        </button>
                      )}
                      {canGrantAward && (
                        <button
                          type="button"
                          className="ui-dropdown__item"
                          role="menuitem"
                          data-economy-award=""
                          onClick={() => { setMoreOpen(false); onGrantAward?.(post); }}
                        >
                          <Award size={16} aria-hidden="true" />
                          {t('economy.post_grant_award_btn')}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </footer>
          )}

          {/* Reject reason (§4): opened from the footer Reject link-button
              as a modal (owner: the form must not appear inside the post) —
              standard ForumModal chrome, ui-form field, footer standard
              (Cancel = outline-secondary, destructive = danger-solid). */}
          {isPendingApproval && canModeratePost && (
            <ForumModal
              show={modReasonOpen}
              onHide={() => { if (!modBusy) { setModReasonOpen(false); setModReason(''); } }}
              title={t('forum.premoderation.reject')}
              size="md"
              footer={(
                <>
                  <button
                    type="button"
                    className="ui-btn ui-btn--outline-secondary"
                    disabled={modBusy}
                    onClick={() => { setModReasonOpen(false); setModReason(''); }}
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    className="ui-btn ui-btn--danger-solid"
                    disabled={modBusy}
                    onClick={handleReject}
                  >
                    {t('forum.premoderation.reject_confirm')}
                  </button>
                </>
              )}
            >
              <form
                className="ui-form"
                onSubmit={(e) => { e.preventDefault(); handleReject(); }}
              >
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor={`mod-reason-${post.id}`}>
                    {t('forum.premoderation.reason_label')}
                  </label>
                  <input
                    id={`mod-reason-${post.id}`}
                    className="ui-form__control"
                    type="text"
                    value={modReason}
                    maxLength={512}
                    onChange={(e) => setModReason(e.target.value)}
                    placeholder={t('forum.premoderation.reason_placeholder')}
                    autoFocus
                  />
                </div>
              </form>
            </ForumModal>
          )}
        </div>
      </div>
    </article>

    {/* Inline reply slot — portal target for the singleton TopicReplyComposer.
        Lives OUTSIDE the article so the post's own padding/borders never
        bleed onto the composer. Empty when no composer is portaled here. */}
    <div
      id={`inline-reply-slot-${post.id}`}
      className="inline-reply-slot"
      data-post-id={post.id}
    />
  </>);
};

export default TopicPostCard;
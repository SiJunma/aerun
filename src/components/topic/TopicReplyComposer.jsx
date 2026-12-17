import React, { useImperativeHandle, useEffect, useRef } from 'react';
import { TooltipTrigger } from '../common/Tooltip';
import { User, Keyboard, FilePen, Lock, MessageSquareOff, Minimize2, ArrowDownToLine } from 'lucide-react';
import RichEditor from '../common/RichEditor';
import MaskPicker from './MaskPicker';
import Button from '../common/Button';
import PostSettingsSpoiler from './PostSettingsSpoiler';
import WidgetComposer from './WidgetComposer';
import SchedulePostControls from './SchedulePostControls';

/**
 * TopicReplyComposer: Reply composer card including character/mask selection,
 * rich text editing, draft saving, dice roller and spectator/locked notices.
 */
export const TopicReplyComposer = React.forwardRef(({
  topic,
  category,
  user,
  profile,
  settings,
  characters,
  selectedCharacterId,
  setSelectedCharacterId,
  setLastSelectedMask,
  replyContent,
  setReplyContent,
  guestNickname,
  setGuestNickname,
  submitting,
  draftSaving,
  hasDraft,
  handleReply,
  handleSaveDraft,
  hasPermission,
  PERMISSIONS,
  computedMaxChars,
  computedMinChars = 0,
  t,
  placement,
  forumTimezone,
  onResetToBottom,
  onToggleCollapse,
}, ref) => {
  const replyEditorRef = React.useRef(null);
  const postSpoilersRef = React.useRef(null);
  const [widgetSpec, setWidgetSpec] = React.useState(null);
  // Chosen publication moment (UTC ISO) or null for an ordinary reply. The
  // parent reads it through the ref at submit time, like the widget spec.
  const [scheduledAt, setScheduledAt] = React.useState(null);

  // Expose focus method to parent via ref, plus the post-settings
  // collection/reset: the parent (TopicPage) reads the spoiler values
  // when sending or saving a draft, and resets them after a send so the
  // toggles do not leak into the next reply.
  useImperativeHandle(ref, () => ({
    focus: () => replyEditorRef.current?.focus(),
    collectPostSettings: () => postSpoilersRef.current?.collectSettings?.(),
    resetPostSettings: () => postSpoilersRef.current?.resetSettings?.(),
    collectWidgetSpec: () => widgetSpec,
    resetWidgetSpec: () => setWidgetSpec(null),
    collectScheduledAt: () => scheduledAt,
    resetScheduledAt: () => setScheduledAt(null),
  }));

  // Auto-focus editor when form moves to inline mode (e.g., after clicking "Quote")
  const prevIsInlineRef = useRef(false);
  useEffect(() => {
    const isInline = placement?.mode === 'inline';
    if (!prevIsInlineRef.current && isInline) {
      // Small delay to ensure the portal has moved and the editor is in the DOM
      requestAnimationFrame(() => {
        // preventScroll: true avoids browser jumping to the form's old position
        // (still at bottom) before the portal commit; our scroll effect handles it.
        replyEditorRef.current?.focus({ preventScroll: true });
      });
    }
    prevIsInlineRef.current = isInline;
  }, [placement?.mode]);

  // Spectator mode / no permission
  if (!hasPermission(PERMISSIONS.POST_REPLY, { category })) {
    if (user && profile?.status !== 'pending' && profile?.status !== 'banned') {
      return (
        <div className="topic-reply-notice" ref={ref}>
          <div className="topic-reply-notice__stack">
            <div className="topic-reply-notice__icon">
              <MessageSquareOff size={48} />
            </div>
            <h4 className="topic-reply-notice__title">
              {t?.('forum.spectator_mode') || 'Spectator mode'}
            </h4>
          </div>
        </div>
      );
    }
    return null;
  }

  // Topic restricted by allowed_posters
  if (topic?.viewer_can_post === false) {
    if (profile?.status !== 'pending' && profile?.status !== 'banned') {
      return (
        <div className="topic-reply-notice" ref={ref}>
          <div className="topic-reply-notice__stack">
            <div className="topic-reply-notice__icon">
              <Lock size={48} className="topic-reply-notice__glyph--muted" />
            </div>
            <h4 className="topic-reply-notice__title">
              {t?.('forum.topic_posting_restricted') || 'Posting in this topic is restricted'}
            </h4>
            <p className="topic-reply-notice__text">
              {t?.('forum.topic_posting_restricted_desc') || 'Only the topic author and invited members can post here.'}
            </p>
          </div>
        </div>
      );
    }
    return null;
  }

  // Topic post limit reached
  if (topic.posts_count >= (settings?.maxPostsPerTopic ?? 1000)) {
    return (
      <div className="topic-reply-notice" ref={ref}>
        <div className="topic-reply-notice__stack">
          <div className="topic-reply-notice__icon topic-reply-notice__icon--danger">
            <Lock size={32} />
          </div>
          <h4 className="topic-reply-notice__title">
            {t('forum.topic_closed')}
          </h4>
          <p className="topic-reply-notice__text">
            {t('forum.topic_post_limit', { max: settings?.maxPostsPerTopic ?? 1000, limit: settings?.maxPostsPerTopic ?? 1000 })}
          </p>
        </div>
      </div>
    );
  }

  // Topic locked
  if (topic.is_locked && !hasPermission(PERMISSIONS.CLOSE_TOPICS)) {
    return (
      <div className="topic-reply-notice" ref={ref}>
        <div className="topic-reply-notice__stack">
          <div className="topic-reply-notice__icon">
            <MessageSquareOff size={48} className="topic-reply-notice__glyph--muted" />
          </div>
          <h4 className="topic-reply-notice__title">
            {t?.('forum.topic_locked') || 'Topic Locked'}
          </h4>
          <p className="topic-reply-notice__text">
            {t?.('forum.topic_locked_desc') || 'This topic is locked. You cannot reply.'}
          </p>
        </div>
      </div>
    );
  }

  const canUseMasks = user && hasPermission(PERMISSIONS.USE_MASKS, { category }) && (settings?.enableCharacters !== false);
  const masksForbiddenByTopic = Boolean(topic?.forbid_mask_posts);

  const isInline = placement?.mode === 'inline';
  const isCollapsed = placement?.isCollapsed === true;

  // Collapsed pill (shown when collapsed) - either pill OR form, not both
  const collapsedPill = isCollapsed ? (
    <div className="topic-reply__collapsed-pill">
      <FilePen size={16} className="topic-reply__collapsed-pill-icon" />
      <span className="topic-reply__collapsed-pill-text">
        {t?.('forum.reply_collapsed_draft') || 'Reply minimized'}
        {replyContent.trim() && ` (${replyContent.trim().length} ${t?.('forum.chars_short') || 'chars'})`}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onToggleCollapse}
        aria-label={t?.('forum.expand') || 'Expand'}
      >
        {t?.('forum.expand') || 'Развернуть'}
      </Button>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={onResetToBottom}
        aria-label={t?.('forum.move_to_bottom') || 'Move to bottom'}
      >
        {t?.('forum.to_bottom') || 'В конец'}
      </Button>
    </div>
  ) : null;

  // Inline header controls (shown when in inline mode and not collapsed)
  const inlineHeaderControls = isInline && !isCollapsed ? (
    <div className="topic-reply__header-controls">
      <TooltipTrigger content={t?.('forum.collapse') || 'Свернуть'}><Button
 type="button"
 variant="ghost"
 size="sm"
 onClick={onToggleCollapse}
 aria-label={t?.('forum.collapse') || 'Collapse'}
 leftIcon={<Minimize2 size={16} />}>
        {t?.('forum.collapse') || 'Свернуть'}
      </Button></TooltipTrigger>
      <TooltipTrigger content={t?.('forum.to_bottom') || 'В конец'}><Button
 type="button"
 variant="ghost"
 size="sm"
 onClick={onResetToBottom}
 aria-label={t?.('forum.move_to_bottom') || 'Move to bottom'}
 leftIcon={<ArrowDownToLine size={16} />}>
        {t?.('forum.to_bottom') || 'В конец'}
      </Button></TooltipTrigger>
    </div>
  ) : null;

  // Help (hotkeys) button — one instance, placed at the right end of
  // whichever row sits above the editor: the guest nickname row for
  // guests, the mask row for logged-in users.
  const helpButton = (
    <TooltipTrigger content={t('forum.hotkeys')}><Button
 type="button"
 variant="ghost"
 size="sm"
 className="ui-btn--hotkeys topic-reply__help-btn"
 onClick={() => replyEditorRef.current?.openHotkeysModal()}
 aria-label={t('forum.hotkeys')}
 leftIcon={<Keyboard size={18} />}>
      {t('forum.help') || 'Help'}
    </Button></TooltipTrigger>
  );

  // When collapsed, render only the pill, not the form
  if (isCollapsed) {
    return (
      <>
        {collapsedPill}
      </>
    );
  }

  return (
    <>
      <div className={`${isInline ? ' topic-reply--inline' : ''}`} ref={ref} id="reply-composer-form">
        <div className="topic-reply__card">
          <div className="topic-reply__header">
            <h5 className="topic-reply__title">{t?.('forum.create_post') || 'Reply'}</h5>
            {inlineHeaderControls}
          </div>
          <div className="topic-reply__body">
          <form onSubmit={handleReply}>
            {/* Guest nickname + Help share one line (nickname left, Help
                right) — the pre-Sprint-A layout. The mask picker keeps its
                own row below; Help used to live there, which left it alone
                on the left edge for guests (no masks to pin it right). */}
            {!user && (
              <div className="topic-reply__field topic-reply__guest-row">
                <div className="topic-reply__guest-field">
                  <label className="topic-reply__label" htmlFor="guest-nickname">
                    {t?.('forum.guest_nickname_label') || 'Nickname'}
                  </label>
                  <input
                    type="text"
                    id="guest-nickname"
                    className="topic-reply__input"
                    value={guestNickname}
                    onChange={(e) => setGuestNickname(e.target.value)}
                    maxLength={30}
                    required
                  />
                </div>
                {helpButton}
              </div>
            )}
            {(canUseMasks || user) && (
            <div className="topic-reply__field topic-reply__mask-row">
              {canUseMasks && !masksForbiddenByTopic && (
                <MaskPicker
                  value={selectedCharacterId}
                  onChange={setSelectedCharacterId}
                  characters={characters}
                  profile={profile}
                  user={user}
                  setLastSelectedMask={setLastSelectedMask}
                  t={t}
                  aria-label={t('forum.post_as')}
                />
              )}
              {canUseMasks && masksForbiddenByTopic && (
                <span className="topic-mask-disabled-hint">
                  {t?.('forum.masks_forbidden_in_topic')}
                </span>
              )}
              {user && helpButton}
            </div>
            )}

            <div className="topic-reply__field">
              <RichEditor
                ref={replyEditorRef}
                id="reply-editor"
                value={replyContent}
                onChange={(e) => setReplyContent(e.target.value)}
                placeholder={t?.('forum.reply_placeholder') || 'Type your reply here...'}
                minHeight="210px"
                rows={6}
                maxLength={computedMaxChars}
                minLength={computedMinChars}
                showDice={settings?.enableDice !== false && !topic?.forbid_dice && hasPermission(PERMISSIONS.USE_DICE, { category })}
                isEdit={false}
                hideHotkeysButton={true}
                onSubmit={() => handleReply()}
              />
            </div>

            {/* Moderation-only per-post settings (chip / game exclusion).
                Renders nothing for non-staff or when neither topic
                condition applies — see PostSettingsSpoiler. */}
            <PostSettingsSpoiler
              ref={postSpoilersRef}
              post={null}
              topic={topic}
              settings={settings}
              profile={profile}
              hasPermission={hasPermission}
              PERMISSIONS={PERMISSIONS}
              isFirstPost={false}
              isDraft={false}
              t={t}
            />

            {/* Economy widget insertion (§5): builds a spec that rides
                the draft save / reply submit; the server activates it
                atomically at publication. Shown only while the module
                and its transfer sub-toggle are on. */}
            {user && settings?.enableEconomy && (
              <div className="topic-reply__field">
                <WidgetComposer t={t} onSpec={setWidgetSpec} disabled={submitting || draftSaving} />
                {widgetSpec && (
                  <span className="ui-muted" data-economy-widget-spec="">
                    {t(`economy.widget_type_${widgetSpec.kind}`, widgetSpec.kind)}
                    {widgetSpec.amount ? ` · ${widgetSpec.amount}` : ''}
                  </span>
                )}
              </div>
            )}

            {/* Scheduled publication (concept §2): permission-gated inline
                button + chosen-time plate. Submitting with a time chosen
                schedules instead of publishing (TopicPage branches). */}
            {user && hasPermission(PERMISSIONS.CREATE_SCHEDULED_POSTS, { category }) && (
              <SchedulePostControls
                value={scheduledAt}
                onChange={setScheduledAt}
                forumTimezone={forumTimezone}
                t={t}
                disabled={submitting || draftSaving}
              />
            )}

            <div className="topic-reply__actions">
              {/* Premoderation (§4): the server computes two facts per
                  reader — `moderated` (the topic queues ordinary authors)
                  and `requires_approval` (THIS author would be queued).
                  Staff are exempt, so for them requires_approval is false
                  while moderated stays true: they still get the note,
                  with the immunity rider, so a moderated topic never
                  looks like an ordinary one from the staff side either. */}
              {topic?.requires_approval && (
                <span className="topic-reply__premoderation-note" role="note">
                  {t?.('forum.premoderation.composer_note')}
                </span>
              )}
              {!topic?.requires_approval && topic?.moderated && (
                <span className="topic-reply__premoderation-note topic-reply__premoderation-note--exempt" role="note">
                  {t?.('forum.premoderation.composer_note_exempt')}
                </span>
              )}
              {/* Save Draft hides while a publication time is chosen: the
                  submit then schedules, and a plain-draft save beside it
                  would silently drop the chosen moment. */}
              {user && !hasDraft && !scheduledAt && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={submitting || draftSaving || !replyContent?.trim()}
                  onClick={handleSaveDraft}
                  leftIcon={<FilePen size={14} />}
                >
                  {draftSaving ? t?.('forum.draft_saving') || 'Saving...' : t?.('forum.draft_save') || 'Save Draft'}
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                disabled={submitting}
              >
                {submitting
                  ? t?.('forum.posting') || 'Posting...'
                  : t?.('forum.create_post') || 'Submit Reply'}
              </Button>
            </div>
          </form>
        </div>
        </div>
      </div>
    </>
  );
});

TopicReplyComposer.displayName = 'TopicReplyComposer';

export default TopicReplyComposer;

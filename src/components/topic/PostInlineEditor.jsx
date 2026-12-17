import React, { useRef } from 'react';
import { TooltipTrigger } from '../common/Tooltip';
import { Keyboard } from 'lucide-react';
import RichEditor from '../common/RichEditor';
import MaskPicker from './MaskPicker';
import Button from '../common/Button';
import TopicExtendedSettingsSpoilers from './TopicExtendedSettingsSpoilers';
import PostSettingsSpoiler from './PostSettingsSpoiler';
import SchedulePostControls from './SchedulePostControls';

/**
 * PostInlineEditor: Inline editor for editing existing posts and drafts.
 * Supports topic title/description for the opening post, character mask selection,
 * rich formatting, dice roller, and keyboard shortcuts.
 */
export const PostInlineEditor = ({
  post = null,
  isFirstPost = false,
  isDraft = false,
  canChangeMask = true,
  editTopicTitle = '',
  setEditTopicTitle,
  editTopicDescription = '',
  setEditTopicDescription,
  editCharacterId = '',
  setEditCharacterId,
  characters = [],
  user,
  profile,
  settings,
  topic,
  editContent = '',
  setEditContent,
  computedMaxChars,
  minChars = 0,
  hasPermission,
  PERMISSIONS,
  category,
  onSave,
  onCancel,
  isSaving = false,
  showToast,
  t,
  // The Help/hotkeys button beside the mask picker. Topic pages keep it;
  // compact surfaces (the premoderation queue editor) hide it — the
  // keyboard shortcuts still work, only the door to the modal goes.
  showHelpButton = true,
  forumTimezone,
}) => {
  const editorRef = useRef(null);
  // Scheduled publication choice for draft/scheduled edits: the row's own
  // publish_at when editing a scheduled post, null for a plain draft.
  // Submitting a draft with a time converts it (concept §2); clearing the
  // time on a scheduled post unschedules it back to a draft.
  const [scheduledAt, setScheduledAt] = React.useState(post?.publish_at || null);
  // The row's stored moment at editor open. Save sends publishAt ONLY when
  // it changed: resending the unchanged moment would read server-side as a
  // reschedule — refused without create_scheduled_posts (breaking the
  // revoked author's custody edit) and refused as "in the past" for a
  // stale/failed row (breaking its content edit entirely). Undefined =
  // keep the stored schedule and its flag exactly as they are.
  const initialScheduledAtRef = React.useRef(post?.publish_at || null);
  const canSchedule = Boolean(hasPermission?.(PERMISSIONS.CREATE_SCHEDULED_POSTS, { category }));
  const spoilersRef = useRef(null);
  const postSpoilersRef = useRef(null);
  const canUseMasks = user && hasPermission?.(PERMISSIONS.USE_MASKS, { category }) && settings?.enableCharacters !== false;
  const masksForbiddenByTopic = Boolean(topic?.forbid_mask_posts);
  const canUseDice = settings?.enableDice !== false && !topic?.forbid_dice && hasPermission?.(PERMISSIONS.USE_DICE, { category });

  // One Save for the whole form: the settings spoilers (first post only)
  // and the post-settings spoiler have no Save buttons of their own —
  // their values are collected here and handed to onSave together with
  // the post edit, as { topic, post }. Either half is undefined when its
  // spoiler did not render (topic settings only exist on the first post;
  // post settings only for staff, see PostSettingsSpoiler).
  const handleSaveAll = () => {
    const collected = spoilersRef.current?.collectSettings?.();
    if (collected?.error) {
      showToast?.(t(`forum.${collected.error}`), 'danger');
      return;
    }
    const postCollected = postSpoilersRef.current?.collectSettings?.();
    onSave({
      topic: collected ? { ...collected.display, ...(collected.special || {}) } : undefined,
      post: postCollected && Object.keys(postCollected).length > 0 ? postCollected : undefined,
      // Only draft/scheduled edits carry a publication-time choice; a plain
      // post edit must not send one (undefined = untouched).
      publishAt: isDraft && scheduledAt !== initialScheduledAtRef.current ? scheduledAt : undefined,
    });
  };

  return (
    <div className="topic-post-editor topic-post-editor--with-spacing">
      {isFirstPost && !isDraft && (
        <div className="topic-post-editor__field">
          <div className="topic-post-editor__field-row">
            <label className="topic-post-editor__label" htmlFor="editTopicTitle">
              {t('forum.topic_title_label')}
            </label>
            <input
              type="text"
              id="editTopicTitle"
              className="topic-post-editor__input"
              value={editTopicTitle}
              onChange={(e) => setEditTopicTitle?.(e.target.value)}
              maxLength={100}
              required
            />
          </div>
          <div className="topic-post-editor__field-row">
            <label className="topic-post-editor__label" htmlFor="editTopicDescription">
              {t('forum.topic_description_label')}
            </label>
            <input
              type="text"
              id="editTopicDescription"
              className="topic-post-editor__input"
              value={editTopicDescription}
              onChange={(e) => setEditTopicDescription?.(e.target.value)}
              maxLength={200}
              placeholder={t('forum.short_description_placeholder')}
            />
          </div>
        </div>
      )}

      <div className="topic-post-editor__field">
        <div className="topic-post-editor__field-row topic-post-editor__field-row--mask">
          {/* Mask re-filing is the AUTHOR's decision: the server ignores the
              character_id of a non-author edit, so the picker is hidden for
              moderated edits of other members' posts. */}
          {canUseMasks && canChangeMask && !masksForbiddenByTopic && (
            <MaskPicker
              value={editCharacterId}
              onChange={setEditCharacterId}
              characters={characters}
              profile={profile}
              user={user}
              setLastSelectedMask={null} // Not available in inline editor context
              t={t}
              className="topic-mask-picker--inline"
              aria-label={t('forum.post_as')}
            />
          )}
          {canUseMasks && canChangeMask && masksForbiddenByTopic && (
            <span className="topic-mask-disabled-hint">
              {t('forum.masks_forbidden_in_topic')}
            </span>
          )}

          {showHelpButton && (
            <TooltipTrigger content={t('forum.hotkeys')}><Button
 type="button"
 variant="ghost"
 size="sm"
 className="ui-btn--hotkeys topic-reply__help-btn"
 onClick={() => editorRef.current?.openHotkeysModal()}
 aria-label={t('forum.hotkeys')}
 leftIcon={<Keyboard size={16} />}>
              {t('forum.help') || 'Help'}
            </Button></TooltipTrigger>
          )}
        </div>

        <RichEditor
          ref={editorRef}
          id={isDraft ? 'draftEditContent' : 'editContent'}
          value={editContent}
          onChange={(e) => setEditContent?.(e.target.value)}
          rows={6}
          minHeight="210px"
          maxLength={computedMaxChars}
          minLength={!isFirstPost ? minChars : 0}
          autoFocus={true}
          showDice={canUseDice}
          isEdit={true}
          hideHotkeysButton={true}
          onSubmit={handleSaveAll}
        />
      </div>

      {isFirstPost && !isDraft && topic && (
        <TopicExtendedSettingsSpoilers
          ref={spoilersRef}
          topic={topic}
          category={category}
          user={user}
          profile={profile}
          settings={settings}
          hasPermission={hasPermission}
          PERMISSIONS={PERMISSIONS}
          t={t}
        />
      )}

      <PostSettingsSpoiler
        ref={postSpoilersRef}
        post={post}
        topic={topic}
        settings={settings}
        profile={profile}
        hasPermission={hasPermission}
        PERMISSIONS={PERMISSIONS}
        isFirstPost={isFirstPost}
        isDraft={isDraft}
        t={t}
      />

      {isDraft && (canSchedule || post?.is_scheduled) && (
        <SchedulePostControls
          value={scheduledAt}
          onChange={setScheduledAt}
          forumTimezone={forumTimezone}
          t={t}
          disabled={isSaving}
          allowPick={canSchedule}
        />
      )}

      <div className="topic-post-editor__actions">
        <Button
          type="button"
          variant="primary"
          onClick={handleSaveAll}
          disabled={isSaving}
        >
          {isSaving
            ? t('common.saving')
            : isDraft
            ? t('forum.draft_update_btn')
            : t('common.save')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={onCancel}
          disabled={isSaving}
        >
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
};

export default PostInlineEditor;

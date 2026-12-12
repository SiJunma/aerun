import React, { useState, useEffect, forwardRef, useImperativeHandle } from 'react';
import SpoilerCard from '../common/SpoilerCard';

/**
 * One collapsed-by-default spoiler ("Post settings") rendered inside the
 * post editor (PostInlineEditor) and the reply composer (TopicReplyComposer).
 *
 * The three flags only narrow what the forum and topic settings allow, and
 * they are moderation-only: a plain author never sees this spoiler, even
 * for their own post. The server enforces the same gate
 * (canEditPostSettings) — hiding the spoiler is only the UI half.
 *
 * Which toggles appear depends on where the spoiler sits:
 * - edit of a published reply: all three (chip / game only when the topic
 *   enables them — see below);
 * - edit of the opening post: only "hide edited note" — the chip is never
 *   shown on the opening post and the opener never counts as a game post;
 * - draft edit and reply composer: chip and game exclusion only — a post
 *   that was never sent has no "(edited …)" mark to hide.
 * Each of the chip / game toggles additionally needs its topic condition:
 * the chip toggle only when the topic shows char chips, the game toggle
 * only when the topic is a game topic (and game topics are enabled).
 * When no toggle applies, the spoiler renders nothing at all.
 *
 * Like TopicExtendedSettingsSpoilers, the spoiler has no Save of its own:
 * the surrounding form's single Save collects the values through the
 * `collectSettings()` ref method. Only the visible toggles are returned —
 * an absent key means "untouched" on the server.
 */
const PostSettingsSpoiler = forwardRef(function PostSettingsSpoiler({
  post = null,
  topic,
  settings,
  profile,
  hasPermission,
  PERMISSIONS,
  isFirstPost = false,
  isDraft = false,
  t,
}, ref) {
  const [open, setOpen] = useState(false);

  // Moderation-only. PERMISSIONS.MODERATE_CONTENT is deliberately NOT
  // consulted here: the key does not exist in constants/permissions.js,
  // so a check against it could never pass — EDIT_OTHERS_POSTS is the
  // working right for posts.
  const isStaff = Boolean(
    profile?.role === 'root' ||
    profile?.role === 'admin' ||
    profile?.role === 'moderator' ||
    hasPermission?.(PERMISSIONS?.EDIT_OTHERS_POSTS)
  );

  const showEditedNoteToggle = isStaff && Boolean(post) && !isDraft;
  const showCharChipToggle = isStaff && Boolean(topic?.show_char_count_chips) && !isFirstPost;
  const showGameToggle = isStaff && Boolean(settings?.enableGameTopics)
    && Boolean(topic?.is_game_topic) && !isFirstPost;

  const [hideEditedNote, setHideEditedNote] = useState(post?.hide_edited_note === true);
  const [hideCharChip, setHideCharChip] = useState(post?.hide_char_count_chip === true);
  const [excludeFromGame, setExcludeFromGame] = useState(post?.exclude_from_game_count === true);

  useEffect(() => {
    setHideEditedNote(post?.hide_edited_note === true);
    setHideCharChip(post?.hide_char_count_chip === true);
    setExcludeFromGame(post?.exclude_from_game_count === true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post?.id]);

  useImperativeHandle(ref, () => ({
    collectSettings: () => {
      const out = {};
      if (showEditedNoteToggle) out.hide_edited_note = Boolean(hideEditedNote);
      if (showCharChipToggle) out.hide_char_count_chip = Boolean(hideCharChip);
      if (showGameToggle) out.exclude_from_game_count = Boolean(excludeFromGame);
      return out;
    },
    // The reply composer stays mounted after a send, so the caller resets
    // the toggles to their defaults instead of leaking them into the next
    // reply.
    resetSettings: () => {
      setHideEditedNote(false);
      setHideCharChip(false);
      setExcludeFromGame(false);
    },
  }));

  if (!showEditedNoteToggle && !showCharChipToggle && !showGameToggle) {
    return null;
  }

  return (
    <div className="topic-settings-spoiler">
      <SpoilerCard
        id="post-settings"
        title={t('forum.post_settings_title')}
        open={open}
        onToggle={() => setOpen((prev) => !prev)}
      >
        <div className="ui-settings-list">
        {showEditedNoteToggle && (
          <div className="ui-setting">
          <label className="ui-switch" htmlFor="post-setting-hide-edited-note">
            <input
              type="checkbox"
              id="post-setting-hide-edited-note"
              className="ui-switch__input"
              checked={hideEditedNote}
              onChange={(e) => setHideEditedNote(e.target.checked)}
            />
            <span>{t('forum.post_setting_hide_edited_note')}</span>
          </label>
          </div>
        )}

        {showCharChipToggle && (
          <div className="ui-setting">
          <label className="ui-switch" htmlFor="post-setting-hide-char-chip">
            <input
              type="checkbox"
              id="post-setting-hide-char-chip"
              className="ui-switch__input"
              checked={hideCharChip}
              onChange={(e) => setHideCharChip(e.target.checked)}
            />
            <span>{t('forum.post_setting_hide_char_chip')}</span>
          </label>
          </div>
        )}

        </div>
        {showGameToggle && (
          <div className="ui-setting">
            <label className="ui-switch" htmlFor="post-setting-exclude-from-game">
              <input
                type="checkbox"
                id="post-setting-exclude-from-game"
                className="ui-switch__input"
                checked={excludeFromGame}
                onChange={(e) => setExcludeFromGame(e.target.checked)}
              />
              <span>{t('forum.post_setting_exclude_from_game')}</span>
            </label>
            <p className="ui-form__hint">{t('forum.post_setting_exclude_from_game_hint')}</p>
          </div>
        )}
      </SpoilerCard>
    </div>
  );
});

export default PostSettingsSpoiler;

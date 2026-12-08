import React, { useState, useEffect, forwardRef, useImperativeHandle } from 'react';
import SpoilerCard from '../common/SpoilerCard';
import UserMultiSelect from '../common/UserMultiSelect';
import { useAuth } from '../../contexts/AuthProvider';

/**
 * Two collapsed-by-default spoiler sections ("Display" and "Special") rendered
 * inside the opening-post inline editor, ABOVE the form's Save/Cancel buttons.
 * The sections have no Save buttons of their own: the form's single Save
 * collects both sections via the `collectSettings()` ref method and saves
 * everything — post, title/description, and all settings — in one go.
 */
const TopicExtendedSettingsSpoilers = forwardRef(function TopicExtendedSettingsSpoilers({
  topic,
  category,
  user,
  profile,
  settings,
  hasPermission,
  PERMISSIONS,
  availableProfileFields = [],
  t,
}, ref) {
  const { roles } = useAuth();
  const [openDisplay, setOpenDisplay] = useState(false);
  const [openSpecial, setOpenSpecial] = useState(false);

  // Display section state
  const [firstPostPinned, setFirstPostPinned] = useState(!!topic?.first_post_pinned);
  const [showCharCountChips, setShowCharCountChips] = useState(!!topic?.show_char_count_chips);
  const [showEditedNote, setShowEditedNote] = useState(topic?.show_edited_note !== false);
  const [showProfileFields, setShowProfileFields] = useState(
    Array.isArray(topic?.show_profile_fields) ? topic.show_profile_fields : []
  );
  const [forbidMaskPosts, setForbidMaskPosts] = useState(!!topic?.forbid_mask_posts);
  const [forbidDice, setForbidDice] = useState(!!topic?.forbid_dice);

  // Special section state
  const topicAuthorId = topic?.author?.user_id || topic?.author_id || '';
  const buildInitialAllowedUsers = () => {
    const fromServer = Array.isArray(topic?.allowed_posters_users)
      ? topic.allowed_posters_users
      : [];
    const list = fromServer.map((u) => ({
      id: u.id,
      nickname: u.nickname || u.id,
      avatar_url: u.avatar_url || '',
      role: u.role || '',
    }));
    if (topicAuthorId && !list.some((u) => u.id === topicAuthorId)) {
      list.unshift({
        id: topicAuthorId,
        nickname: topic?.author?.display_name || (topicAuthorId === user?.uid ? (profile?.nickname || user?.displayName) : topicAuthorId),
        avatar_url: topic?.author?.avatar_url || '',
      });
    }
    return list;
  };

  const [allowedPostersEnabled, setAllowedPostersEnabled] = useState(!!topic?.allowed_posters_enabled);
  const [allowedPostersUsers, setAllowedPostersUsers] = useState(buildInitialAllowedUsers);
  const [allowedRoles, setAllowedRoles] = useState(
    Array.isArray(topic?.allowed_roles) ? topic.allowed_roles : []
  );
  const [isGameTopic, setIsGameTopic] = useState(!!topic?.is_game_topic);
  const [replyMinChars, setReplyMinChars] = useState(
    topic?.reply_min_chars > 0 ? String(topic.reply_min_chars) : ''
  );
  const [replyMaxChars, setReplyMaxChars] = useState(
    topic?.reply_max_chars > 0 ? String(topic.reply_max_chars) : ''
  );
  const [forbidDeletePosts, setForbidDeletePosts] = useState(!!topic?.forbid_delete_posts);

  useEffect(() => {
    setFirstPostPinned(!!topic?.first_post_pinned);
    setShowCharCountChips(!!topic?.show_char_count_chips);
    setShowEditedNote(topic?.show_edited_note !== false);
    setShowProfileFields(Array.isArray(topic?.show_profile_fields) ? topic.show_profile_fields : []);
    setForbidMaskPosts(!!topic?.forbid_mask_posts);
    setForbidDice(!!topic?.forbid_dice);
    setAllowedPostersEnabled(!!topic?.allowed_posters_enabled);
    setAllowedPostersUsers(buildInitialAllowedUsers());
    setAllowedRoles(Array.isArray(topic?.allowed_roles) ? topic.allowed_roles : []);
    setIsGameTopic(!!topic?.is_game_topic);
    setReplyMinChars(topic?.reply_min_chars > 0 ? String(topic.reply_min_chars) : '');
    setReplyMaxChars(topic?.reply_max_chars > 0 ? String(topic.reply_max_chars) : '');
    setForbidDeletePosts(!!topic?.forbid_delete_posts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic?.id]);

  const isStaff = Boolean(
    profile?.role === 'root' ||
    profile?.role === 'admin' ||
    profile?.role === 'moderator' ||
    hasPermission?.(PERMISSIONS?.EDIT_OTHERS_TOPICS) ||
    hasPermission?.(PERMISSIONS?.MODERATE_CONTENT)
  );
  const canEditSpecial = typeof topic?.can_edit_special_settings === 'boolean'
    ? topic.can_edit_special_settings
    : (isStaff || (Boolean(user?.uid && topicAuthorId === user.uid) && Boolean(category?.show_special_settings)));

  const handleToggleProfileField = (fieldKey) => {
    setShowProfileFields((prev) => (
      prev.includes(fieldKey)
        ? prev.filter((k) => k !== fieldKey)
        : [...prev, fieldKey]
    ));
  };

  const handleToggleRole = (roleId) => {
    setAllowedRoles((prev) => (
      prev.includes(roleId)
        ? prev.filter((id) => id !== roleId)
        : [...prev, roleId]
    ));
  };

  const collectDisplay = () => ({
    first_post_pinned: Boolean(firstPostPinned),
    show_char_count_chips: Boolean(showCharCountChips),
    show_edited_note: Boolean(showEditedNote),
    show_profile_fields: showProfileFields,
    forbid_mask_posts: Boolean(forbidMaskPosts),
    forbid_dice: Boolean(forbidDice),
  });

  const collectSpecial = () => {
    const parsedMin = replyMinChars.trim() === '' ? 0 : Number.parseInt(replyMinChars, 10);
    const parsedMax = replyMaxChars.trim() === '' ? 0 : Number.parseInt(replyMaxChars, 10);
    if (
      !Number.isFinite(parsedMin) || parsedMin < 0 || parsedMin > 65536 ||
      !Number.isFinite(parsedMax) || parsedMax < 0 || parsedMax > 65536
    ) {
      return { error: 'topic_settings_invalid_bounds' };
    }
    if (parsedMax > 0 && parsedMin > parsedMax) {
      return { error: 'topic_settings_min_gt_max' };
    }

    const payload = {
      allowed_posters_enabled: Boolean(allowedPostersEnabled),
      allowed_posters: allowedPostersUsers.map((u) => u.id),
      allowed_roles: allowedRoles,
      reply_min_chars: parsedMin,
      reply_max_chars: parsedMax,
      forbid_delete_posts: Boolean(forbidDeletePosts),
    };
    if (settings?.enableGameTopics) {
      payload.is_game_topic = Boolean(isGameTopic);
    }
    return { payload };
  };

  // The form's single Save reads both sections through this method.
  // `special` is null when the Special section is not editable for this
  // viewer — the main save then leaves the special fields untouched.
  useImperativeHandle(ref, () => ({
    collectSettings: () => {
      const display = collectDisplay();
      if (!canEditSpecial) return { display, special: null };
      const special = collectSpecial();
      if (special.error) return { error: special.error };
      return { display, special: special.payload };
    },
  }));

  return (
    <div className="topic-settings-spoilers">
      <div className="topic-settings-spoiler">
        <SpoilerCard
          id="topic-display-settings"
          title={t('forum.topic_settings_display_title')}
          open={openDisplay}
          onToggle={() => setOpenDisplay((prev) => !prev)}
        >
          <label className="ui-switch" htmlFor="topic-setting-pin-first-post">
            <input
              type="checkbox"
              id="topic-setting-pin-first-post"
              className="ui-switch__input"
              checked={firstPostPinned}
              onChange={(e) => setFirstPostPinned(e.target.checked)}
            />
            <span>{t('forum.pin_first_post')}</span>
          </label>

          <label className="ui-switch" htmlFor="topic-setting-char-chips">
            <input
              type="checkbox"
              id="topic-setting-char-chips"
              className="ui-switch__input"
              checked={showCharCountChips}
              onChange={(e) => setShowCharCountChips(e.target.checked)}
            />
            <span>{t('forum.topic_setting_char_chips')}</span>
          </label>

          <label className="ui-switch" htmlFor="topic-setting-edited-note">
            <input
              type="checkbox"
              id="topic-setting-edited-note"
              className="ui-switch__input"
              checked={showEditedNote}
              onChange={(e) => setShowEditedNote(e.target.checked)}
            />
            <span>{t('forum.topic_setting_edited_note')}</span>
          </label>

          <label className="ui-switch" htmlFor="topic-setting-forbid-masks">
            <input
              type="checkbox"
              id="topic-setting-forbid-masks"
              className="ui-switch__input"
              checked={forbidMaskPosts}
              onChange={(e) => setForbidMaskPosts(e.target.checked)}
            />
            <span>{t('forum.topic_setting_forbid_masks')}</span>
          </label>

          <label className="ui-switch" htmlFor="topic-setting-forbid-dice">
            <input
              type="checkbox"
              id="topic-setting-forbid-dice"
              className="ui-switch__input"
              checked={forbidDice}
              onChange={(e) => setForbidDice(e.target.checked)}
            />
            <span>{t('forum.topic_setting_forbid_dice')}</span>
          </label>

          <div className="ui-form__group">
            <span className="ui-form__label">{t('forum.topic_setting_profile_fields')}</span>
            {availableProfileFields.length === 0 ? (
              <p className="ui-form__hint">{t('forum.topic_setting_profile_fields_empty')}</p>
            ) : (
              <div className="topic-settings-field-list">
                {availableProfileFields.map((field) => (
                  <label key={field.key} className="ui-switch" htmlFor={`topic-pf-${field.key}`}>
                    <input
                      type="checkbox"
                      id={`topic-pf-${field.key}`}
                      className="ui-switch__input"
                      checked={showProfileFields.includes(field.key)}
                      onChange={() => handleToggleProfileField(field.key)}
                    />
                    <span>{field.label || field.key}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </SpoilerCard>
      </div>

      {canEditSpecial && (
        <div className="topic-settings-spoiler">
          <SpoilerCard
            id="topic-special-settings"
            title={t('forum.topic_settings_special_title')}
            open={openSpecial}
            onToggle={() => setOpenSpecial((prev) => !prev)}
          >
            <div className="ui-form__group">
              <label className="ui-switch" htmlFor="topic-setting-allowed-posters-enabled">
                <input
                  type="checkbox"
                  id="topic-setting-allowed-posters-enabled"
                  className="ui-switch__input"
                  checked={allowedPostersEnabled}
                  onChange={(e) => setAllowedPostersEnabled(e.target.checked)}
                />
                <span>{t('forum.topic_setting_allowed_posters')}</span>
              </label>
              {allowedPostersEnabled && (
                <>
                  <UserMultiSelect
                    inputId="topic-allowed-posters-search"
                    selectedUsers={allowedPostersUsers}
                    onChange={setAllowedPostersUsers}
                    lockedUserIds={topicAuthorId ? [topicAuthorId] : []}
                    placeholder={t('forum.topic_setting_allowed_posters_placeholder')}
                    t={t}
                  />
                  {roles.length > 0 && (
                    <div className="ui-form__group">
                      <span className="ui-form__label">{t('forum.topic_setting_allowed_roles')}</span>
                      <div className="topic-settings-field-list">
                        {roles.map((role) => (
                          <label key={role.id} className="ui-switch" htmlFor={`topic-role-${role.id}`}>
                            <input
                              type="checkbox"
                              id={`topic-role-${role.id}`}
                              className="ui-switch__input"
                              checked={allowedRoles.includes(role.id)}
                              onChange={() => handleToggleRole(role.id)}
                            />
                            <span>{role.name || role.id}</span>
                          </label>
                        ))}
                      </div>
                      <p className="ui-form__hint">{t('forum.topic_setting_allowed_roles_hint')}</p>
                    </div>
                  )}
                </>
              )}
              <p className="ui-form__hint">{t('forum.topic_setting_allowed_posters_hint')}</p>
            </div>

            {settings?.enableGameTopics && (
              <div className="ui-form__group">
                <label className="ui-switch" htmlFor="topic-setting-game-topic">
                  <input
                    type="checkbox"
                    id="topic-setting-game-topic"
                    className="ui-switch__input"
                    checked={isGameTopic}
                    onChange={(e) => setIsGameTopic(e.target.checked)}
                  />
                  <span>{t('forum.topic_setting_game_topic')}</span>
                </label>
                <p className="ui-form__hint">{t('forum.topic_setting_game_topic_hint')}</p>
              </div>
            )}

            <div className="topic-settings-bounds">
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="topic-setting-min-chars">
                  {t('forum.topic_setting_min_chars')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={65536}
                  id="topic-setting-min-chars"
                  className="ui-form__control"
                  value={replyMinChars}
                  onChange={(e) => setReplyMinChars(e.target.value)}
                  placeholder={t('forum.topic_setting_chars_default_placeholder')}
                />
              </div>

              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="topic-setting-max-chars">
                  {t('forum.topic_setting_max_chars')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={65536}
                  id="topic-setting-max-chars"
                  className="ui-form__control"
                  value={replyMaxChars}
                  onChange={(e) => setReplyMaxChars(e.target.value)}
                  placeholder={t('forum.topic_setting_chars_default_placeholder')}
                />
              </div>
            </div>
            <p className="ui-form__hint">{t('forum.topic_setting_chars_hint')}</p>

            <label className="ui-switch" htmlFor="topic-setting-forbid-delete">
              <input
                type="checkbox"
                id="topic-setting-forbid-delete"
                className="ui-switch__input"
                checked={forbidDeletePosts}
                onChange={(e) => setForbidDeletePosts(e.target.checked)}
              />
              <span>{t('forum.topic_setting_forbid_delete')}</span>
            </label>
          </SpoilerCard>
        </div>
      )}
    </div>
  );
});

export default TopicExtendedSettingsSpoilers;

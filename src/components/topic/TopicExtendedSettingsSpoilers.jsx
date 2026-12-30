// @ts-check
import React, { useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react';
import SpoilerCard from '../common/SpoilerCard';
import UserMultiSelect from '../common/UserMultiSelect';
import RoleMultiSelect from '../common/RoleMultiSelect';
import { refreshRoles } from '../../api/admin';
import { useAuth } from '../../contexts/AuthProvider';

// The system roles the server always lets reply (isTopicStaff: root /
// admin / moderator, plus any role holding EDIT_OTHERS_TOPICS or
// MODERATE_CONTENT). Only the three system ids can be named here — the
// badge-only role list carries no permissions — but a custom role with
// those permissions passes server-side regardless of this list, exactly
// as the staff toggles used to behave. These three stay in the picker
// as locked chips: removing them would lie about who can post here.
const STAFF_ROLE_IDS = ['root', 'admin', 'moderator'];

/**
 * Two collapsed-by-default spoiler sections ("Display" and "Special") rendered
 * inside the opening-post inline editor, ABOVE the form's Save/Cancel buttons.
 * The sections have no Save buttons of their own: the form's single Save
 * collects both sections via the `collectSettings()` ref method and saves
 * everything — post, title/description, and all settings — in one go.
 */
const TopicExtendedSettingsSpoilers = forwardRef(
/**
 * @param {import('../../contracts/topic-selects').TopicSettingsProps} props
 * @param {React.ForwardedRef<import('../../contracts/topic-selects').TopicSettingsHandle>} ref
 */
function TopicExtendedSettingsSpoilers({
  topic,
  category,
  user,
  profile,
  settings,
  hasPermission,
  PERMISSIONS,
  availableProfileFields = [],
  isCreate = false,
  t,
}, ref) {
  /** @type {{roles: import('../../contracts/topic-selects').SelectRole[]}} */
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
  // The topic's own premoderation trigger (§1): a SPECIAL-group setting,
  // collected with the special fields so only a special-settings editor
  // (staff, or an author in a category that shows special settings) can
  // flip it — the server gates it the same way.
  const [requirePostApproval, setRequirePostApproval] = useState(!!topic?.require_post_approval);

  // Special section state
  // On the new-topic form there is no topic yet: the author-to-be is the
  // signed-in user, and the permission question is evaluated for the
  // category they are about to post in (the server applies the same
  // evaluation against a prospective topic record).
  const prospectiveAuthorId = user?.uid || '';
  const topicAuthorId = topic?.author?.user_id || topic?.author_id || (isCreate ? prospectiveAuthorId : '');
  const buildInitialAllowedUsers = () => {
    const fromServer = Array.isArray(topic?.allowed_posters_users)
      ? topic.allowed_posters_users
      : [];
    /** @type {import('../../contracts/topic-selects').SelectedUser[]} */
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

  // Staff roles are always in the allowed set and cannot be removed (see
  // STAFF_ROLE_IDS): the picker shows them as locked chips, and the save
  // sends them along with the picked roles.
  const lockedRoleIds = roles
    .filter((r) => STAFF_ROLE_IDS.includes(r?.id))
    .map((r) => r.id);
  const effectiveAllowedRoles = [...new Set([...allowedRoles, ...lockedRoleIds])];

  // The role list is fetched once per app load and refreshed only after a
  // panel mutation in the same tab — a role deleted in another tab would
  // otherwise keep showing here. Re-read the registry the first time the
  // Special section opens, so a deleted role is gone from the options.
  //
  // The re-read also arms the save guard in collectSpecial: ids the fresh
  // registry no longer knows are dropped from the payload instead of
  // failing the whole save with the server's unknown-role 400. The guard
  // only trusts a list that contains 'root': a failed read falls back to
  // DEFAULT_ROLES, which has no root, so without this check a failed
  // re-read could silently strip live custom roles from the topic.
  const specialRefreshedRef = useRef(false);
  /** @type {React.RefObject<Set<string> | null>} */
  const freshRoleIdsRef = useRef(null);
  useEffect(() => {
    if (openSpecial && !specialRefreshedRef.current) {
      specialRefreshedRef.current = true;
      refreshRoles()
        .then((list) => {
          if (Array.isArray(list) && list.some((r) => r?.id === 'root')) {
            freshRoleIdsRef.current = new Set(list.map((r) => r.id));
          }
        })
        .catch(() => {});
    }
  }, [openSpecial]);
  const [isGameTopic, setIsGameTopic] = useState(!!topic?.is_game_topic);
  const [replyMinChars, setReplyMinChars] = useState(
    Number(topic?.reply_min_chars) > 0 ? String(topic.reply_min_chars) : ''
  );
  const [replyMaxChars, setReplyMaxChars] = useState(
    Number(topic?.reply_max_chars) > 0 ? String(topic.reply_max_chars) : ''
  );
  const [forbidDeletePosts, setForbidDeletePosts] = useState(!!topic?.forbid_delete_posts);

  useEffect(() => {
    setFirstPostPinned(!!topic?.first_post_pinned);
    setShowCharCountChips(!!topic?.show_char_count_chips);
    setShowEditedNote(topic?.show_edited_note !== false);
    setShowProfileFields(Array.isArray(topic?.show_profile_fields) ? topic.show_profile_fields : []);
    setForbidMaskPosts(!!topic?.forbid_mask_posts);
    setForbidDice(!!topic?.forbid_dice);
    setRequirePostApproval(!!topic?.require_post_approval);
    setAllowedPostersEnabled(!!topic?.allowed_posters_enabled);
    setAllowedPostersUsers(buildInitialAllowedUsers());
    setAllowedRoles(Array.isArray(topic?.allowed_roles) ? topic.allowed_roles : []);
    setIsGameTopic(!!topic?.is_game_topic);
    setReplyMinChars(Number(topic?.reply_min_chars) > 0 ? String(topic.reply_min_chars) : '');
    setReplyMaxChars(Number(topic?.reply_max_chars) > 0 ? String(topic.reply_max_chars) : '');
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
    : (isStaff || (Boolean(user?.uid && topicAuthorId === user.uid) && Boolean(category?.show_special_settings)
      && Boolean(hasPermission?.(PERMISSIONS?.EDIT_SELF_TOPIC, { category }))));

  /** @param {string} fieldKey */
  const handleToggleProfileField = (fieldKey) => {
    setShowProfileFields((prev) => (
      prev.includes(fieldKey)
        ? prev.filter((k) => k !== fieldKey)
        : [...prev, fieldKey]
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

  /**
   * @returns {{error: 'topic_settings_invalid_bounds' | 'topic_settings_min_gt_max'}
   *   | {error?: never, payload: import('../../contracts/topic-selects').SpecialSettings}}
   */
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

    const freshRoleIds = freshRoleIdsRef.current;
    /** @type {import('../../contracts/topic-selects').SpecialSettings} */
    const payload = {
      // Only a real flip of the topic's own premoderation trigger is
      // sent. The stored value is false inside every category-mandated
      // topic (the category is stronger), so echoing the state back on
      // every first-post save read to the server as a deliberate "turn
      // it off" — for admins and ordinary authors alike. The server now
      // also tolerates the unchanged value (and exempts
      // moderate_content holders); not sending it is the honest shape
      // regardless.
      ...(settings?.enablePostPremoderation && Boolean(requirePostApproval) !== Boolean(topic?.require_post_approval)
        ? { require_post_approval: Boolean(requirePostApproval) }
        : {}),
      allowed_posters_enabled: Boolean(allowedPostersEnabled),
      allowed_posters: allowedPostersUsers.map((u) => u.id),
      // A role deleted after this topic was saved stays in the stored list
      // until the next save; sending it would fail the whole save with the
      // server's unknown-role 400. Drop ids the freshly read registry no
      // longer knows — when the re-read has not landed yet, send as-is.
      allowed_roles: freshRoleIds
        ? effectiveAllowedRoles.filter((id) => freshRoleIds.has(id))
        : effectiveAllowedRoles,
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
  // `display` is null on the same condition's mirror: when the viewer
  // may not edit display settings at all (guests and members without
  // edit_self_topic on the create form), collectDisplay's values must
  // never travel — the server refuses any present display key from
  // them, and the form's defaults are already the server's defaults.
  const canEditDisplay = isCreate
    ? Boolean(user?.uid && (isStaff || hasPermission?.(PERMISSIONS?.EDIT_SELF_TOPIC, { category })))
    : true;
  useImperativeHandle(ref, () => ({
    collectSettings: () => {
      const display = canEditDisplay ? collectDisplay() : null;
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
          <div className="ui-settings-list">
          <div className="ui-setting">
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
          </div>

          <div className="ui-setting">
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
          </div>

          <div className="ui-setting">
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
          </div>

          <div className="ui-setting">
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
          </div>

          <div className="ui-setting">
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
          </div>

          <div className="ui-setting">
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
                      <RoleMultiSelect
                        inputId="topic-allowed-roles-search"
                        roles={roles}
                        selectedRoleIds={effectiveAllowedRoles}
                        onChange={setAllowedRoles}
                        lockedRoleIds={lockedRoleIds}
                        placeholder={t('forum.topic_setting_allowed_roles_placeholder')}
                        t={t}
                      />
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

            <div className="ui-setting">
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
            </div>

            {settings?.enablePostPremoderation && (
              <div className="ui-setting">
              <label className="ui-switch" htmlFor="topic-setting-require-approval">
                <input
                  type="checkbox"
                  id="topic-setting-require-approval"
                  className="ui-switch__input"
                  checked={requirePostApproval}
                  onChange={(e) => setRequirePostApproval(e.target.checked)}
                />
                <span>{t('forum.topic_setting_require_approval')}</span>
              </label>
              </div>
            )}
          </SpoilerCard>
        </div>
      )}
    </div>
  );
});

export default TopicExtendedSettingsSpoilers;

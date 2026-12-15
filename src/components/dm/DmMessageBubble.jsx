import React from 'react';
import BBCode from '../common/BBCode';
import Timestamp from '../common/Timestamp';
import { useI18n } from '../../contexts/I18nProvider';

// DmMessageBubble — one message bubble (M4 extraction from
// DirectMessages). Edit state and handlers stay in the container;
// this component only paints one message in me/peer orientation.
const DmMessageBubble = ({
  message: msg,
  index,
  isMe,
  peerAvatarSrc,
  allConversationRolls,
  authorRole,
  editingMsgId,
  editingText,
  onEditingTextChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  editTextareaRef,
  onAdjustEditHeight,
}) => {
  const { t } = useI18n();
  const formatTs = (ts) => (ts ? <Timestamp date={ts} /> : '');
  return (
    <article
      key={msg.id || index}
      id={msg.id ? `dm-message-${msg.id}` : undefined}
      data-message-id={msg.id || undefined}
      data-message-sender={isMe ? 'me' : 'peer'}
      className={`dm-message ${isMe ? 'dm-message--me' : 'dm-message--peer'}`}
    >
      {!isMe && (
        <img
          src={peerAvatarSrc}
          alt=""
          className="dm-avatar dm-message__avatar"
          width="32"
          height="32"
        />
      )}
      <div
        className={`dm-chat-bubble ${isMe ? 'dm-bubble-me' : 'dm-bubble-peer'}`}
      >
        {/* Editing replaces the bubble in place, so the surrounding thread does not
            jump while somebody fixes a typo. */}
        {editingMsgId === msg.id ? (
          <div className="dm-message__edit">
            <textarea
              id="dm-edit-textarea"
              aria-label={t('dm.edit')}
              ref={editTextareaRef}
              className="ui-form__textarea dm-message__edit-textarea"
              value={editingText}
              onChange={(e) => {
                onEditingTextChange(e.target.value);
                onAdjustEditHeight?.();
              }}
              autoFocus
            />
            <div className="dm-message__edit-actions">
              <button
                type="button"
                className="ui-btn ui-btn--sm ui-btn--outline-secondary"
                onClick={onCancelEdit}
              >
                {t('dm.cancel')}
              </button>
              <button
                type="button"
                className="ui-btn ui-btn--sm ui-btn--primary"
                disabled={!editingText.trim()}
                onClick={() => onSaveEdit(msg)}
              >
                {t('dm.save')}
              </button>
            </div>
          </div>
        ) : (
          <>
            {msg.deleted ? (
              <div className="dm-message__deleted">
                {t('dm.message_deleted_short')}
              </div>
            ) : (
              <div className="dm-message__text">
                <BBCode rolls={allConversationRolls} isDM={true} authorRole={authorRole}>{msg.text}</BBCode>
              </div>
            )}
            <div className="dm-message__meta">
              {formatTs(msg.timestamp)}
              {/* An edited message says so. A client that cannot
                  show this should omit the marker rather than print
                  a raw timestamp. */}
              {msg.edited && !msg.deleted && (
                <span className="dm-message__edited">· {t('dm.edited_badge')}</span>
              )}
            </div>
            {/* Actions on YOUR OWN messages only. There is no
                permission key here and there must not be: the server
                decides by authorship, and a staff account gets no
                extra power inside somebody else's conversation.
                A tombstone offers neither action — there is no text
                left to correct. */}
            {isMe && !msg.deleted && editingMsgId !== msg.id && (
              <div className="dm-message__actions">
                <button
                  type="button"
                  className="ui-btn dm-bubble-action"
                  onClick={() => onStartEdit(msg)}
                >
                  {t('dm.edit')}
                </button>
                <button
                  type="button"
                  className="ui-btn dm-bubble-action"
                  onClick={() => onDelete(msg)}
                >
                  {t('common.delete')}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </article>
  );
};

export default DmMessageBubble;

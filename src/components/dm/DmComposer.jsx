import React from 'react';
import { Lock, Send } from 'lucide-react';
import RichEditor from '../common/RichEditor';
import ForumSpinner from '../common/ForumSpinner';
import { useI18n } from '../../contexts/I18nProvider';

// DmComposer — chat editor column (M4 extraction from
// DirectMessages). The container owns text/send state and the
// in-flight latch; this component only paints locked vs active editor.
const DmComposer = ({
  locked,
  lockedReason,
  messageText,
  onMessageTextChange,
  sending,
  onSend,
  computedMaxChars,
  showDice,
  editorRef,
}) => {
  const { t } = useI18n();
  if (locked) {
    return (
      <div className="dm-editor-col dm-editor-locked">
        <div className="dm-editor-locked__card">
          <Lock size={32} className="dm-editor-locked__icon" />
          <p className="dm-editor-locked__text">
            {lockedReason === 'deleted'
              ? t('dm.account_deleted')
              : lockedReason === 'banned'
                ? t('dm.user_banned')
                : t('dm.pending_cannot_start')}
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="dm-editor-col" id="dm-chat-composer">
      <div className="dm-editor-col__grow">
        <RichEditor
          ref={editorRef}
          id="dm-reply-editor"
          value={messageText}
          onChange={(e) => onMessageTextChange(e.target.value)}
          placeholder={t('dm.placeholder')}
          rows={4}
          autoResize={true}
          hideFooter={true}
          maxLength={computedMaxChars}
          showDice={showDice}
          hideDiceType={true}
          isEdit={false}
          showHide={false}
          smilesDropDirection="start"
          smilesFullWidth={false}
          onSubmit={onSend}
        />
      </div>
      <div className="dm-editor-col__actions">
        <button
          type="button"
          className="ui-btn ui-btn--primary dm-chat-send"
          onClick={onSend}
          disabled={sending || !messageText.trim()}
        >
          {sending ? <ForumSpinner size="sm" /> : <Send size={16} />}
          <span>{t('dm.send_button')}</span>
        </button>
        <div className={`dm-chat-send__counter${computedMaxChars && messageText.length >= computedMaxChars ? ' is-danger' : ''}`}>
          {computedMaxChars > 0
            ? `${messageText.length} / ${computedMaxChars}`
            : t('dm.chars_label', { count: messageText.length })}
        </div>
      </div>
    </div>
  );
};

export default DmComposer;

import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronDown, Lock, MessageCircle, Shield, Trash2 } from 'lucide-react';
import { TooltipTrigger } from '../common/Tooltip';
import ForumSpinner from '../common/ForumSpinner';
import ErrorCard from '../common/ErrorCard';
import DmMessageBubble from './DmMessageBubble';
import DmComposer from './DmComposer';
import { useI18n } from '../../contexts/I18nProvider';
import { useDesign } from '../../contexts/DesignProvider';
import { identityAvatar } from '../../utils/identity';

// DmChatWindow — open conversation window (M4 extraction from
// DirectMessages). Subscriptions, scroll bookkeeping, edit/send state
// and mutations stay in the container; every handler arrives by props.
const DmChatWindow = (props) => {
  const {
    mode,
    activeChatId,
    activePeer,
    resolvedDesignPlaceholder,
    chatError,
    loadingChat,
    visibleMessages,
    hasMoreOlder,
    loadingOlder,
    showScrollBottom,
    unreadBelowCount,
    onBack,
    onPromptDelete,
    onRetryChat,
    onLoadOlder,
    onScroll,
    onScrollToUnreadOrBottom,
    scrollContainerRef,
    messagesEndRef,
    myUid,
    profileRole,
    editingMsgId,
    editingText,
    onEditingTextChange,
    onStartEdit,
    onCancelEdit,
    onSaveEdit,
    onDeleteMessage,
    editTextareaRef,
    onAdjustEditHeight,
    composer,
    confirmModal,
  } = props;
  const { t } = useI18n();
  const { resolvedDesign } = useDesign();
  const placeholder = resolvedDesignPlaceholder ?? resolvedDesign?.placeholderNoAvatar;
  const peerAvatarSrc = identityAvatar({ name: activePeer.name || '', avatar: activePeer.avatar, customPlaceholder: placeholder, size: 32 });
  const peerAvatarFallback = identityAvatar({ name: activePeer.name || '', avatar: '', customPlaceholder: placeholder, size: 32 });
  const privacyNotice = (<div className="dm-privacy-notice"><Shield size={14} className="dm-privacy-notice__icon" /><span>{t('dm.privacy_notice')}</span></div>);
    return (
      <>
        <section
          id="dm-container"
          className="dm-container ui-card"
          data-dm-mode={mode === 'chat' ? 'chat' : 'inbox'}
        >
        {/* Header */}
        <header id="dm-chat-header">
          {mode === 'chat' ? (
            <Link to="/messages" className="dm-chat-header__back" aria-label={t('dm.inbox')}>
              <ArrowLeft size={18} color="#ffffff" />
            </Link>
          ) : (
            <button
              type="button"
              className="ui-btn dm-chat-header__back"
              aria-label={t('dm.inbox')}
              onClick={onBack}
            >
              <ArrowLeft size={18} color="#ffffff" />
            </button>
          )}
          <img
            src={peerAvatarSrc}
            alt=""
            className="dm-avatar"
            width="32"
            height="32"
            onError={(e) => { e.target.onerror = null; e.target.src = peerAvatarFallback; }}
          />
          <div className="dm-chat-header__peer">
            <Link to={`/profile/${activePeer.uid}`} className="dm-chat-header__name">
              {activePeer.name}
            </Link>
            <span className="dm-chat-header__private">
              <Lock size={11} color="#ffffff" />
              <span>{t('dm.encryption_badge')}</span>
            </span>
          </div>
          <TooltipTrigger content={t('dm.delete_conversation')}><button
 type="button"
 className="ui-btn ui-btn--link dm-chat-header__delete"
 onClick={(e) => onPromptDelete(activeChatId, e)}
 aria-label={t('dm.delete_conversation')}>
            <Trash2 size={17} />
          </button></TooltipTrigger>
        </header>

        {/* Two-column body: messages left, editor right — stacks vertically on mobile (see index.css) */}
        <div className="dm-chat-body">

          {/* Left: scrollable message feed with floating scroll-to-bottom button */}
          <div className="dm-messages-wrapper">
            <section id="dm-chat-messages" ref={scrollContainerRef} onScroll={onScroll} aria-label={t('dm.inbox')}>
            {privacyNotice}
            {chatError ? (
              <ErrorCard
                title={t('dm.failed_load_messages')}
                error={chatError}
                onRetry={onRetryChat}
              />
            ) : loadingChat ? (
              <ForumSpinner variant="block" labelKey="dm.loading" />
            ) : visibleMessages.length === 0 ? (
              <div className="dm-empty">
                <MessageCircle size={32} className="dm-empty__icon" />
                <p>{t('dm.empty_chat')}</p>
              </div>
            ) : (
              <div className="dm-chat-messages__feed">
                {hasMoreOlder && visibleMessages.length > 0 && (
                  <div className="dm-load-older">
                    <button
                      type="button"
                      className="ui-btn ui-btn--link dm-load-older__btn"
                      disabled={loadingOlder}
                      onClick={onLoadOlder}
                    >
                      {loadingOlder ? (
                        <>
                          <ForumSpinner size="sm" />
                          <span>{t('dm.loading')}</span>
                        </>
                      ) : (
                        <span>{t('dm.load_older')}</span>
                      )}
                    </button>
                  </div>
                )}
                {visibleMessages.map((msg, index) => (
                  <DmMessageBubble
                    key={msg.id || index}
                    message={msg}
                    index={index}
                    isMe={msg.sender_uid === myUid}
                    peerAvatarSrc={peerAvatarSrc}
                    allConversationRolls={visibleMessages.reduce((acc, m) => ({ ...acc, ...(m.rolls || {}) }), {})}
                    authorRole={msg.sender_uid === myUid ? profileRole : undefined}
                    editingMsgId={editingMsgId}
                    editingText={editingText}
                    onEditingTextChange={onEditingTextChange}
                    onStartEdit={onStartEdit}
                    onCancelEdit={onCancelEdit}
                    onSaveEdit={onSaveEdit}
                    onDelete={onDeleteMessage}
                    editTextareaRef={editTextareaRef}
                    onAdjustEditHeight={onAdjustEditHeight}
                  />
                ))}
                <div ref={messagesEndRef} />
              </div>
            )}
            </section>

            {/* Floating scroll-to-bottom / unread button */}
            {showScrollBottom && (
              <TooltipTrigger content={unreadBelowCount > 0
                  ? t('dm.unread_below', { count: unreadBelowCount })
                  : t('dm.scroll_to_bottom')}><button
 type="button"
 onClick={onScrollToUnreadOrBottom}
 className="ui-btn dm-scroll-bottom">
                <ChevronDown size={22} />
                {unreadBelowCount > 0 && (
                  <span className="ui-badge ui-badge--inline dm-scroll-bottom__badge">
                    {unreadBelowCount > 99 ? '99+' : unreadBelowCount}
                  </span>
                )}
              </button></TooltipTrigger>
            )}
          </div>

          {/* Right: editor column */}
          {composer}

        </div>
      </section>

      {confirmModal}
    </>
  );
};

export default DmChatWindow;

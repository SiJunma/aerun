import React from 'react';
import { Trash2 } from 'lucide-react';
import { TooltipTrigger } from '../common/Tooltip';
import Timestamp from '../common/Timestamp';
import { useI18n } from '../../contexts/I18nProvider';
import { useDesign } from '../../contexts/DesignProvider';
import { deletedDisplayName, identityAvatar } from '../../utils/identity';

// DmConversationRow — one inbox row (M4 extraction from
// DirectMessages). Open/delete handlers and identity helpers come from
// the container by props; no subscription or mutation here.
const DmConversationRow = ({ conversation: conv, myUid, onOpen, onPromptDelete }) => {
  const { t, lang } = useI18n();
  const { resolvedDesign } = useDesign();
  const formatDate = (ts) => (ts ? <Timestamp date={ts} /> : '');
    const peerUid = conv.participants?.find(p => p !== myUid);
    // peerName is what the row PRINTS (localized "Deleted user" when the
    // peer is gone); peerRawName is the value the avatar is seeded from.
    // The two must differ: seeding the avatar with the localized label
    // would give a deleted account a language-dependent initial. The raw
    // entry is empty for a removed peer, so the shared helper draws the
    // one neutral "U" in every surface and language (plan D1).
    const peerRawName = conv.participantNames?.[peerUid] || '';
    const peerName = peerRawName || deletedDisplayName(lang);
    const peerAvatar = conv.participantAvatars?.[peerUid] || '';
    const unreadCount = conv.unread?.[myUid] || 0;
    return (
      <article
        key={conv.id}
        id={`dm-conversation-${conv.id}`}
        data-conversation-id={conv.id}
        data-user-id={peerUid || undefined}
        className={`dm-conversation${unreadCount > 0 ? ' is-unread' : ''}${conv.__draft ? ' is-draft' : ''}`}
        onClick={() => { if (peerUid) onOpen(conv); }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && peerUid) { e.preventDefault(); onOpen(conv); } }}
      >
        <div className="dm-conversation__avatar-wrap">
          <img
            src={identityAvatar({
              name: peerRawName,
              avatar: peerAvatar,
              customPlaceholder: resolvedDesign?.placeholderNoAvatar,
              size: 44,
            })}
            alt=""
            className="dm-avatar"
            width="44"
            height="44"
            onError={(e) => {
              e.target.onerror = null;
              e.target.src = identityAvatar({
                name: peerRawName,
                avatar: '',
                customPlaceholder: resolvedDesign?.placeholderNoAvatar,
                size: 44,
              });
            }}
          />
          {unreadCount > 0 && (
            <span className="ui-badge ui-badge--inline dm-conversation__unread-badge">
              {unreadCount}
            </span>
          )}
        </div>
        <div className="dm-conversation__info">
          <div className="dm-conversation__head">
            <span className="dm-conversation__name">
              {peerName}
              {/* A draft says so inline, right after the name, so the
                  member never confuses an unsent draft for a real
                  thread with an empty preview. */}
              {conv.__draft && (
                <span className="dm-draft-badge">
                  {t('dm.draft_badge')}
                </span>
              )}
            </span>
            {/* The date shares the FIRST line with the name and never
                overlaps it: the name shrinks (truncate) while the
                date keeps its width (flex-shrink 0, nowrap). Below
                568px this span is hidden and the date moves to its
                own second line (.dm-conversation__date-mobile), so
                the timestamp is never printed twice. */}
            <span className="dm-conversation__date">
              {formatDate(conv.lastTimestamp)}
            </span>
          </div>
          {/* Second line on wider screens: the words of the last
              message, not a repeat of the date. Phones hide it —
              there the second line carries the timestamp instead. */}
          {conv.__draft ? (
            <p className="dm-conversation__preview dm-draft-preview">
              {t('dm.draft_preview')}
            </p>
          ) : (
            conv.lastMessage && (
              <p className="dm-conversation__preview">
                {conv.lastMessage}
              </p>
            )
          )}
          {/* Second line on phones only: when the last message
              arrived. Hidden above 568px, where the same date is
              already on the first line. */}
          <p className="dm-conversation__date-mobile">
            {formatDate(conv.lastTimestamp)}
          </p>
        </div>
        <TooltipTrigger content={t('dm.remove_for_me')}><button
  type="button"
  className="ui-btn dm-trash-btn"
  onClick={(e) => onPromptDelete(conv.id, e)}
  aria-label={t('dm.remove_for_me')}>
          <Trash2 size={16} />
        </button></TooltipTrigger>
      </article>
    );
};

export default DmConversationRow;

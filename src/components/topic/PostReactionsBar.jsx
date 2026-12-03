import React, { useRef, useState } from 'react';
import { SmilePlus } from 'lucide-react';
import { resolveReactionUrl } from '../../api/reactions';
import ReactionPicker from './ReactionPicker';

function formatReactorsTooltip(reaction, lang, t) {
  const label = reaction.label?.[lang] || reaction.label?.en || reaction.label?.ru || reaction.key;
  const users = Array.isArray(reaction.users) ? reaction.users : [];
  if (users.length === 0) return label;
  const names = users.map((u) => u.nickname).filter(Boolean).join(', ');
  const remaining = Math.max(0, (reaction.count || 0) - users.length);
  if (remaining > 0) {
    return `${label} — ${t('reactions.reacted_by')} ${names} ${t('reactions.and_more', { count: remaining })}`;
  }
  return `${label} — ${t('reactions.reacted_by')} ${names}`;
}

const PostReactionsBar = ({
  post,
  canReact,
  onToggleReaction,
  onOpenReactionsModal,
  lang,
  t,
}) => {
  const [pickerOpen, setPickerOpen] = useState(false);
  const addBtnRef = useRef(null);
  const longPressTimerRef = useRef(null);
  const longPressFiredRef = useRef(false);

  const reactions = Array.isArray(post?.reactions) ? post.reactions : [];
  if (reactions.length === 0 && !canReact) {
    return null;
  }

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchStart = (reactionKey) => {
    longPressFiredRef.current = false;
    clearLongPress();
    longPressTimerRef.current = setTimeout(() => {
      longPressFiredRef.current = true;
      onOpenReactionsModal?.(post, reactionKey);
    }, 500);
  };

  const handlePillClick = (reactionKey) => {
    if (longPressFiredRef.current) {
      longPressFiredRef.current = false;
      return;
    }
    if (canReact) {
      onToggleReaction?.(post, reactionKey);
    } else {
      onOpenReactionsModal?.(post, reactionKey);
    }
  };

  return (
    <div className="post-reactions-bar">
      {reactions.map((rx) => {
        const tooltipText = formatReactorsTooltip(rx, lang, t);
        const imgUrl = resolveReactionUrl(rx.image_url);
        const pillClasses = [
          'reaction-pill',
          rx.reacted_by_me ? 'is-reacted' : '',
          !canReact ? 'is-readonly' : '',
        ].filter(Boolean).join(' ');

        return (
          <div key={rx.key} className="reaction-pill-wrap">
            <button
              type="button"
              className={pillClasses}
              aria-pressed={Boolean(rx.reacted_by_me)}
              aria-label={tooltipText}
              onClick={() => handlePillClick(rx.key)}
              onTouchStart={() => handleTouchStart(rx.key)}
              onTouchEnd={clearLongPress}
              onTouchMove={clearLongPress}
              onTouchCancel={clearLongPress}
            >
              {imgUrl ? (
                <img
                  src={imgUrl}
                  alt={rx.label?.[lang] || rx.key}
                  className="reaction-pill__img"
                />
              ) : (
                <span className="reaction-pill__emoji">{rx.emoji || rx.key}</span>
              )}
              <span className="reaction-pill__count">{rx.count}</span>
            </button>
            <div className="reaction-tooltip" role="tooltip">
              {tooltipText}
            </div>
          </div>
        );
      })}

      {canReact && (
        <button
          ref={addBtnRef}
          type="button"
          className={`reaction-add-btn ${pickerOpen ? 'is-open' : ''}`}
          title={t('reactions.add')}
          aria-label={t('reactions.add')}
          aria-expanded={pickerOpen}
          onClick={() => setPickerOpen((prev) => !prev)}
        >
          <SmilePlus size={15} />
        </button>
      )}

      {pickerOpen && canReact && (
        <ReactionPicker
          anchorRef={addBtnRef}
          onSelect={(reactionKey) => onToggleReaction?.(post, reactionKey)}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
};

export default PostReactionsBar;

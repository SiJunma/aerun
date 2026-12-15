import React from 'react';
import { TooltipTrigger } from './Tooltip';
import { Copy } from 'lucide-react';
import { buildPostQuoteText } from '../../utils/quote';

/**
 * Universal "Copy for quote" button rendered in the post footer actions group
 * whenever replying into the topic is not available (locked topic, missing
 * POST_REPLY right, or topic restricted by allowed_posters).
 */
export default function CopyQuoteButton({
  post,
  topicId,
  authorName,
  showToast,
  t,
}) {
  const handleCopyQuote = async () => {
    const quoteText = buildPostQuoteText({ post, topicId, authorName });
    if (!quoteText) return;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(quoteText);
      } else {
        const area = document.createElement('textarea');
        area.value = quoteText;
        area.setAttribute('readonly', '');
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      window.getSelection?.()?.removeAllRanges?.();
      showToast?.(t?.('forum.quote_copied') || 'Quote copied to clipboard', 'success');
    } catch {
      showToast?.(t?.('forum.quote_copy_failed') || 'Failed to copy quote', 'danger');
    }
  };

  return (
    <TooltipTrigger content={t?.('forum.copy_quote_action') || 'Copy for quote'}><button
 type="button"
 className="ui-btn footer-link footer-link--quote footer-link--icon"
 onClick={handleCopyQuote}
 aria-label={t?.('forum.copy_quote_action') || 'Copy for quote'}>
      <Copy size={16} aria-hidden="true" />
      <span className="footer-link__label">{t?.('forum.copy_quote_action') || 'Copy for quote'}</span>
    </button></TooltipTrigger>
  );
}

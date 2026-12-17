/**
 * Strip nested `[quote]...[/quote]` blocks from text before embedding it inside
 * a new quote block.
 */
export const stripQuotes = (text) => {
  if (!text) return '';
  let result = '';
  let depth = 0;
  const regex = /\[(\/?)(quote)(?:[\s=][^\]]*)?\]/gi;
  let match;
  let lastIndex = 0;
  while ((match = regex.exec(text)) !== null) {
    if (depth === 0) {
      result += text.substring(lastIndex, match.index);
    }
    if (match[1] === '/') {
      depth = Math.max(0, depth - 1);
    } else {
      depth++;
    }
    lastIndex = regex.lastIndex;
  }
  if (depth === 0) {
    result += text.substring(lastIndex);
  }
  return result.trim();
};

/**
 * Build a BBCode `[quote="#p{id},t{topicId},{author}"]...[/quote]` snippet
 * from the active window selection (if any) or the full post body, expanding
 * `[roll=...]` throws and stripping nested quotes.
 */
export const buildPostQuoteText = ({ post, topicId, authorName }) => {
  if (!post) return '';
  const selectedText = typeof window !== 'undefined'
    ? (window.getSelection?.()?.toString().trim() || '')
    : '';
  const author = authorName || post.author?.display_name || 'User';
  let content = selectedText || post.content || '';

  if (post.rolls) {
    content = content.replace(/\[roll=([a-z0-9_]+)\]/gi, (match, rId) => {
      const r = post.rolls[rId];
      if (r) {
        return `[b]🎲 ${r.comment ? `${r.comment}: ` : ''}${r.value} из ${r.sides}[/b]`;
      }
      return match;
    });
  }

  const cleanContent = stripQuotes(content);
  const safeAuthor = author.replace(/[\]\r\n=]/g, '');
  // A scheduled post (or draft) has no published post id to link to: quoting
  // it inserts the text under the author's name WITHOUT the #p<id> anchor,
  // so the quote header renders as plain text instead of a broken link to a
  // post that does not exist yet (concept §3).
  if (post.is_scheduled || post.is_draft) {
    return `[quote="${safeAuthor}"]\n${cleanContent}\n[/quote]\n`;
  }
  return `[quote="#p${post.id},t${topicId},${safeAuthor}"]\n${cleanContent}\n[/quote]\n`;
};

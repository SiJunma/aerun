import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import ForumAuthorAvatar from '../common/ForumAuthorAvatar';
import ForumAuthorName from '../common/ForumAuthorName';
import ForumCharacterBadge from '../common/ForumCharacterBadge';
import ForumRoleBadge from '../common/ForumRoleBadge';
import Timestamp from '../common/Timestamp';
import { useI18n } from '../../contexts/I18nProvider';
import { resolveField } from '../../utils/text';

/**
 * One `as=posts` search result: breadcrumbs, highlighted title, AuthorRef
 * byline (avatar/name/mask/role badges), snippet with <mark> highlights
 * (server-generated, sanitized before it left the backend), and the
 * deep-link into the topic with ?highlight= for the target-post pulse.
 */
const SearchPostCard = ({ item, highlightQuery = '' }) => {
  const { t, lang } = useI18n();
  const author = item.author || {};
  const categoryName = resolveField(item.category_name, lang);
  const query = encodeURIComponent(highlightQuery || '');
  const postLink = `/topic/${item.topic_id}?post=${item.id}${query ? `&highlight=${query}` : ''}`;

  // The snippet carries server-emitted <mark class="search-highlight"> and
  // nothing else textual; render it via dangerouslySetInnerHTML guarded by
  // the fact the backend strips all markup except that one tag. The title
  // highlight is the same single-tag case. Both are escaped server-side.
  const titleHtml = item.highlighted_title || item.topic_title || '';

  return (
    <article className="search-result-card">
      <header className="search-result-header">
        <nav className="search-result-crumbs" aria-label="breadcrumb">
          {item.category_id && (
            <>
              <Link to={`/category/${item.category_id}`} className="search-result-crumb">
                {categoryName || item.category_id}
              </Link>
              <span className="search-result-crumb-sep" aria-hidden="true">»</span>
            </>
          )}
          <Link to={`/topic/${item.topic_id}`} className="search-result-crumb">
            <span dangerouslySetInnerHTML={{ __html: titleHtml }} />
          </Link>
        </nav>
        <Link to={postLink} className="search-result-goto">
          <span>{t('search.go_to_post')}</span>
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </header>

      <div className="search-result-author">
        <ForumAuthorAvatar author={author} size={32} />
        <span className="search-result-author__names">
          <ForumAuthorName author={author} />
          {author.character_id && (
            <ForumCharacterBadge
              characterName={author.character_name || author.display_name}
              ownerName={author.user_id ? author.display_name : ''}
              size="sm"
              hideTooltip
            />
          )}
        </span>
        {author.role_id && author.kind === 'account' && (
          <ForumRoleBadge roleId={author.role_id} status={author.status} />
        )}
        {item.created && (
          <span className="search-result-date">
            <Timestamp date={item.created} />
          </span>
        )}
      </div>

      <p className="search-result-content">
        <span dangerouslySetInnerHTML={{ __html: item.snippet || '' }} />
      </p>
    </article>
  );
};

export default SearchPostCard;

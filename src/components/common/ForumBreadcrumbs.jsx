import React from 'react';
import { Link } from 'react-router-dom';
import { useForumTitle } from '../../hooks/useForumTitle';
import { TooltipTrigger } from './Tooltip';

/**
 * Reusable Breadcrumbs component for Aerun Forum.
 * @param {object} props
 * @param {Array<{label: React.ReactNode, to?: string, active?: boolean}>} [props.items]
 * @param {string} [props.className]
 *
 * The first crumb is the forum's own name, linking home — NOT the generic
 * dictionary "Home" label. The name used to sit as text in the top navbar,
 * where a long title squeezed the nav links (and the maintenance chip /
 * user actions) off narrow screens; the crumbs wrap and the first item
 * ellipsises instead (see forum-breadcrumbs.css), so a long name degrades
 * gracefully there. The navbar brand text is gone — on the home page the
 * name is the <h1> in Layout, everywhere else it is this crumb.
 */
const ForumBreadcrumbs = ({ items = [], className = '' }) => {
  const forumTitle = useForumTitle();

  return (
    <ol className={`forum-breadcrumbs ${className}`.trim()}>
      <li className="breadcrumb-item breadcrumb-item--forum">
        <TooltipTrigger content={forumTitle}>
          <Link to="/">{forumTitle}</Link>
        </TooltipTrigger>
      </li>
      {items.map((item, index) => (
        <li
          key={index}
          className={`breadcrumb-item${item.active ? ' active' : ''}`}
          aria-current={item.active ? 'page' : undefined}
        >
          {item.active ? item.label : <Link to={item.to}>{item.label}</Link>}
        </li>
      ))}
    </ol>
  );
};

export default ForumBreadcrumbs;

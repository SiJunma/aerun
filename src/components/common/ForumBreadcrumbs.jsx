import React from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * Reusable Breadcrumbs component for Aerun Forum.
 * @param {Array} items - Array of breadcrumb items: { label, to, active }
 */
const ForumBreadcrumbs = ({ items = [], className = '' }) => {
  const { t } = useI18n();

  return (
    <ol className={`forum-breadcrumbs ${className}`.trim()}>
      <li className="breadcrumb-item">
        <Link to="/">{t('nav.home')}</Link>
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

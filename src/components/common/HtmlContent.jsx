import React from 'react';
import { useNavigate } from 'react-router-dom';
import { sanitizeHtml } from '../../utils/text';

/**
 * Admin-authored HTML (category descriptions): sanitised markup where
 * same-site links navigate through the router instead of reloading.
 * External links keep the browser default.
 */
export default function HtmlContent({ html, className }) {
  const navigate = useNavigate();
  const onClick = (event) => {
    const anchor = event.target.closest?.('a[href]');
    if (!anchor || event.defaultPrevented) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const href = anchor.getAttribute('href') || '';
    if (!href.startsWith('/') || href.startsWith('//')) return;
    event.preventDefault();
    navigate(href);
  };
  return (
    <div
      className={className}
      onClick={onClick}
      dangerouslySetInnerHTML={{ __html: sanitizeHtml(html) }}
    />
  );
}

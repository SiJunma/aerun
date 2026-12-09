import React from 'react';
import { useDesign } from '../../contexts/DesignProvider';
import { resolveAvatarUrl } from '../../api/avatars';
import './ForumSpinner.css';

const SIZES = ['sm', 'md', 'lg'];

// Rotation rule for a custom spinner image: GIF, WebP and SVG are shown
// as-is (they can carry their own animation — an SVG animates inside the
// file itself), while PNG and JPEG rotate with the shared `aerun-spin`
// keyframes — a static logo must still read as loading. The check runs
// on the path part of the URL only, so a query string or a cache-busting
// tail cannot hide the extension.
const isAnimatedFormat = (url) => {
  if (!url) return false;
  const path = String(url).split(/[?#]/)[0].toLowerCase();
  if (path.startsWith('data:image/gif') || path.startsWith('data:image/webp') || path.startsWith('data:image/svg')) return true;
  return path.endsWith('.gif') || path.endsWith('.webp') || path.endsWith('.svg');
};

/**
 * ForumSpinner is the forum's single loading spinner: a CSS ring by
 * default, or the custom spinner image resolved for the active design
 * (forum default, overridable per design card) when one is set.
 *
 * It reads the resolved design through useDesign() and never crashes when
 * the design context is absent (for example before the providers mount):
 * without a context, or without a spinner URL, it renders the CSS ring.
 * Sizes: sm (1rem, for buttons), md (2rem, section loading), lg (3rem,
 * full-page loading).
 */
const ForumSpinner = ({ size = 'md', className = '' }) => {
  const design = useDesign();
  const spinnerUrl = resolveAvatarUrl(design?.resolvedDesign?.spinnerUrl || '') || '';
  const sizeClass = SIZES.includes(size) ? `forum-spinner--${size}` : 'forum-spinner--md';
  const classes = `forum-spinner ${sizeClass}${className ? ` ${className}` : ''}`;

  if (spinnerUrl) {
    return (
      <span className={classes} role="status">
        <img
          src={spinnerUrl}
          alt=""
          aria-hidden="true"
          className={`forum-spinner__img${isAnimatedFormat(spinnerUrl) ? '' : ' forum-spinner__img--rotating'}`}
        />
        <span className="forum-spinner__sr-only">Loading...</span>
      </span>
    );
  }

  return (
    <span className={`${classes} forum-spinner--ring`} role="status">
      <span className="forum-spinner__sr-only">Loading...</span>
    </span>
  );
};

export default ForumSpinner;

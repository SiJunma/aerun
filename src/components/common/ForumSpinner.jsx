import React from 'react';
import { useDesign } from '../../contexts/DesignProvider';
import { useI18nOptional } from '../../contexts/I18nProvider';
import { resolveAvatarUrl } from '../../api/avatars';
import { translations } from '../../i18n/dictionary';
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
 *
 * Variants:
 * - default (inline): a bare spinner glyph for buttons and inline rows.
 * - block: the one universal page/section loading state — a centred
 *   column with the spinner at 56px and the label under it. `labelKey`
 *   resolves through the dictionary; `label` wins when both are given.
 *   Use this everywhere a whole page, section or modal body is loading —
 *   never hand-roll a spinner + text pair at a call site again.
 */
// Resolve a dictionary path against one language table (the same walk the
// I18nProvider's `t` does, minus interpolation — labels carry no params).
const lookupLabel = (lang, path) => {
  let result = translations[lang];
  for (const key of path.split('.')) {
    if (result) result = result[key];
  }
  return typeof result === 'string' && result ? result : '';
};

const ForumSpinner = ({ size = 'md', className = '', variant = 'inline', label = '', labelKey = '' }) => {
  const design = useDesign();
  // Optional on purpose: the boot preloader renders this component ABOVE
  // I18nProvider (AuthProvider mounts it, main.jsx nests I18nProvider
  // below), where the throwing useI18n would crash the splash screen.
  // Without a provider the label resolves from the dictionary's English
  // table directly, and a literal `label` needs no provider at all.
  const i18n = useI18nOptional();
  const spinnerUrl = resolveAvatarUrl(design?.resolvedDesign?.spinnerUrl || '') || '';
  const sizeClass = SIZES.includes(size) ? `forum-spinner--${size}` : 'forum-spinner--md';
  const classes = `forum-spinner ${sizeClass}${className ? ` ${className}` : ''}`;

  const glyph = spinnerUrl ? (
    <span className={classes}>
      <img
        src={spinnerUrl}
        alt=""
        aria-hidden="true"
        className={`forum-spinner__img${isAnimatedFormat(spinnerUrl) ? '' : ' forum-spinner__img--rotating'}`}
      />
    </span>
  ) : (
    <span className={`${classes} forum-spinner--ring`} />
  );

  if (variant === 'block') {
    const text = label
      || (labelKey ? (i18n ? i18n.t(labelKey) : lookupLabel('en', labelKey)) : '');
    return (
      <div className="forum-spinner-block" role="status">
        <span className="forum-spinner-block__glyph">{glyph}</span>
        {text ? (
          <span className="forum-spinner-block__label">{text}</span>
        ) : (
          <span className="forum-spinner__sr-only">Loading...</span>
        )}
      </div>
    );
  }

  return (
    <span role="status">
      {glyph}
      <span className="forum-spinner__sr-only">Loading...</span>
    </span>
  );
};

export default ForumSpinner;

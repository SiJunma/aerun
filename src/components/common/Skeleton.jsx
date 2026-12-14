import React from 'react';

/**
 * Reusable Skeleton component for loading states.
 * Uses existing CSS classes from index.css.
 *
 * `count` renders that many identical strips (e.g. a two-line text block);
 * a single strip is the default and renders exactly as before.
 *
 * PropTypes lived in the removed `prop-types` package (it arrived
 * transitively through react-bootstrap; Sprint J) — the shapes are
 * documented in the JSDoc below instead:
 * width/height: string|number, variant: 'text'|'circle'|'rect'|
 * 'badge'|'avatar', className: string, style: object, count: number.
 */
const Skeleton = ({ width, height, variant, className = '', style = {}, count = 1 }) => {
  const baseClass = 'skeleton';
  const variantClass = variant ? `skeleton-${variant}` : '';

  const combinedStyle = {
    width: width || undefined,
    height: height || undefined,
    ...style
  };

  const lines = Math.max(1, Math.floor(count) || 1);

  return (
    <>
      {Array.from({ length: lines }, (_, i) => (
        <div
          key={i}
          className={`${baseClass} ${variantClass} ${className}`}
          style={combinedStyle}
        />
      ))}
    </>
  );
};

export default Skeleton;

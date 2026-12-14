import React from 'react';
import PropTypes from 'prop-types';

/**
 * Reusable Skeleton component for loading states.
 * Uses existing CSS classes from index.css.
 *
 * `count` renders that many identical strips (e.g. a two-line text block);
 * a single strip is the default and renders exactly as before.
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

Skeleton.propTypes = {
  width: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  height: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  variant: PropTypes.oneOf(['text', 'circle', 'rect', 'badge', 'avatar']),
  className: PropTypes.string,
  style: PropTypes.object,
  count: PropTypes.number
};

export default Skeleton;

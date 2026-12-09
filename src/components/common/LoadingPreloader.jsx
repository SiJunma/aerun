import React from 'react';
import ForumSpinner from './ForumSpinner';

const LoadingPreloader = () => {
  return (
    <div className="preloader-overlay">
      <div className="preloader-logo">Aerun</div>
      {/* The forum's single loading spinner: the design's custom image
          when one is set (animated GIF/WebP play as-is, statics rotate),
          the CSS ring otherwise. A bare CSS div here meant an uploaded
          animated spinner never appeared on the boot screen. */}
      <ForumSpinner size="lg" />
      <div className="preloader-text">Initializing Forum</div>
    </div>
  );
};

export default LoadingPreloader;

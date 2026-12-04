import React, { useLayoutEffect, useRef } from 'react';
import ReactDOM from 'react-dom';

/**
 * Tooltip — the shared tooltip bubble, same look as the reaction tooltip
 * (which composes the .tooltip-bubble class).
 *
 * A controlled, portal-based bubble anchored to a DOM element: it follows
 * the anchor on scroll/resize, flips below it when there is no room above,
 * and asks to close (onClose) when the anchor leaves the viewport. Pointer
 * events pass through the bubble, so a tap anywhere outside the anchor
 * reaches the page — the caller dismisses it on that tap (see
 * useChartTooltip). Unlike the CSS-only reaction tooltip, this one works
 * on touch devices: it opens on tap, not on hover.
 *
 * Props:
 *  - anchorEl {Element|null} — the element the bubble points at
 *  - onClose  {function}     — called when the bubble should close
 *  - children {ReactNode}    — the bubble text/content
 */
export default function Tooltip({ anchorEl, onClose, children }) {
  const bubbleRef = useRef(null);

  useLayoutEffect(() => {
    const bubble = bubbleRef.current;
    if (!bubble || !anchorEl) return;

    const place = () => {
      const rect = anchorEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) {
        onClose?.();
        return;
      }
      const bubbleWidth = bubble.offsetWidth;
      const bubbleHeight = bubble.offsetHeight;
      const centerX = rect.left + rect.width / 2;
      const left = Math.min(
        Math.max(centerX, bubbleWidth / 2 + 8),
        vw - bubbleWidth / 2 - 8
      );
      const aboveTop = rect.top - bubbleHeight - 8;
      const top = aboveTop >= 8 ? aboveTop : rect.bottom + 8;
      bubble.style.setProperty('--tooltip-left', `${Math.round(left)}px`);
      bubble.style.setProperty('--tooltip-top', `${Math.round(top)}px`);
    };

    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchorEl, onClose, children]);

  if (!anchorEl) return null;

  return ReactDOM.createPortal(
    <div ref={bubbleRef} className="tooltip-bubble tooltip-bubble--fixed" role="tooltip">
      {children}
    </div>,
    document.body
  );
}

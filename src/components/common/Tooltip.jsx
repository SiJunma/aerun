import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { usePortalTarget } from '../../contexts/PortalTargetContext';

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
 *  - placement {'top'|'bottom'} — preferred side (default 'top'); flips
 *                                 when the bubble would leave the viewport
 *  - children {ReactNode}    — the bubble text/content
 */
export default function Tooltip({ anchorEl, onClose, children, placement = 'top' }) {
  const bubbleRef = useRef(null);
  const portalTarget = usePortalTarget();

  useLayoutEffect(() => {
    const bubble = bubbleRef.current;
    if (!bubble || !anchorEl) return;
    const targetWin = portalTarget?.ownerDocument?.defaultView || window;

    const place = () => {
      const rect = anchorEl.getBoundingClientRect();
      const vw = targetWin.innerWidth;
      const vh = targetWin.innerHeight;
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
      const belowTop = rect.bottom + 8;
      const top = placement === 'bottom'
        ? (belowTop + bubbleHeight <= vh - 8 ? belowTop : aboveTop)
        : (aboveTop >= 8 ? aboveTop : belowTop);
      bubble.style.setProperty('--tooltip-left', `${Math.round(left)}px`);
      bubble.style.setProperty('--tooltip-top', `${Math.round(top)}px`);
    };

    place();
    targetWin.addEventListener('resize', place);
    targetWin.addEventListener('scroll', place, true);
    return () => {
      targetWin.removeEventListener('resize', place);
      targetWin.removeEventListener('scroll', place, true);
    };
  }, [anchorEl, onClose, children, placement, portalTarget]);

  if (!anchorEl || !portalTarget) return null;

  return ReactDOM.createPortal(
    <div ref={bubbleRef} className="tooltip-bubble tooltip-bubble--fixed" role="tooltip">
      {children}
    </div>,
    portalTarget
  );
}

/**
 * TooltipTrigger — the hover/focus wrapper around the same bubble.
 *
 * THE sanctioned replacement for the native `title` attribute (scripts/
 * check-tooltip.mjs bans DOM `title` outside an allowlist: the OS bubble
 * ignores max-width, theming and timing — see the Apply button in
 * CodeEditor, whose hint rendered as one unbroken viewport-wide line).
 * Wraps a single child element; on hover/focus (after `delay`) the bubble
 * portals to <body>, anchored to the child's rect, clamped to the viewport
 * and to the bubble's own max-width (.tooltip-bubble, 260px). The child
 * never carries a native `title`; while open it gets `aria-describedby`
 * pointing at the bubble.
 *
 * Props:
 *  - content   {ReactNode}          — hint text (empty/null = plain child)
 *  - placement {'top'|'bottom'}     — default 'top'; flips on overflow
 *  - delay     {number}             — ms before showing (default 300)
 *  - children  {ReactElement}       — single element; its own hover/focus
 *                                     handlers still run
 */
export function TooltipTrigger({ content, placement = 'top', delay = 300, children }) {
  const hostRef = useRef(null);
  const timerRef = useRef(null);
  // After a tap/click the tooltip stays down until the pointer leaves
  // or focus moves on: the tap usually opens a modal or a dropdown,
  // and the bubble (z-index above both) would cover it — on touch the
  // focus event after pointerdown would otherwise re-open it right
  // over the modal (owner, 2026-12-28).
  const suppressedRef = useRef(false);
  const [anchorEl, setAnchorEl] = useState(null);
  const [open, setOpen] = useState(false);
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const tipId = `ui-tooltip-${reactId}`;

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const show = useCallback(() => {
    if (!content || suppressedRef.current) return;
    clearTimer();
    const openNow = () => {
      // Хост — display:contents (своего бокса нет), поэтому якорь — первый
      // потомок-элемент; у самого хоста rect нулевой.
      const host = hostRef.current;
      setAnchorEl(host?.firstElementChild || host);
      setOpen(true);
    };
    if (delay > 0) {
      timerRef.current = setTimeout(openNow, delay);
    } else {
      openNow();
    }
  }, [content, delay, clearTimer]);

  const hide = useCallback(() => {
    clearTimer();
    setOpen(false);
    setAnchorEl(null);
  }, [clearTimer]);

  const dismissForActivation = useCallback(() => {
    suppressedRef.current = true;
    hide();
  }, [hide]);

  const releaseSuppression = useCallback(() => {
    suppressedRef.current = false;
    hide();
  }, [hide]);

  useEffect(() => () => clearTimer(), [clearTimer]);

  if (!content) {
    return children ?? null;
  }

  // Хост-span для событий и якоря: события всплывают с ребёнка на хост,
  // якорь — первый потомок (lint запрещает ref-клонирование в рендере).
  // aria-describedby при этом живёт на самом ребёнке, а не на хосте:
  // хост — display:contents, у него нет бокса и роли, и скринридер не
  // связывает описание с фокусируемым элементом. Клонирование только
  // добавляет/расширяет aria-describedby, существующие пропсы ребёнка
  // (включая его собственный aria-describedby) сохраняются; не-элемент
  // (текст) остаётся как есть, с описанием на хосте как запасным путём.
  const describedChild = React.isValidElement(children)
    ? React.cloneElement(children, {
        'aria-describedby': open
          ? [children.props['aria-describedby'], tipId].filter(Boolean).join(' ')
          : children.props['aria-describedby'],
      })
    : children;
  return (
    <span
      ref={hostRef}
      data-tooltip-host=""
      aria-describedby={open && !React.isValidElement(children) ? tipId : undefined}
      onMouseEnter={show}
      onMouseLeave={releaseSuppression}
      onFocus={show}
      onBlur={releaseSuppression}
      onPointerDown={dismissForActivation}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') dismissForActivation();
      }}
    >
      {describedChild}
      {open && anchorEl && (
        <Tooltip anchorEl={anchorEl} onClose={hide} placement={placement}>
          <span id={tipId}>{content}</span>
        </Tooltip>
      )}
    </span>
  );
}

import { useState, useEffect, useCallback } from 'react';

/**
 * useChartTooltip — open state for the custom chart tooltips.
 *
 * Tap/click a bar to show its tooltip, tap the same bar again (or anywhere
 * else, or Escape) to hide it. On hover-capable devices the tooltip also
 * opens on mouse enter and closes on mouse leave; on touch devices hover
 * is disabled, so a tap is the only way in — that is what makes the chart
 * tooltips work on mobile, where the old SVG <title> tooltips never fired.
 *
 * Returns:
 *  - tooltip   {{ el, text } | null} — pass to the shared <Tooltip>
 *  - show      (event, text)         — tap/click: toggles the tooltip
 *  - showHover (event, text)         — hover: opens, never toggles
 *  - hide      ()                    — closes the tooltip
 */
export default function useChartTooltip() {
  const [tooltip, setTooltip] = useState(null);
  const [canHover] = useState(() => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: hover)').matches
  ));

  const show = useCallback((event, text) => {
    const el = event.currentTarget;
    setTooltip((prev) => (prev && prev.el === el ? null : { el, text }));
  }, []);

  const showHover = useCallback((event, text) => {
    if (!canHover) return;
    const el = event.currentTarget;
    setTooltip((prev) => (prev && prev.el === el ? prev : { el, text }));
  }, [canHover]);

  const hide = useCallback(() => setTooltip(null), []);

  useEffect(() => {
    if (!tooltip) return;
    const onPointerDown = (e) => {
      if (tooltip.el && !tooltip.el.contains(e.target)) hide();
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') hide();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [tooltip, hide]);

  return { tooltip, show, showHover, hide };
}

// @ts-check
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePortalTarget } from '../../contexts/PortalTargetContext';

// ── Nested-modal stack ────────────────────────────────────────────────────────
// Every OPEN ForumModal registers here. The stack is what makes nesting safe:
//   - Escape closes only the TOP modal (each instance used to listen on its
//     own and one press closed the whole nest);
//   - the body scroll lock is counted: released only when the stack empties
//     (closing an inner modal must not unlock the page under its parent);
//   - focus returns down the stack: each modal remembers the element focused
//     at ITS open time, which for a nested modal is inside its parent —
//     restoring in LIFO order lands focus back in the parent, not on the page.
// Focus-trap is enforced by the top instance only (see the effect below).
/** @type {object[]} */
const modalStack = [];
const MODAL_FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function releaseBodyLockIfLast(targetBody = document.body) {
  if (modalStack.length > 0 || !targetBody) return;
  targetBody.style.overflow = '';
  targetBody.classList.remove('overflow-hidden');
}

/**
 * Unified Modal component for Aerun Forum — the ONLY sanctioned way to render
 * a modal in this project (scripts/check-no-raw-modal.mjs enforces it).
 *
 * WHY `if (!show) return null` INSTEAD OF `<Modal show={show}>`.
 * react-bootstrap closes a `<Modal show={show}>` through an exit transition,
 * and that transition is a single point of failure: DialogTransition passes
 * `timeout: null`, so the modal node is only unmounted — and body.modal-open
 * only released — when a CSS `transitionend` (plus dom-helpers' fallback
 * timer) delivers the completion signal. When that signal is lost — e.g. the
 * auth state storm after a sign-in re-renders the subtree mid-fade — the
 * dialog stays in EXITING forever: invisible (no `.show` → opacity 0) yet
 * still occupying the layout and swallowing every click over the forum, with
 * the body scroll lock still held. This exact bug shipped twice (after
 * registration, after email sign-in) and again via the profile reputation
 * modal, which was the last raw <Modal> holdout.
 *
 * Returning null when closed removes the whole Modal (portal children, focus
 * listeners and the ModalManager's body lock via its unmount cleanup)
 * SYNCHRONOUSLY: there is no exit transition left to interrupt, so this class
 * of bug cannot occur by construction. The cost is that modals close without
 * a fade-out — they never had one here anyway, since every ForumModal in the
 * project already behaved this way.
 *
 * The optional *ClassName props default to the historical markup, so callers
 * can migrate a raw <Modal> without any visual change.
 *
 * NATIVE PORTAL (themable-sprint): the shell is a plain div tree
 * (.ui-modal* in shared-surfaces.css) rendered through createPortal, with
 * the SAME public API the Bootstrap wrapper exposed — show/onHide/title/
 * footer/size/centered/animation/backdrop + the *ClassName hooks and the
 * pass-through ...props (aria-*, data-*). `animation` is accepted for
 * compatibility and ignored: the enter animation is CSS on the content
 * box, and there is still no exit animation (synchronous unmount).
 * `backdrop` keeps Bootstrap's values: true = click to close, 'static' =
 * backdrop click does not close, false = no backdrop layer at all.
 * Escape closes unless backdrop is 'static' (Bootstrap's keyboard rule).
 * While open the body scroll is locked (the old ModalManager job) and
 * the previously focused element is restored on close.
 */
/**
 * @param {React.AriaAttributes & {
 *   show: boolean, onHide: () => void, children: React.ReactNode,
 *   title?: React.ReactNode, footer?: React.ReactNode,
 *   size?: 'sm' | 'md' | 'lg' | 'xl' | 'fullscreen',
 *   backdrop?: boolean | 'static', centered?: boolean, animation?: boolean,
 *   showCloseButton?: boolean, showHeader?: boolean,
 *   className?: string, backdropClassName?: string, headerClassName?: string,
 *   titleClassName?: string, bodyClassName?: string, footerClassName?: string,
 *   contentClassName?: string, dialogClassName?: string
 * }} props
 */
const ForumModal = ({
  show,
  onHide,
  title,
  children,
  footer,
  size,
  centered = true,
  // Accepted for API compatibility; the native shell always animates the
  // enter in CSS and never animates the exit (synchronous unmount).
  animation = true,
  backdrop = true,
  className = "premium-modal",
  backdropClassName = "confirm-modal-backdrop",
  showCloseButton = true,
  // Renders the header even without a title (close-button-only header), for
  // modals like AuthModal whose body carries its own heading.
  showHeader,
  headerClassName = "border-0",
  titleClassName = "fw-bold",
  bodyClassName = "p-4",
  footerClassName = "border-0",
  contentClassName,
  dialogClassName,
  ...props
}) => {
  /** @type {React.RefObject<HTMLDivElement | null>} */
  const dialogRef = useRef(null);
  /** @type {React.RefObject<(Element & {focus?: HTMLElement['focus']}) | null>} */
  const restoreFocusRef = useRef(null);
  const portalTarget = usePortalTarget();
  // Unique identity of THIS instance in the module stack (see top of file);
  // a lazy state initializer keeps the object stable for the component's
  // whole lifetime without touching a ref during render.
  const [stackEntry] = useState(() => ({}));
  // `animation` intentionally unused: kept in the signature so existing
  // callers passing it do not change behaviour.
  void animation;

  // Latest onHide/backdrop through refs: callers pass inline onHide
  // closures, so their identity changes on every parent re-render. The
  // stack effect below must NOT depend on them — re-running it would
  // splice this entry out of modalStack and push it back on top
  // (breaking nesting order) and steal focus from form fields inside
  // the dialog back to the dialog container on every keystroke.
  const onHideRef = useRef(onHide);
  const backdropRef = useRef(backdrop);
  useEffect(() => { onHideRef.current = onHide; }, [onHide]);
  useEffect(() => { backdropRef.current = backdrop; }, [backdrop]);

  const handleBackdropClick = useCallback(() => {
    if (backdropRef.current === true) onHideRef.current?.();
  }, []);

  useEffect(() => {
    if (!show) return undefined;
    const entry = stackEntry;
    const targetDoc = dialogRef.current?.ownerDocument || document;
    const targetBody = targetDoc.body;
    modalStack.push(entry);
    restoreFocusRef.current = targetDoc.activeElement;
    targetBody?.classList.add('overflow-hidden');
    if (targetBody) targetBody.style.overflow = 'hidden';
    dialogRef.current?.focus({ preventScroll: true });

    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
      // Only the topmost modal reacts: a nested modal above us (or below,
      // for a parent listening earlier) must not close in the same press.
      if (modalStack[modalStack.length - 1] !== entry) return;
      if (e.key === 'Escape' && backdropRef.current !== 'static') {
        onHideRef.current?.();
        return;
      }
      // Focus trap (top modal only): Tab cycles through the dialog's
      // focusable elements instead of leaking focus to the page behind.
      // Hidden focusables (display:none / visibility:hidden subtrees,
      // e.g. a collapsed section) are skipped: focusing one is a no-op
      // and would strand the cycle.
      if (e.key === 'Tab' && dialogRef.current) {
        /** @type {NodeListOf<HTMLElement | SVGElement>} */
        const candidates = dialogRef.current.querySelectorAll(MODAL_FOCUSABLE);
        const focusables = [...candidates]
          .filter((el) => el.getClientRects().length > 0
            && getComputedStyle(el).visibility !== 'hidden');
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) {
          e.preventDefault();
          return;
        }
        const active = targetDoc.activeElement;
        if (e.shiftKey && (active === first || active === dialogRef.current)) {
          e.preventDefault();
          last.focus({ preventScroll: true });
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus({ preventScroll: true });
        }
      }
    };
    targetDoc.addEventListener('keydown', onKey);
    return () => {
      targetDoc.removeEventListener('keydown', onKey);
      const idx = modalStack.indexOf(entry);
      if (idx !== -1) modalStack.splice(idx, 1);
      releaseBodyLockIfLast(targetBody);
      const restore = restoreFocusRef.current;
      if (restore && typeof restore.focus === 'function') {
        try { restore.focus({ preventScroll: true }); } catch { /* detached */ }
      }
    };
    // Registration depends on `show` ONLY (plus the stable stackEntry):
    // onHide/backdrop are read through refs above. See the ref comment.
  }, [show, stackEntry]);

  if (!show) return null;
  const withHeader = showHeader ?? title != null;
  const sizeVariant = size ? `ui-modal__dialog--${size}` : '';

  const dialog = (
    <div
      className={`ui-modal ${centered ? 'ui-modal--centered' : ''} ${className}`.trim()}
      {...props}
    >
      {backdrop !== false && (
        <div
          className={`ui-modal__backdrop ${backdropClassName}`.trim()}
          onClick={handleBackdropClick}
          aria-hidden="true"
        />
      )}
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        className={`ui-modal__dialog ${sizeVariant} ${dialogClassName || ''}`.trim()}
      >
        <div className={`ui-modal__content ${contentClassName || ''}`.trim()}>
          {withHeader && (
            <div
              className={`ui-modal__header ${headerClassName !== 'border-0' ? headerClassName : ''}`.trim()}
            >
              {title ? (
                <h5 className={`ui-modal__title ${titleClassName === 'fw-bold' ? 'ui-modal__title--bold' : ''} ${titleClassName !== 'fw-bold' ? titleClassName : ''}`.trim()}>
                  {title}
                </h5>
              ) : null}
              {showCloseButton && (
                <button
                  type="button"
                  className="ui-modal__close-btn"
                  aria-label="Close"
                  onClick={onHide}
                >
                  <svg
                    width="28"
                    height="28"
                    viewBox="0 0 16 16"
                    fill="currentColor"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z" />
                  </svg>
                </button>
              )}
            </div>
          )}
          <div
            className={`ui-modal__body ${bodyClassName === 'p-4' ? '' : bodyClassName}`.trim()}
          >
            {children}
          </div>
          {footer && (
            <div
              className={`ui-modal__footer ${footerClassName !== 'border-0' ? footerClassName : ''}`.trim()}
            >
              {footer}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (!portalTarget) return null;
  return createPortal(dialog, portalTarget);
};

export default ForumModal;

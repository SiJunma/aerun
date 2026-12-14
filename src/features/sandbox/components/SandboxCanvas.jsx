import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { UNSAFE_LocationContext, UNSAFE_NavigationContext } from 'react-router-dom';
import { resolveDesignBaseTheme } from '../../../api/designs';
import { useI18n } from '../../../contexts/I18nProvider';
import { PortalTargetProvider } from '../../../contexts/PortalTargetContext';

const INITIAL_SRCDOC = '<!doctype html><html><head></head><body><div id="root"></div></body></html>';

// Stories render <Link>s but must never navigate the real app router — and a
// second <Router> inside the app's <BrowserRouter> is a hard invariant error
// in react-router v7 (found on the stand, Phase A3). The canvas therefore
// provides the two contexts a <Link> actually reads — a static location and
// a noop navigator — instead of mounting <MemoryRouter>. Clicks are still
// intercepted at the document level below, so no history entry is created.
const STATIC_LOCATION_CONTEXT = {
  location: { pathname: '/', search: '', hash: '', state: null, key: 'sandbox' },
  navigationType: 'POP',
};
const SANDBOX_NAVIGATOR = {
  push() {},
  replace() {},
  go() {},
  createHref: (to) => (typeof to === 'string' ? to : to?.pathname || '/'),
};
// NavigationContext value shape ({ basename, navigator, static, ... }) —
// verified against the installed react-router Router implementation; the
// bare navigator object is NOT what <Link> reads.
const NAVIGATION_CONTEXT_VALUE = {
  basename: '/',
  navigator: SANDBOX_NAVIGATOR,
  static: false,
};

const isClonableHeadStyleNode = (node) => {
  if (!node || node.nodeType !== 1) return false;
  if (node.tagName === 'LINK') {
    return (node.rel || '').toLowerCase() === 'stylesheet';
  }
  if (node.tagName === 'STYLE') {
    // Never leak the viewer's own active custom design CSS into the sandboxed card.
    return node.id !== 'custom-design-style';
  }
  return false;
};

const syncLinkAttributes = (src, dest) => {
  const resolvedHref = src.href || src.getAttribute('href') || '';
  if (dest.getAttribute('href') !== resolvedHref) {
    dest.setAttribute('href', resolvedHref);
  }
  const media = src.getAttribute('media');
  if (media) dest.setAttribute('media', media);
  else dest.removeAttribute('media');
  if (src.crossOrigin) dest.crossOrigin = src.crossOrigin;
  dest.disabled = Boolean(src.disabled);
};

const syncStyleNodeContent = (src, dest) => {
  const text = src.textContent || '';
  if (dest.textContent !== text) {
    dest.textContent = text;
  }
  const media = src.getAttribute('media');
  if (media) dest.setAttribute('media', media);
  else dest.removeAttribute('media');
  const viteId = src.getAttribute('data-vite-dev-id');
  if (viteId) dest.setAttribute('data-vite-dev-id', viteId);
};

const createClonedStyleNode = (targetDoc, src) => {
  if (src.tagName === 'LINK') {
    const link = targetDoc.createElement('link');
    link.rel = 'stylesheet';
    if (src.type) link.type = src.type;
    link.setAttribute('data-asb-cloned-style', '1');
    syncLinkAttributes(src, link);
    return link;
  }
  const style = targetDoc.createElement('style');
  if (src.type) style.type = src.type;
  style.setAttribute('data-asb-cloned-style', '1');
  syncStyleNodeContent(src, style);
  return style;
};

const OUTLINE_STYLE_ID = 'asb-outline-style';
const OUTLINE_CSS = [
  '.forum-item,.topic-item,.topic-post,.bbcode-quote,#forum-wrapper{outline:2px solid #e11d48 !important;outline-offset:-2px !important}',
].join('\n');

const SandboxCanvas = ({
  card,
  settings,
  storyId,
  viewport,
  outlineOn = false,
  previewCss = null,
  previewJs = null,
  onViewportMeasure,
  onSandboxAction,
  onCanvasDoc,
  onCanvasError,
  children,
}) => {
  const { t } = useI18n();
  const iframeRef = useRef(null);
  const [canvasDoc, setCanvasDoc] = useState(null);
  const [mountNode, setMountNode] = useState(null);
  const onActionRef = useRef(onSandboxAction);
  useEffect(() => {
    onActionRef.current = onSandboxAction;
  }, [onSandboxAction]);

  // S3: lift the live canvas document to the shell (Variables panel reads
  // it). Minimal plumbing — the canvas itself is untouched otherwise.
  useEffect(() => {
    onCanvasDoc?.(canvasDoc);
  }, [canvasDoc, onCanvasDoc]);

  const initIframeDocument = useCallback(() => {
    const iframe = iframeRef.current;
    const doc = iframe?.contentDocument;
    if (!doc || !doc.head || !doc.body) return;

    let root = doc.getElementById('root');
    if (!root) {
      root = doc.createElement('div');
      root.id = 'root';
      doc.body.appendChild(root);
    }
    setCanvasDoc(doc);
    setMountNode(root);
  }, []);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return undefined;
    if (iframe.contentDocument?.readyState === 'complete') {
      initIframeDocument();
    }
    return undefined;
  }, [initIframeDocument]);

  // Measure live CSS dimensions of the iframe (especially useful for Fluid preset).
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || typeof ResizeObserver === 'undefined') return undefined;
    const notifySize = () => {
      onViewportMeasure?.({
        width: Math.round(iframe.clientWidth),
        height: Math.round(iframe.clientHeight),
      });
    };
    notifySize();
    const ro = new ResizeObserver(notifySize);
    ro.observe(iframe);
    return () => ro.disconnect();
  }, [onViewportMeasure, viewport?.id]);

  // Clone all stylesheets from the parent document head in exact main.jsx order,
  // excluding #custom-design-style, and keep them synced with HMR mutations.
  useEffect(() => {
    if (!canvasDoc?.head || typeof document === 'undefined') return undefined;

    const clonedMap = new Map();
    let rafId = null;

    const syncStylesheets = () => {
      const targetHead = canvasDoc.head;
      const customStyleEl = canvasDoc.getElementById('custom-design-style');
      const sourceNodes = Array.from(document.head.children).filter(isClonableHeadStyleNode);
      const activeSourceSet = new Set(sourceNodes);

      for (const [srcNode, destNode] of clonedMap.entries()) {
        if (!activeSourceSet.has(srcNode)) {
          destNode.remove();
          clonedMap.delete(srcNode);
        }
      }

      for (const srcNode of sourceNodes) {
        let destNode = clonedMap.get(srcNode);
        if (!destNode || destNode.tagName !== srcNode.tagName) {
          if (destNode) destNode.remove();
          destNode = createClonedStyleNode(canvasDoc, srcNode);
          clonedMap.set(srcNode, destNode);
        } else if (srcNode.tagName === 'LINK') {
          syncLinkAttributes(srcNode, destNode);
        } else {
          syncStyleNodeContent(srcNode, destNode);
        }

        // Maintain exact source order before #custom-design-style.
        if (customStyleEl) {
          if (destNode.parentNode !== targetHead || destNode.nextSibling !== customStyleEl) {
            targetHead.insertBefore(destNode, customStyleEl);
          }
        } else {
          targetHead.appendChild(destNode);
        }
      }
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        syncStylesheets();
      });
    };

    syncStylesheets();

    const observer = new MutationObserver(scheduleSync);
    observer.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['href', 'rel', 'media', 'disabled'],
    });

    return () => {
      observer.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
      for (const destNode of clonedMap.values()) {
        destNode.remove();
      }
      clonedMap.clear();
    };
  }, [canvasDoc]);

  // Apply body theme attributes and card CSS (#custom-design-style last in head).
  useEffect(() => {
    if (!canvasDoc?.head || !canvasDoc?.body) return undefined;

    const baseTheme = card?.isDefaultDesign
      ? (card.key || 'dark')
      : resolveDesignBaseTheme(card, settings);

    canvasDoc.body.setAttribute('data-theme', baseTheme);
    canvasDoc.body.setAttribute('data-theme-engine', 'themeable');
    if (card && !card.isDefaultDesign && card.id) {
      canvasDoc.body.setAttribute('data-custom-design', card.id);
    } else {
      canvasDoc.body.removeAttribute('data-custom-design');
    }

    let styleEl = canvasDoc.getElementById('custom-design-style');
    if (!styleEl) {
      styleEl = canvasDoc.createElement('style');
      styleEl.id = 'custom-design-style';
    }
    canvasDoc.head.appendChild(styleEl);
    // S11: live editor preview (owner already matched by the shell) wins
    // over the saved card CSS, exactly like DesignProvider in production.
    styleEl.textContent = previewCss ?? (card?.overwriteCss ? (card.css || '') : '');

    return undefined;
  }, [canvasDoc, card, settings, previewCss]);

  // Inject card JS (#custom-design-script) at the end of body.
  // Re-created when card or storyId changes (never when viewport changes).
  useEffect(() => {
    if (!canvasDoc?.body) return undefined;

    const existing = canvasDoc.getElementById('custom-design-script');
    if (existing) existing.remove();

    const jsText = previewJs ?? (card?.overwriteJs ? card.js : null);
    if (jsText) {
      const scriptEl = canvasDoc.createElement('script');
      scriptEl.id = 'custom-design-script';
      scriptEl.textContent = jsText;
      canvasDoc.body.appendChild(scriptEl);
    }

    return () => {
      canvasDoc.getElementById('custom-design-script')?.remove();
    };
  }, [canvasDoc, card, storyId, previewJs]);

  // S11: surface card JS errors in the shell instead of losing the canvas,
  // and keep the iframe error listener scoped to this document only.
  useEffect(() => {
    if (!canvasDoc?.defaultView) return undefined;
    const win = canvasDoc.defaultView;
    const onError = (event) => {
      onCanvasError?.({
        message: event?.message || 'Script error',
        storyId,
        at: new Date().toISOString(),
      });
    };
    win.addEventListener('error', onError);
    return () => win.removeEventListener('error', onError);
  }, [canvasDoc, onCanvasError, storyId]);

  // S11: outline mode injects one style node into the canvas document
  // only; removing the toggle removes the node (and nothing else).
  useEffect(() => {
    if (!canvasDoc?.head) return undefined;
    let styleEl = canvasDoc.getElementById(OUTLINE_STYLE_ID);
    if (!outlineOn) {
      styleEl?.remove();
      return undefined;
    }
    if (!styleEl) {
      styleEl = canvasDoc.createElement('style');
      styleEl.id = OUTLINE_STYLE_ID;
      canvasDoc.head.appendChild(styleEl);
    }
    styleEl.textContent = OUTLINE_CSS;
    return () => {
      canvasDoc.getElementById(OUTLINE_STYLE_ID)?.remove();
    };
  }, [canvasDoc, outlineOn]);

  // Keep links and form submissions inside the sandbox without navigating the iframe.
  useEffect(() => {
    if (!canvasDoc) return undefined;

    const handleSubmit = (event) => {
      event.preventDefault();
      onActionRef.current?.('form.submit', {
        action: event.target?.getAttribute?.('action') || '',
      });
    };

    const handleClick = (event) => {
      if (event.defaultPrevented) return;
      const anchor = event.target?.closest?.('a[href]');
      if (!anchor) return;
      const href = anchor.getAttribute('href') || '';
      if (href.startsWith('#')) return;
      event.preventDefault();
      onActionRef.current?.('link.click', { href });
    };

    canvasDoc.addEventListener('submit', handleSubmit);
    canvasDoc.addEventListener('click', handleClick);
    return () => {
      canvasDoc.removeEventListener('submit', handleSubmit);
      canvasDoc.removeEventListener('click', handleClick);
    };
  }, [canvasDoc]);

  const isFluid = !viewport?.width;
  const frameStyle = {
    '--asb-canvas-width': viewport?.width ? `${viewport.width}px` : undefined,
    '--asb-canvas-height': viewport?.height ? `${viewport.height}px` : undefined,
    '--asb-canvas-scale': viewport?.zoom ?? 1,
  };

  return (
    <div className={`asb-canvas-well ${isFluid ? 'asb-canvas-well--fluid' : ''}`}>
      <div
        className={`asb-canvas__frame ${isFluid ? 'asb-canvas__frame--fluid' : ''}`}
        style={frameStyle}
      >
        <iframe
          ref={iframeRef}
          title={t('sandbox.canvas_title')}
          srcDoc={INITIAL_SRCDOC}
          onLoad={initIframeDocument}
          className="asb-canvas__iframe"
        />
        {mountNode && canvasDoc?.body && createPortal(
          <UNSAFE_NavigationContext.Provider value={NAVIGATION_CONTEXT_VALUE}>
            <UNSAFE_LocationContext.Provider value={STATIC_LOCATION_CONTEXT}>
              <PortalTargetProvider target={canvasDoc.body}>
                {children}
              </PortalTargetProvider>
            </UNSAFE_LocationContext.Provider>
          </UNSAFE_NavigationContext.Provider>,
          mountNode
        )}
      </div>
    </div>
  );
};

export default SandboxCanvas;

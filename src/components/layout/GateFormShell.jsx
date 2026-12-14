import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import TermsConsent from '../auth/TermsConsent';
import { resolveGatePageConfig } from '../../utils/gatePages';
import { useCodePreview, previewValueFor } from '../../utils/codePreview';

/**
 * GateFormShell — the ONE shared form wrapper for the gate pages and the
 * AuthModal (plan decision 16, Sprint 3 step 1 / Sprint 4 step 5).
 *
 * GateShell gives only the page container; AuthModal gives only the
 * dialog container. The form itself — wrapper, side image, title,
 * message, custom config — lives HERE, once, so the page and the modal
 * can never drift into two copies of the same layout.
 *
 * Sprint 4: the config (gate.gatePages[page] behind the wall, the full
 * settings snapshot's gatePages in the modal) paints here — title and
 * message override the form's defaults, the split layout puts the side
 * image beside the form, the page background sits under the shell,
 * customCss/customJs/customHtml apply to THIS page only and are removed
 * on unmount/mode change so nothing leaks onto the forum. Empty config
 * = the Sprint 3 look, unchanged. The modal renders this same component
 * (Sprint 4 step 7): only the outer container differs.
 *
 * Props:
 *   page            gate page key: 'login' | 'register' | 'pending' |
 *                   'maintenance' | 'banned' (config from the bootstrap
 *                   behind the wall, from the full snapshot in the modal)
 *   variant         card width modifier ('--sm' | '--lg' | '--xl' | '')
 *   danger          danger card variant (banned)
 *   warning         warning card variant (pending)
 *   inModal         true inside AuthModal: no page background and NO card
 *                   wrapper — the dialog itself IS the card (its surface,
 *                   radius and shadow), so the form sits directly on it;
 *                   title/message/split/custom config still apply here
 *                   (Sprint 4 step 7)
 *   onTermsConsent  register only: consent state lifted to the two-step
 *                   registration (Sprint 5); rendered only when the page
 *                   config carries terms (Sprint 4 step 1)
 *   termsChecked    register only: controlled consent value for the
 *                   two-step machine; omitted = the consent owns its state
 *   suppressTerms   register only: the form renders its own controlled
 *                   consent on step 1 (Sprint 5); the shell must not add
 *                   a second checkbox below the form
 *   children        the form/content itself
 */
const GateFormShell = ({
  page,
  variant = '',
  danger = false,
  warning = false,
  inModal = false,
  onTermsConsent,
  termsChecked,
  suppressTerms = false,
  children,
}) => {
  const { gate, settings } = useAuth();
  const rootRef = useRef(null);
  // A side image that 404s (e.g. a config path minted before the upload
  // actually persisted) must not leave an empty framed column on the
  // page: the broken <img> hides the whole split and the form falls
  // back to the centred single column. The broken marker is remembered
  // PER IMAGE URL and derived at render (the GateShell pattern), so a
  // configured-image change re-shows the split without an effect reset.
  const [brokenForUrl, setBrokenForUrl] = useState(null);

  // Config source: the bootstrap behind the wall, the full snapshot in
  // the modal (Sprint 4 steps 5+7 — one component, two containers).
  // Resolution runs the shared-defaults chain (default layer underneath,
  // this page's own values as overrides) — see utils/gatePages.js.
  const gatePages = gate?.gatePages || settings?.gatePages || {};
  const cfg = resolveGatePageConfig(gatePages, page);
  const title = cfg.title || '';
  const message = cfg.message || '';
  const imageUrl = cfg.imageUrl || '';
  const backgroundUrl = !inModal ? (cfg.backgroundUrl || '') : '';
  const layout = cfg.layout || (imageUrl ? 'split' : 'centered');
  const imagePosition = cfg.imagePosition === 'left' ? 'left' : 'right';
  const imageBroken = brokenForUrl !== null && brokenForUrl === imageUrl;
  // Живое превью («Применить» в админке страниц входа) поверх разрешённого
  // конфига: своя страница в приоритете, иначе превью default-слоя (та же
  // цепочка наследования, что у сохранённых значений).
  const previewCss = useCodePreview(`gate:${page}:css`);
  const previewJs = useCodePreview(`gate:${page}:js`);
  const previewHtml = useCodePreview(`gate:${page}:html`);
  const previewDefaultCss = useCodePreview('gate:default:css');
  const previewDefaultJs = useCodePreview('gate:default:js');
  const previewDefaultHtml = useCodePreview('gate:default:html');
  const customCss = previewValueFor(previewCss, null) ?? previewValueFor(previewDefaultCss, null) ?? (cfg.customCss || '');
  const customJs = previewValueFor(previewJs, null) ?? previewValueFor(previewDefaultJs, null) ?? (cfg.customJs || '');
  const customHtml = previewValueFor(previewHtml, null) ?? previewValueFor(previewDefaultHtml, null) ?? (cfg.customHtml || '');

  // Custom CSS/JS for THIS page only (same trust model as the design JS:
  // admin-authored, executed as-is). Injected by DOM nodes this component
  // owns and removed on unmount/mode change — nothing leaks onto the
  // forum or into the next gate page.
  useEffect(() => {
    const styleEl = document.createElement('style');
    styleEl.id = `gate-page-style-${page}`;
    styleEl.dataset.gatePage = page;
    if (customCss) styleEl.textContent = customCss;
    document.head.appendChild(styleEl);

    let scriptEl = null;
    if (customJs) {
      scriptEl = document.createElement('script');
      scriptEl.id = `gate-page-script-${page}`;
      scriptEl.dataset.gatePage = page;
      scriptEl.textContent = customJs;
      document.body.appendChild(scriptEl);
    }

    return () => {
      styleEl.remove();
      scriptEl?.remove();
    };
  }, [page, customCss, customJs]);

  const formColumn = (
    <div className="gate-form-shell__form">
      {title && <h2 className="gate-form-shell__title">{title}</h2>}
      {message && (
        <p className="gate-form-shell__message">
          {message.split('\n').map((line, index) => (
            <React.Fragment key={`${index}-${line}`}>
              {line}
              {index < message.split('\n').length - 1 ? <br /> : null}
            </React.Fragment>
          ))}
        </p>
      )}
      {children}
      {!suppressTerms && page === 'register' && (cfg.termsHtml || cfg.termsUrl) && (
        <TermsConsent
          termsHtml={cfg.termsHtml || ''}
          termsUrl={cfg.termsUrl || ''}
          onConsentChange={onTermsConsent}
          checked={termsChecked}
        />
      )}
      {customHtml && (
        <div
          className="gate-form-shell__custom-html"
          // Admin-authored raw HTML (plan decision 5) — same trust model
          // as the footer HTML. Never user input.
          dangerouslySetInnerHTML={{ __html: customHtml }}
        />
      )}
    </div>
  );

  const showImage = Boolean(imageUrl) && !imageBroken;
  const imageColumn = showImage ? (
    <div className="gate-form-shell__image-wrap">
      <img
        className="gate-form-shell__image"
        src={imageUrl}
        alt=""
        onError={() => setBrokenForUrl(imageUrl)}
      />
    </div>
  ) : null;

  const split = layout === 'split' && showImage;
  const cardClass = [
    'ui-card',
    'ui-state-page__card',
    variant ? `ui-state-page__card${variant}` : '',
    danger ? 'ui-state-page__card--danger' : '',
    warning ? 'ui-state-page__card--warning' : '',
    // A split column inside a --sm/--xl card squeezed the form to ~150px
    // (image 45% + gap inside a 400px card). The split surface therefore
    // widens the PAGE card past the narrow form-only variants. The modal
    // has no card wrapper (AuthModal widens the dialog instead).
    split && !inModal ? 'gate-form-shell__card--split' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const body = split ? (
    <div className={`gate-form-shell__split gate-form-shell__split--${imagePosition}`}>
      {imagePosition === 'left' ? imageColumn : null}
      {formColumn}
      {imagePosition === 'right' ? imageColumn : null}
    </div>
  ) : (
    formColumn
  );

  // Inside the modal the dialog IS the card — it already supplies the
  // surface, radius and shadow (AuthModal's modal-content), so wrapping the
  // form in a second .ui-card would only nest a card inside the card. The
  // modal renders the form column directly; every other behaviour (custom
  // title/message, split image, terms, custom CSS/JS/HTML) is unchanged.
  // The gated pages keep the card wrapper. The card itself carries the
  // padding (.ui-state-page__card 1.5rem, the old Bootstrap .p-4); there
  // is deliberately NO inner .ui-card__body layer — card padding + body
  // padding stacked to a doubled 2.5rem frame around the form.
  const shellContent = inModal ? (
    body
  ) : (
    <div className={`${cardClass} ui-state-page__body`}>
      {body}
    </div>
  );

  return (
    <div
      ref={rootRef}
      className={`ui-state-page ui-state-page--container gate-form-shell${inModal ? ' gate-form-shell--in-modal' : ''}${backgroundUrl ? ' gate-form-shell--has-background' : ''}${title ? ' gate-form-shell--has-custom-title' : ''}`}
      data-gate-page={page}
      style={backgroundUrl ? { backgroundImage: `url(${backgroundUrl})` } : undefined}
    >
      {shellContent}
    </div>
  );
};

export default GateFormShell;

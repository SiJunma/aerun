import React, { useId, useState } from 'react';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * TermsConsent — the register page's terms checkbox (Sprint 4 step 1,
 * consumed by the two-step registration in Sprint 5).
 *
 * Rendered by GateFormShell only when the register page config carries
 * terms: termsUrl wins over termsHtml when both are set. The checkbox
 * label is bilingual (dictionary); the linked words open the URL, or —
 * with inline HTML only — expand it in place.
 *
 * Props:
 *   termsHtml         raw HTML text (admin-authored, rendered as HTML
 *                     like the footer HTML — plan decision 5)
 *   termsUrl          external absolute URL to the terms
 *   onConsentChange   (checked: boolean) => void — lifted by the caller
 *                     so Sprint 5's step machine can gate "Next" on it
 *   checked           optional controlled value (Sprint 5 step machine);
 *                     omitted = the consent keeps its own state
 */
const TermsConsent = ({ termsHtml = '', termsUrl = '', onConsentChange, checked: controlledChecked }) => {
  const { t } = useI18n();
  const termsCheckboxId = useId();
  const [internalChecked, setInternalChecked] = useState(false);
  const checked = controlledChecked ?? internalChecked;
  const [expanded, setExpanded] = useState(false);

  const hasTerms = Boolean(termsHtml || termsUrl);
  if (!hasTerms) return null;

  const handleChange = (event) => {
    const next = event.target.checked;
    if (controlledChecked === undefined) setInternalChecked(next);
    onConsentChange?.(next);
  };

  return (
    <div className="terms-consent">
      <label className="terms-consent__label" htmlFor={termsCheckboxId}>
        <input
          id={termsCheckboxId}
          type="checkbox"
          className="ui-form__check terms-consent__checkbox"
          checked={checked}
          onChange={handleChange}
        />
        <span>
          {t('auth.terms_agree_prefix')}{' '}
          {termsUrl ? (
            <a
              className="terms-consent__link"
              href={termsUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('auth.terms_of_service')}
            </a>
          ) : (
            <button
              type="button"
              className="ui-btn terms-consent__link terms-consent__link--button"
              onClick={() => setExpanded((value) => !value)}
              aria-expanded={expanded}
            >
              {t('auth.terms_of_service')}
            </button>
          )}
        </span>
      </label>
      {!termsUrl && expanded && termsHtml && (
        <div
          className="terms-consent__body"
          // Admin-authored terms HTML (plan decision 5) — raw, like the
          // footer HTML. Never user input.
          dangerouslySetInnerHTML={{ __html: termsHtml }}
        />
      )}
    </div>
  );
};

export default TermsConsent;

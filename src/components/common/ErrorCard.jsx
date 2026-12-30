import React, { useState } from 'react';
import { AlertTriangle, WifiOff, RefreshCw, Copy, Check, ChevronDown, ChevronUp } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * ErrorCard — Human-friendly, informative error and connection-failure component.
 * Displays a clear description of the issue, actionable advice (e.g. VPN hints),
 * and an expandable technical details section with a one-click copy button for admins.
 */

// classify works out WHY a request failed from what sendApi throws.
//
// This used to be a hardcoded `isNetworkError` at every call site, which meant a
// 500 from the server was announced as "Unable to connect to the server. Please
// check your internet connection" — sending the reader to reboot their router
// because a handler crashed. A wrong diagnosis costs more than no diagnosis:
// it hides a server fault from exactly the person who could report it.
//
// sendApi puts status 0 on a genuine transport failure and the real HTTP status
// on everything else, so the answer is already in the error.
const classifyError = (error) => {
  const status = Number(error?.status ?? 0);
  if (status === 0 || error?.code === 'network_error') return 'network';
  if (status >= 500) return 'server';
  if (status === 401 || status === 403) return 'auth';
  return 'generic';
};

/**
 * @param {object} props
 * @param {React.ReactNode} [props.title]
 * @param {React.ReactNode} [props.message]
 * @param {unknown} [props.error] The fallback also accepts non-Error rejections.
 * @param {React.MouseEventHandler<HTMLButtonElement>} [props.onRetry]
 * @param {boolean} [props.isNetworkError]
 * @param {boolean} [props.hideTechnicalDetails]
 * @param {string} [props.className]
 */
const ErrorCard = ({
  title,
  message,
  error,
  onRetry,
  // `undefined` means "work it out from the error". Passing true/false pins the
  // kind, which is right only when the caller genuinely knows better than the
  // status code (a client-side timeout, for instance).
  isNetworkError,
  // When true, the "Technical Details" button and stack-trace block are
  // suppressed entirely. Right for access-denied (403) responses: the reader
  // already has the server's explanation, and dumping the stack trace is
  // noise, not help.
  hideTechnicalDetails = false,
  className = ''
}) => {
  const { t } = useI18n();
  const [showDetails, setShowDetails] = useState(false);
  const [copied, setCopied] = useState(false);

  const errorString = error
    ? (typeof error === 'object' ? (error.stack || error.message || JSON.stringify(error)) : String(error))
    : '';

  const kind = typeof isNetworkError === 'boolean'
    ? (isNetworkError ? 'network' : 'generic')
    : classifyError(error);

  const defaultTitle = t(`error.${kind}_title`);
  const defaultMessage = t(`error.${kind}_message`);
  const isNetwork = kind === 'network';

  const handleCopy = () => {
    const report = [
      `=== AERUN ERROR REPORT ===`,
      `Time: ${new Date().toISOString()}`,
      `URL: ${window.location.href}`,
      `Title: ${title || defaultTitle}`,
      `Error: ${errorString}`,
      // The status and request id are what let an administrator find the
      // matching server-side log line, so the report carries them rather than
      // making the reader reconstruct them from the prose.
      `Status: ${error?.status ?? 'n/a'}`,
      `Error code: ${error?.code ?? 'n/a'}`,
      `Request ID: ${error?.requestId ?? 'n/a'}`,
      `User Agent: ${navigator.userAgent}`
    ].join('\n');

    navigator.clipboard.writeText(report).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }).catch(() => {});
  };

  return (
    <section className={`ui-card error-card ${className}`.trim()} aria-label={title || defaultTitle}>
      <div className="error-card__accent" aria-hidden="true" />
      <div className="error-card__body">
        <div className="error-card__icon">
          {isNetwork ? <WifiOff size={36} aria-hidden="true" /> : <AlertTriangle size={36} aria-hidden="true" />}
        </div>

        <h5 className="error-card__title">{title || defaultTitle}</h5>
        <p className="error-card__message">
          {message || defaultMessage}
        </p>

        <div className="error-card__actions">
          {onRetry && (
            <button type="button" className="ui-btn ui-btn--primary" onClick={onRetry}>
              <RefreshCw size={16} aria-hidden="true" />
              {t('error.retry')}
            </button>
          )}
          <button
            type="button"
            className="ui-btn ui-btn--outline-secondary"
            onClick={() => window.location.reload()}
          >
            {t('error.reload_page')}
          </button>
          {!hideTechnicalDetails && errorString && (
            <button
              type="button"
              className="ui-btn ui-btn--outline-danger ui-btn--sm"
              onClick={() => setShowDetails(!showDetails)}
              aria-expanded={showDetails}
            >
              {t('error.technical_details')}
              {showDetails ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
            </button>
          )}
        </div>

        {!hideTechnicalDetails && errorString && showDetails && (
          <div className="error-card__details">
            <div className="error-card__details-head">
              <span className="error-card__details-label">
                {t('error.error_report')}
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className={`ui-btn error-card__copy-btn ${copied ? 'is-copied' : ''}`.trim()}
              >
                {copied ? (
                  <>
                    <Check size={14} aria-hidden="true" />
                    <span>{t('error.copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy size={14} aria-hidden="true" />
                    <span>{t('error.copy')}</span>
                  </>
                )}
              </button>
            </div>
            <div className="error-card__details-msg">{error?.message || errorString.split('\n')[0]}</div>
            <div className="error-card__details-text">
              {errorString}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

export default ErrorCard;

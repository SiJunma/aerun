import React, { useState, useEffect } from 'react';
import { Mail, RefreshCw, Send, CheckCircle, AlertTriangle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { resendEmailChange } from '../../api/account-credentials';
import ForumSpinner from './ForumSpinner';

// EmailVerificationBanner — the honest resend control.
//
// WHY THE SUCCESS/ERROR STATES EXIST. The banner used to show
// "a new verification link has been sent" after calling a resend function
// that was an empty stub — the success message appeared while no request ever
// left the browser, which is exactly the reported bug ("Brevo shows nothing").
// Success now renders ONLY after the honest resend command answers
// mail_sent=true; a 503/502 (mail off, relay down) renders the error text
// instead of a green checkmark.
// Masked for display: the banner sits on shared screens, and the full
// address is not needed to recognise which mailbox to check.
const maskEmail = (email) => {
  const [local, domain] = String(email || '').split('@');
  if (!domain) return email || '';
  const head = local.slice(0, 2);
  return `${head}${'*'.repeat(Math.max(3, local.length - 2))}@${domain}`;
};

const EmailVerificationBanner = () => {
  const { user, emailUnverified, pendingEmail, resendVerificationEmail, checkVerificationStatus } = useAuth();
  const { t } = useI18n();

  const [resending, setResending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [sentSuccess, setSentSuccess] = useState(false);
  const [sendError, setSendError] = useState('');
  // The pending-email variant: a change was requested and the new address
  // is not confirmed yet. Same banner shape, same cooldown, own resend.
  const [resendingChange, setResendingChange] = useState(false);
  const [sentChangeSuccess, setSentChangeSuccess] = useState(false);
  const [changeError, setChangeError] = useState('');

  useEffect(() => {
    let timer = null;
    if (cooldown > 0) {
      timer = setInterval(() => {
        setCooldown(prev => {
          if (prev <= 1) {
            clearInterval(timer);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [cooldown]);

  const handleResend = async () => {
    if (cooldown > 0 || resending) return;
    setResending(true);
    setSendError('');
    try {
      await resendVerificationEmail();
      // The command answered mail_sent=true — only now may the banner claim a
      // link was sent. Anything else (503 mail off, 502 relay down) threw and
      // lands in the error branch below.
      setSentSuccess(true);
      setCooldown(60); // 60 seconds rate limit
    } catch (err) {
      console.error('[Resend Verification Error]', err);
      setSentSuccess(false);
      setSendError(err?.message || 'Failed to send the verification email');
    } finally {
      setResending(false);
    }
  };

  const handleCheck = async () => {
    if (checking) return;
    setChecking(true);
    try {
      await checkVerificationStatus();
    } catch (err) {
      console.error('[Check Verification Status Error]', err);
    } finally {
      setChecking(false);
    }
  };

  const handleResendChange = async () => {
    if (cooldown > 0 || resendingChange) return;
    setResendingChange(true);
    setChangeError('');
    try {
      const res = await resendEmailChange();
      if (res?.mail_sent !== true) {
        throw new Error(res?.mail_error || t('auth.email_change_resend_failed') || 'Could not send the confirmation letter');
      }
      setSentChangeSuccess(true);
      setCooldown(60); // 60 seconds rate limit
    } catch (err) {
      console.error('[Resend Email Change Error]', err);
      setSentChangeSuccess(false);
      setChangeError(err?.message || t('auth.email_change_resend_failed') || 'Could not send the confirmation letter');
    } finally {
      setResendingChange(false);
    }
  };

  // After all hooks: a non-member never sees the banner, and a member with
  // a confirmed address and nothing pending never does either. The guard
  // stands BEFORE the banner text below — bannerDesc reads user.email, and
  // on a cold boot user is still null until the session restore (an async
  // authRefresh) finishes, while the 600ms preloader timer can already let
  // Layout mount. Reading user.email before this guard threw
  // "Cannot read properties of null (reading 'email')" and, with no error
  // boundary above the banner, unmounted the whole app into a blank page.
  if (!user || (!emailUnverified && !pendingEmail)) return null;

  // Two reasons to show, one banner. The verification case wins when both
  // are true (an unverified account cannot have confirmed anything yet);
  // the pending case is the requested email change whose letter is unopened.
  const isPendingChange = !emailUnverified && !!pendingEmail;
  const bannerTitle = isPendingChange
    ? (t('auth.email_change_pending_title') || 'New email not confirmed')
    : (t('auth.email_verification_required') || 'Email Verification Required');
  const bannerDesc = isPendingChange
    ? (t('auth.email_change_pending_desc', { email: maskEmail(pendingEmail) }) || `We sent a confirmation letter to ${pendingEmail}. Your current address stays in place until you follow the link.`)
    : (t('auth.email_verification_desc', { email: maskEmail(user.email) }) || `Please verify your email address (${user.email}) to unlock full forum permissions.`);
  const bannerSent = isPendingChange ? sentChangeSuccess : sentSuccess;
  const bannerSentText = isPendingChange
    ? (t('auth.email_change_resent') || 'A new confirmation letter has been sent.')
    : (t('auth.verification_email_sent') || 'A new verification link has been sent to your email.');
  const bannerError = isPendingChange ? changeError : sendError;
  const bannerErrorLabel = isPendingChange
    ? (t('auth.email_change_resend_failed') || 'Could not send the confirmation letter')
    : (t('auth.verification_email_failed') || 'Could not send the verification email');
  const handleResendBanner = isPendingChange ? handleResendChange : handleResend;
  const resendingBanner = isPendingChange ? resendingChange : resending;

  return (
    <div className="ui-container email-verification-banner-wrapper">
      <div className="email-verification-banner">
        {/* The left half (icon + text) and the right half (buttons) get their own
            hook classes: the mobile layout in shared-surfaces.css collapses
            the two halves independently, keeping the icon on top of the
            text on phones. */}
        <div className="email-verification-left">
          <div className="email-verification-icon-box">
            <Mail size={22} aria-hidden="true" />
          </div>
          <div>
            <div className="email-verification-title">
              {bannerTitle}
            </div>
            <div className="email-verification-desc">
              {bannerDesc}
            </div>
            {bannerSent && (
              <div className="email-verification-success">
                <CheckCircle size={14} aria-hidden="true" />
                <span>{bannerSentText}</span>
              </div>
            )}
            {bannerError && (
              <div role="alert" className="ui-notice ui-notice--danger email-verification-error">
                <AlertTriangle size={14} aria-hidden="true" />
                <span>{bannerErrorLabel}: {bannerError}</span>
              </div>
            )}
          </div>
        </div>

        <div className="email-verification-actions">
          <button
            type="button"
            className="ui-btn ui-btn--sm email-verification-btn-primary"
            onClick={handleResendBanner}
            disabled={resendingBanner || cooldown > 0}
          >
            {resendingBanner ? (
              <ForumSpinner size="sm" />
            ) : (
              <Send size={15} aria-hidden="true" />
            )}
            <span>
              {cooldown > 0
                ? `${t('auth.resend_in') || 'Resend in'} ${cooldown}s`
                : (t('auth.resend_verification_email') || 'Resend Email')}
            </span>
          </button>

          <button
            type="button"
            className="ui-btn ui-btn--sm email-verification-btn-secondary"
            onClick={handleCheck}
            disabled={checking}
          >
            {checking ? (
              <ForumSpinner size="sm" />
            ) : (
              <RefreshCw size={15} aria-hidden="true" />
            )}
            <span>{t('auth.check_status') || 'Check Status'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default EmailVerificationBanner;

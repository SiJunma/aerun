import React, { useState } from 'react';
import { ShieldAlert, CheckCircle2 } from 'lucide-react';
import ForumModal from '../common/ForumModal';
import { CustomSelect } from '../common/CustomSelect';
import { useI18n } from '../../contexts/I18nProvider';
import { TRANSFER_PHRASE } from '../../api/admin';

/**
 * TransferRootModal hands the chief-admin role to somebody else.
 *
 * Its own component rather than a ConfirmModal, because the action is
 * IRREVERSIBLE and the generic dialog treats confirmation as a formality.
 * Three things make it look and behave like it deserves:
 *
 *  1. The CONSEQUENCES are spelled out before anything can be clicked — you lose
 *     the role, you become an admin, and you cannot take it back. Somebody who
 *     does not read the dialog can still lose the forum.
 *  2. RE-AUTHENTICATION. The server refuses the handover unless the caller can
 *     prove they are the account owner, and the field is here because that is
 *     the whole point; without it the dialog would be theatre.
 *
 *     It accepts EITHER the account password OR a fresh Google sign-in, because
 *     the password is not available to every account here: one that has only
 *     ever signed in through Google has none at all, and one imported from the
 *     legacy backend was given a generated password nobody was shown. For those
 *     accounts the password box is not a hurdle, it is a wall — and since this
 *     action is irreversible, a wall here means the forum is stuck. The Google
 *     path is checked by the SERVER from the OAuth hook, not by anything the
 *     browser asserts.
 *  3. The confirmation PHRASE must be typed exactly. It is imported from the
 *     API module, so the server's required phrase and the one this dialog asks
 *     for cannot drift apart.
 */
const TransferRootModal = ({
  show,
  onHide,
  candidates,
  onConfirm,
  busy = false,
  currentNickname = '',
  currentUserId = '',
  onReauthWithGoogle,
}) => {
  const { t } = useI18n();
  const [successorId, setSuccessorId] = useState('');
  const [password, setPassword] = useState('');
  const [phrase, setPhrase] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [reauthState, setReauthState] = useState('idle'); // idle | busy | done | error

  // Reset on every open, so a half-finished attempt never leaks into the next
  // one. Resetting during render (instead of inside an effect) avoids a
  // cascading render.
  const [prevShow, setPrevShow] = useState(show);
  if (show !== prevShow) {
    setPrevShow(show);
    if (show) {
      setSuccessorId('');
      setPassword('');
      setPhrase('');
      setSubmitted(false);
      setReauthState('idle');
    }
  }

  // The self row is filtered by ID, not by a flag on the row.
  //
  // The dialog used to drop candidates carrying `is_self`, but nothing in the
  // codebase ever set that field: `candidates` is the plain admin users list, so
  // `c.is_self` was always undefined, the filter removed nobody, and the chief
  // admin appeared as a candidate for their own succession. The server refuses
  // that transfer (root_transfer.go), so the offer could only ever have failed
  // at submit time — a dialog that looks actionable and is not.
  //
  // `status` is filtered for the same reason and on the same principle: the
  // server rejects a successor who is not active, because a chief admin who
  // cannot sign in is not a chief admin.
  const options = (candidates || []).filter(
    (c) => c.id !== currentUserId && c.status === 'active'
  );

  const phraseOk = phrase.trim().toUpperCase() === TRANSFER_PHRASE;

  const handleReauth = async () => {
    setReauthState('busy');
    try {
      await onReauthWithGoogle?.();
      setReauthState('done');
    } catch {
      setReauthState('error');
    }
  };

  // Either proof satisfies the confirmation, and the password stays preferred:
  // an operator who knows their password should never be sent through a Google
  // consent screen they did not ask for.
  const confirmed = password.length > 0 || reauthState === 'done';
  const canSubmit = Boolean(successorId) && confirmed && phraseOk && !busy;

  const handleSubmit = (e) => {
    e?.preventDefault?.();
    setSubmitted(true);
    if (!canSubmit) return;
    onConfirm({ successorId, password, confirmPhrase: phrase.trim().toUpperCase() });
  };

  const footer = (
    <>
      <button type="button" className="ui-btn ui-btn--outline-secondary transfer-root__cancel" onClick={onHide} disabled={busy}>
        {t('transfer_root.cancel')}
      </button>
      <button type="button" className="ui-btn ui-btn--danger-solid transfer-root__confirm" onClick={handleSubmit} disabled={!canSubmit}>
        {busy
          ? t('transfer_root.confirm_loading')
          : t('transfer_root.confirm_button')}
      </button>
    </>
  );

  return (
    <ForumModal
      show={show}
      onHide={onHide}
      size="lg"
      title={
        <span className="transfer-root__title">
          <ShieldAlert size={20} className="transfer-root__title-icon" />
          {t('transfer_root.modal_title')}
        </span>
      }
      footer={footer}
    >
      <form className="ui-form" onSubmit={handleSubmit}>
        {/* Consequences in full, before the first input. */}
        <div className="ui-notice ui-notice--danger transfer-root__alert">
          <p className="transfer-root__alert-title">
            {t('transfer_root.irreversible')}
          </p>
          <ul className="transfer-root__alert-list">
            <li>
              {t('transfer_root.consequence_role', { currentNickname })}
            </li>
            <li>
              {t('transfer_root.consequence_no_return')}
            </li>
            <li>
              {t('transfer_root.consequence_full_power')}
            </li>
          </ul>
          <p className="transfer-root__alert-foot">
            {t('transfer_root.consequence_audit')}
          </p>
        </div>

        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="transfer-root-successor">
            {t('transfer_root.title')}
          </label>
          <CustomSelect
            id="transfer-root-successor"
            className={submitted && !successorId ? 'ui-form__control--invalid' : ''}
            value={successorId}
            onChange={(next) => setSuccessorId(next)}
            ariaLabel={t('transfer_root.title')}
            disabled={busy}
            placeholder={t('transfer_root.select_placeholder')}
            options={options.map((c) => ({
              value: c.id,
              label: c.nickname,
            }))}
          />
          {submitted && !successorId && (
            <div className="ui-form__error">
              {t('transfer_root.select_required')}
            </div>
          )}
        </div>

        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="transfer-root-password">
            {t('transfer_root.password_label')}
          </label>
          <input
                  id="transfer-root-password"
            type="password"
            className={`ui-form__control${submitted && !confirmed ? ' ui-form__control--invalid' : ''}`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
            autoComplete="current-password"
            placeholder={t('transfer_root.password_placeholder')}
          />
          <div className="ui-form__hint">
            {t('transfer_root.password_help')}
          </div>

          {/* The alternative for an account that has no password to type. */}
          <div className="transfer-root__reauth">
            {reauthState === 'done' ? (
              <div className="transfer-root__google-ok">
                <CheckCircle2 size={14} />
                {t('transfer_root.google_confirmed')}
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className="ui-btn ui-btn--outline-secondary ui-btn--sm"
                  onClick={handleReauth}
                  disabled={busy || reauthState === 'busy' || !onReauthWithGoogle}
                >
                  {reauthState === 'busy'
                    ? t('transfer_root.google_checking')
                    : t('transfer_root.google_button')}
                </button>
                <div className="ui-form__hint">
                  {t('transfer_root.google_help')}
                </div>
                {reauthState === 'error' && (
                  <div className="ui-form__error">
                    {t('transfer_root.google_error')}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="transfer-root-phrase">
            {t('transfer_root.phrase_label', { phrase: TRANSFER_PHRASE })}
          </label>
          <input
                  id="transfer-root-phrase"
            type="text"
            className={`ui-form__control${submitted && !phraseOk ? ' ui-form__control--invalid' : ''}`}
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            disabled={busy}
            placeholder={TRANSFER_PHRASE}
          />
        </div>
      </form>
    </ForumModal>
  );
};

export default TransferRootModal;
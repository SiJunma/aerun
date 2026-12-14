import React from 'react';
import { TooltipTrigger } from './Tooltip';
import { Save, RotateCcw } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * UnsavedChangesActions — кнопки Save/Discard с индикатором количества
 * несохранённых изменений.
 *
 * Рендерится только когда count > 0 или saving === true.
 *
 * @param {number}     count       число несохранённых изменений (бейдж)
 * @param {Function}   onSave      обработчик нажатия «Сохранить»
 * @param {Function}   onDiscard   обработчик нажатия «Отменить изменения»
 * @param {boolean}    saving      идёт ли в данный момент сохранение на сервер
 * @param {string}     saveLabel   текст кнопки сохранения (по умолчанию common.save)
 * @param {string}     discardLabel текст кнопки отката (по умолчанию common.cancel)
 */
export default function UnsavedChangesActions({ count, onSave, onDiscard, saving, saveLabel, discardLabel }) {
  const { t } = useI18n();
  const btnSaveLabel = saveLabel || t('common.save');
  const btnDiscardLabel = discardLabel || t('common.cancel');

  if (!count && !saving) return null;

  return (
    <div className="ui-actions" role="group" aria-label={t('admin.smiles.unsaved_changes_title')}>
      <TooltipTrigger content={btnDiscardLabel}><button
 type="button"
 className="ui-btn ui-btn--outlined unsaved-changes-btn"
 onClick={onDiscard}
 disabled={!count || saving}
 aria-label={btnDiscardLabel}>
        {!saving && <RotateCcw size={16} aria-hidden="true" />}
        <span>{btnDiscardLabel}</span>
      </button></TooltipTrigger>
      <TooltipTrigger content={btnSaveLabel}><button
 type="button"
 className="ui-btn ui-btn--primary unsaved-changes-btn"
 onClick={onSave}
 disabled={!count || saving}
 aria-label={btnSaveLabel}>
        {!saving && <Save size={16} aria-hidden="true" />}
        <span>{btnSaveLabel}</span>
        {count > 0 && (
          <span className="unsaved-badge" aria-label={`${count} unsaved changes`}>
            {count}
          </span>
        )}
      </button></TooltipTrigger>
    </div>
  );
}
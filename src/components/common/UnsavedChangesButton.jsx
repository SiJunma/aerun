import React from 'react';
import { Save } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * UnsavedChangesButton — переиспользуемая кнопка «Сохранить» с индикатором
 * количества несохранённых изменений.
 *
 * Рендерится только когда count > 0 или saving === true. При count === 0 и
 * saving === false возвращает null, поэтому родитель может размещать её
 * рядом с любым другим действием без лишней логики show/hide.
 *
 * @param {number}   count    число несохранённых изменений (bейдж)
 * @param {Function} onSave   обработчик нажатия «Сохранить»
 * @param {boolean}  saving   идёт ли в данный момент сохранение на сервер
 * @param {string}   label    текст кнопки (по умолчанию common.save)
 */
export default function UnsavedChangesButton({ count, onSave, saving, label }) {
  const { t } = useI18n();
  const btnLabel = label || t('common.save');

  if (!count && !saving) return null;

  return (
    <button
      type="button"
      className={`admin-btn admin-btn--primary unsaved-changes-btn${saving ? ' admin-btn--disabled' : ''}`}
      onClick={onSave}
      disabled={!count || saving}
      aria-label={label || t('admin.smiles.unsaved_changes_title')}
      title={label || t('admin.smiles.unsaved_changes_title')}
    >
      {!saving && <Save size={16} aria-hidden="true" />}
      <span>{btnLabel}</span>
      {count > 0 && (
        <span className="unsaved-badge" aria-label={`${count} unsaved changes`}>
          {count}
        </span>
      )}
    </button>
  );
}
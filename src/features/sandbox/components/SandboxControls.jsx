import React from 'react';
import { useI18n } from '../../../contexts/I18nProvider';
import { CustomSelect } from '../../../components/common/CustomSelect';

const SandboxControls = ({ controls = [], values = {}, onChange }) => {
  const { t } = useI18n();
  if (!Array.isArray(controls) || controls.length === 0) return null;

  return (
    <div className="asb-controls" role="region" aria-label={t('sandbox.controls_label')}>
      <span className="asb-controls__title">{t('sandbox.controls_label')}</span>
      {controls.map((ctrl) => {
        const val = values[ctrl.key] ?? ctrl.defaultValue;
        const inputId = `asb-ctrl-${ctrl.key}`;
        if (ctrl.type === 'boolean') {
          return (
            <label key={ctrl.key} htmlFor={inputId} className="ui-switch asb-controls__item">
              <input
                id={inputId}
                type="checkbox"
                className="ui-switch__input"
                checked={Boolean(val)}
                onChange={(e) => onChange(ctrl.key, e.target.checked)}
              />
              <span>{t(ctrl.labelKey)}</span>
            </label>
          );
        }
        if (ctrl.type === 'select') {
          return (
            <label key={ctrl.key} htmlFor={inputId} className="asb-controls__item">
              <span>{t(ctrl.labelKey)}</span>
              <CustomSelect
                id={inputId}
                value={val}
                onChange={(next) => onChange(ctrl.key, next)}
                ariaLabel={t(ctrl.labelKey)}
                options={(ctrl.options || []).map((opt) => ({
                  value: opt.value,
                  label: opt.labelKey ? t(opt.labelKey) : opt.label,
                }))}
              />
            </label>
          );
        }
        return null;
      })}
    </div>
  );
};

export default SandboxControls;

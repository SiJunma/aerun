import React, { useState, useEffect, useMemo } from 'react';
import ForumModal from '../common/ForumModal';
import { CustomSelect } from '../common/CustomSelect';
import { subscribeToCategoryGroups } from '../../api/categories';
import { useI18n } from '../../contexts/I18nProvider';
import { useAuth } from '../../contexts/AuthProvider';
import { resolveField } from '../../utils/text';

const MoveTopicsModal = ({ show, onHide, onConfirm, topicCount, excludeCategoryId }) => {
  const { t, lang } = useI18n();
  const { hasPermission, PERMISSIONS, categories: allCategories } = useAuth();
  const [groups, setGroups] = useState([]);
  const [targetId, setTargetId] = useState('');

  // Filter categories from context (derived during render, no effect needed).
  const categories = useMemo(() => allCategories.filter(cat => {
    const isExcluded = excludeCategoryId && cat.id === excludeCategoryId;
    if (isExcluded) return false;
    return hasPermission(PERMISSIONS.VIEW_FORUM, { category: cat });
  }), [allCategories, excludeCategoryId, hasPermission, PERMISSIONS.VIEW_FORUM]);

  // Reset the selection when the modal is (re)opened. Resetting during render
  // (instead of inside an effect) avoids a cascading render.
  const [prevShow, setPrevShow] = useState(show);
  if (show !== prevShow) {
    setPrevShow(show);
    if (show) setTargetId('');
  }

  useEffect(() => {
    if (show) {
      const unsubGroups = subscribeToCategoryGroups((grps) => {
        setGroups(grps);
      });

      return () => {
        unsubGroups();
      };
    }
  }, [show]);

  const handleConfirm = () => {
    if (targetId) {
      onConfirm(targetId);
      onHide();
    }
  };

  const groupsWithCats = groups.filter(g => categories.some(c => c.group_id === g.id));
  const uncategorizedCats = categories.filter(c => !c.group_id || !groups.some(g => g.id === c.group_id));

  return (
    <ForumModal
      show={show}
      onHide={onHide}
      title={t('move_topics.title')}
      footer={
        <>
          <button type="button" className="ui-btn ui-btn--outline-secondary" onClick={onHide}>
            {t('common.cancel')}
          </button>
          <button type="button" className="ui-btn ui-btn--primary" onClick={handleConfirm} disabled={!targetId}>
            {t('move_topics.move')}
          </button>
        </>
      }
    >
      <div className="move-modal__text">
        {t('move_topics.description', { topicCount })}
      </div>
      <CustomSelect
        id="move-topics-forum-select"
        ariaLabel={t('move_topics.select_forum')}
        value={targetId}
        onChange={(next) => setTargetId(next)}
        className="move-modal__select"
        placeholder={t('move_topics.select_forum')}
        options={[
          ...groupsWithCats.map(group => ({
            group: true,
            label: resolveField(group.title, lang),
            options: categories
              .filter(cat => cat.group_id === group.id)
              .map(cat => ({
                value: cat.id,
                label: resolveField(cat.title, lang),
              })),
          })),
          ...(uncategorizedCats.length > 0 ? [{
            group: true,
            label: t('move_topics.uncategorized'),
            options: uncategorizedCats.map(cat => ({
              value: cat.id,
              label: resolveField(cat.title, lang),
            })),
          }] : []),
        ]}
      />
    </ForumModal>
  );
};

export default MoveTopicsModal;

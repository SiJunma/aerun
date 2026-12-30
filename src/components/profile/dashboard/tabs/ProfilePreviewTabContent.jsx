import React, { useState } from 'react';
import { useAuth } from '../../../../contexts/AuthProvider';
import ProfilePreviewLayout from '../../preview/ProfilePreviewLayout';
import ProfileQuickEditModal from '../../modals/ProfileQuickEditModal';

/**
 * ProfilePreviewTabContent — renders the public showcase inside the Edit
 * Dashboard's first tab ("Preview"). On the OWN profile the header pieces
 * (avatar, hero banner, nickname, status line) carry pencil buttons that
 * open a quick-edit modal for that piece — people look for the edit right
 * where the thing is shown, not in the Account tab. Somebody else's
 * profile (staff view) keeps the plain read-only preview.
 */
const ProfilePreviewTabContent = ({
  targetUid,
  profileData,
  formState,
  characters,
  reputationState,
  postsState,
  previewSubTab,
  onSelectPreviewSubTab,
  highlightLogId,
}) => {
  const { hasPermission, PERMISSIONS } = useAuth();
  const [quickEditPiece, setQuickEditPiece] = useState(null);

  const {
    isOwn,
    canEditNickname,
    canEditAvatar,
    canEditStatus,
  } = profileData;

  // The status line follows the Account tab's rule: it is a reply-surface
  // field, so without the reply permission there is nothing to quick-edit.
  const quickEditPermissions = isOwn && formState
    ? {
      nickname: canEditNickname,
      status_line: canEditStatus && hasPermission(PERMISSIONS.POST_REPLY),
      avatar: canEditAvatar,
      hero: canEditAvatar,
    }
    : null;

  return (
    <div className="profile-preview-embedded">
      <ProfilePreviewLayout
        targetUid={targetUid}
        profileData={profileData}
        characters={characters}
        reputationState={reputationState}
        postsState={postsState}
        requestedTab={previewSubTab}
        onSelectPreviewTab={onSelectPreviewSubTab}
        highlightLogId={highlightLogId}
        canEnterEditMode={false}
        embedded
        quickEditPermissions={quickEditPermissions}
        onQuickEdit={quickEditPermissions ? setQuickEditPiece : undefined}
      />
      {quickEditPermissions && (
        <ProfileQuickEditModal
          key={quickEditPiece || 'closed'}
          piece={quickEditPiece}
          onHide={() => setQuickEditPiece(null)}
          uid={targetUid}
          formState={formState}
        />
      )}
    </div>
  );
};

export default ProfilePreviewTabContent;

import React from 'react';
import ProfilePreviewLayout from '../../preview/ProfilePreviewLayout';

/**
 * ProfilePreviewTabContent — renders the read-only public showcase inside
 * the Edit Dashboard's first tab ("Preview").
 */
const ProfilePreviewTabContent = ({
  targetUid,
  profileData,
  characters,
  reputationState,
  postsState,
  previewSubTab,
  onSelectPreviewSubTab,
  highlightLogId,
}) => (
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
    />
  </div>
);

export default ProfilePreviewTabContent;

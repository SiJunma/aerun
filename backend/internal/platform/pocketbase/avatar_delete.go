package pocketbase

// Avatar delete (DELETE /api/aerun/me/avatar and DELETE /api/aerun/users/{id}/avatar).
//
// The mirror of the upload: same response shape (`avatar_url` plus
// `request_id`), and the same writer — the only writer of `users.avatar`
// besides the upload itself. PATCH /me/profile cannot do this: its allowlist
// has no avatar field, and a text column could never clear a stored file
// anyway.
//
// ACCESS. The self path is gated on `edit_self_avatar`, the others path on
// `edit_others_avatars` — the two keys from the permission matrix that govern
// avatars in own and others' profiles. A banned account holds neither (the
// status narrowing strips every permission), and a pending account keeps the
// self key, exactly as it does for the upload. The others path additionally
// applies the shared staff rank matrix (staff_authority.go), like the
// nickname and profile commands aimed at another account, and refuses
// self-targets: deleting your own avatar through the staff path would bypass
// the self key, so it belongs on /me/avatar.
//
// HOW THE FILE FIELD IS CLEARED. `record.Set(avatarFieldName, "")` does not
// leave a stray empty string in the column and does not need a separate
// storage call. The FileField setter normalizes through
// `normalizeValue`/`toSliceValue` (PocketBase v0.40.4, core/field_file.go),
// and `list.ToUniqueStringSlice("")` yields nothing, so the raw value becomes
// "". On Save the field's Intercept (UpdateExecute) re-reads the stored name
// (`getLatestOldValue`), diffs old against new in `rememberFilesToDelete`,
// and the AfterUpdate hook runs `processFilesToDelete`, which deletes the
// file — and its thumbs — from storage. Clearing is therefore the same
// mechanism that already deletes the previous file when the field is
// overwritten, so a deleted avatar cannot stay behind as an orphan.
//
// The command is idempotent by construction: deleting with no avatar stored
// is a no-op diff that still answers 200 with an empty `avatar_url`, so a
// retried request converges instead of erroring. It carries no
// enforceIdempotency envelope for the same reason the upload skips it —
// there is nothing a second execution could duplicate.
//
// AUDIT. The upload does not write an audit row, but the sibling self-service
// mutations do (password_change, email_change, provider_unlink in
// account_credentials.go), with a warn-only failure: an audit write must never
// fail a mutation that already succeeded. This command follows that pattern,
// and only for an actual deletion — a repeat delete with nothing stored
// writes no row, because there is nothing to audit.

import (
	"net/http"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// deleteMyAvatarHandler removes the caller's own avatar: the stored file and
// the avatar_url reference, in one save.
//
// The access rule mirrors the upload's, plus the permission the upload never
// consulted: the caller must hold `edit_self_avatar`. A role that had the key
// revoked — or never held it, like spectator — cannot clear its own avatar.
// Pending accounts keep the self-service right (the status narrowing preserves
// the key), exactly as they do for the upload.
func deleteMyAvatarHandler(e *core.RequestEvent) error {
	record := e.Auth
	if record == nil {
		return router.NewUnauthorizedError("authentication is required for this action", nil)
	}
	if record.Collection().Name != usersCollectionName {
		return router.NewForbiddenError("this endpoint serves forum accounts only", nil)
	}
	if acc := AccessFrom(e); acc.Status == auth.StatusBanned {
		return router.NewForbiddenError("banned accounts cannot delete their avatar", nil)
	}
	if acc := AccessFrom(e); !auth.Has(acc.Permissions, auth.PermEditSelfAvatar) {
		return router.NewForbiddenError("you are not allowed to delete your avatar", nil)
	}

	if err := clearOwnedAvatar(e, record); err != nil {
		return err
	}

	return e.JSON(http.StatusOK, map[string]any{
		"avatar_url": "",
		"request_id": requestIDFrom(e),
	})
}

// deleteUserAvatarHandler removes ANOTHER account's avatar: the stored file
// and the avatar_url reference, in one save.
//
// The shape follows the neighbouring staff-on-another-account commands
// (changeUserNicknameHandler, updateUserProfileHandler): the target travels in
// the path as {id}, the permission is checked in the handler, and the staff
// rank matrix decides WHOM the permission may be aimed at. Guests get 401,
// like the self path. The target's STATUS is never checked here: a
// soft-deleted, pending or banned target is edited by the same permission and
// rank checks as an active one — only the rights govern, never the status.
// A missing record answers 404; that is the only 404 on this path. The
// delete is idempotent like the self path: a repeat delete is a 200 with an
// empty avatar_url.
func deleteUserAvatarHandler(e *core.RequestEvent) error {
	record := e.Auth
	if record == nil {
		return router.NewUnauthorizedError("authentication is required for this action", nil)
	}
	if record.Collection().Name != usersCollectionName {
		return router.NewForbiddenError("this endpoint serves forum accounts only", nil)
	}
	acc := AccessFrom(e)
	if !auth.Has(acc.Permissions, auth.PermEditOthersAvatars) {
		return forbiddenError("you are not allowed to delete other members' avatars")
	}

	targetID := e.Request.PathValue("id")
	target, err := e.App.FindRecordById(usersCollectionName, targetID)
	if err != nil || target == nil {
		return notFoundError("user not found")
	}
	// One's own avatar is never a staff-path target: the self key governs
	// it, and reaching it here would bypass that gate. Use /me/avatar.
	if targetID == record.Id {
		return forbiddenError("you cannot delete your own avatar here; use /me/avatar")
	}
	if err := checkStaffRank(e.App, acc.Role, auth.Role(target.GetString("role")), staffRankMessages{
		targetAbove: "you cannot delete the avatar of a higher-ranked account",
		notLower:    "you can only delete the avatar of a strictly lower-ranked account",
		notStaff:    "you are not allowed to delete other members' avatars",
	}); err != nil {
		return err
	}

	targetNickname := target.GetString("nickname")
	if err := clearAvatar(e, target, record.Id, map[string]any{
		"target_id":       target.Id,
		"target_nickname": targetNickname,
	}); err != nil {
		return err
	}

	return e.JSON(http.StatusOK, map[string]any{
		"id":         target.Id,
		"avatar_url": "",
		"request_id": requestIDFrom(e),
	})
}

// clearOwnedAvatar clears both avatar columns of the caller's own record in
// a single save, audited as a self-service deletion.
//
// One save is enough, unlike the upload's two: the file name is already known
// here, so avatar_url needs no value computed from the save result. A record
// with no avatar stored is a no-op save that still succeeds, which is what
// makes the endpoint idempotent.
func clearOwnedAvatar(e *core.RequestEvent, record *core.Record) error {
	return clearAvatar(e, record, record.Id, map[string]any{
		"target_id": record.Id,
	})
}

// clearAvatar clears both avatar columns of a record in a single save.
//
// The audit names the ACTOR as performer — for the self path that is the
// record itself, for the staff path it is the staff account — and carries the
// target in the details, mirroring adminDeleteUserHandler, which names its
// target by id and nickname. Only an actual deletion is audited: a repeat
// delete with nothing stored writes no row, because there is nothing to
// audit.
func clearAvatar(e *core.RequestEvent, record *core.Record, performerID string, details map[string]any) error {
	hadAvatar := record.GetString(avatarFieldName) != "" || record.GetString(avatarURLFieldName) != ""

	record.Set(avatarFieldName, "")
	record.Set(avatarURLFieldName, "")
	if err := e.App.Save(record); err != nil {
		return internalError("failed to delete the avatar", err)
	}

	if hadAvatar {
		if err := recordAuditLog(e.App, "avatar_delete", performerID, details); err != nil {
			e.App.Logger().Warn("avatar delete could not be audited", "error", err, "userId", record.Id)
		}
	}

	return nil
}

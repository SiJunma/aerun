package pocketbase

// Profile hero (cover banner) delete: DELETE /api/aerun/me/hero and
// DELETE /api/aerun/users/{id}/hero.
//
// The mirror of the avatar delete (avatar_delete.go): same response shape
// (`hero_url` plus `request_id`), same single-save clear — `record.Set(field,
// "")` on a FileField normalizes to an empty value and PocketBase deletes the
// stored file on save, so a repeated delete is an idempotent no-op that still
// answers 200. No enforceIdempotency envelope for the same reason as the
// avatar delete: there is nothing a second execution could duplicate.
//
// ACCESS mirrors the avatar delete: the self path requires `edit_self_avatar`,
// the others path requires `edit_others_avatars` plus the staff rank matrix,
// and self-targets are refused on the staff path. A hero is a picture a member
// chooses for their public face exactly like their avatar, so it travels under
// the avatar keys rather than inventing a new permission for one banner.
//
// AUDIT: an actual deletion writes one `hero_delete` row (warn-only on
// failure, like the avatar delete); a repeat delete with nothing stored
// writes none. The upload writes no row, matching the avatar upload.

import (
	"net/http"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// deleteMyHeroHandler removes the caller's own profile hero: the stored file
// and the hero_url reference, in one save.
func deleteMyHeroHandler(e *core.RequestEvent) error {
	record := e.Auth
	if record == nil {
		return router.NewUnauthorizedError("authentication is required for this action", nil)
	}
	if record.Collection().Name != usersCollectionName {
		return router.NewForbiddenError("this endpoint serves forum accounts only", nil)
	}
	if acc := AccessFrom(e); acc.Status == auth.StatusBanned {
		return router.NewForbiddenError("banned accounts cannot delete their profile hero", nil)
	}
	if !auth.Has(AccessFrom(e).Permissions, auth.PermEditSelfAvatar) {
		return router.NewForbiddenError("you are not allowed to delete your profile hero", nil)
	}

	if err := clearHero(e, record, record.Id, map[string]any{
		"target_id": record.Id,
	}); err != nil {
		return err
	}

	return e.JSON(http.StatusOK, map[string]any{
		"hero_url":   "",
		"request_id": requestIDFrom(e),
	})
}

// deleteUserHeroHandler removes ANOTHER account's profile hero.
func deleteUserHeroHandler(e *core.RequestEvent) error {
	record := e.Auth
	if record == nil {
		return router.NewUnauthorizedError("authentication is required for this action", nil)
	}
	if record.Collection().Name != usersCollectionName {
		return router.NewForbiddenError("this endpoint serves forum accounts only", nil)
	}
	acc := AccessFrom(e)
	if !auth.Has(acc.Permissions, auth.PermEditOthersAvatars) {
		return forbiddenError("you are not allowed to delete other members' profile heroes")
	}

	targetID := e.Request.PathValue("id")
	target, err := e.App.FindRecordById(usersCollectionName, targetID)
	if err != nil || target == nil {
		return notFoundError("user not found")
	}
	if targetID == record.Id {
		return forbiddenError("you cannot delete your own profile hero here; use /me/hero")
	}
	if err := checkStaffRank(e.App, acc.Role, auth.Role(target.GetString("role")), staffRankMessages{
		targetAbove: "you cannot delete the profile hero of a higher-ranked account",
		notLower:    "you can only delete the profile hero of a strictly lower-ranked account",
		notStaff:    "you are not allowed to delete other members' profile heroes",
	}); err != nil {
		return err
	}

	if err := clearHero(e, target, record.Id, map[string]any{
		"target_id":       target.Id,
		"target_nickname": target.GetString("nickname"),
	}); err != nil {
		return err
	}

	return e.JSON(http.StatusOK, map[string]any{
		"id":         target.Id,
		"hero_url":   "",
		"request_id": requestIDFrom(e),
	})
}

// clearHero clears both hero columns of a record in a single save, audited as
// `hero_delete` only when something was actually stored.
func clearHero(e *core.RequestEvent, record *core.Record, performerID string, details map[string]any) error {
	hadHero := record.GetString(heroFieldName) != "" || record.GetString(heroURLFieldName) != ""

	record.Set(heroFieldName, "")
	record.Set(heroURLFieldName, "")
	if err := e.App.Save(record); err != nil {
		return internalError("failed to delete the profile hero", err)
	}

	if hadHero {
		if err := recordAuditLog(e.App, "hero_delete", performerID, details); err != nil {
			e.App.Logger().Warn("hero delete could not be audited", "error", err, "userId", record.Id)
		}
	}

	return nil
}

package pocketbase

// Profile hero (cover banner) upload: PUT /api/aerun/me/hero and
// PUT /api/aerun/users/{id}/hero.
//
// The mirror of the avatar upload (avatar_upload.go), with the one deliberate
// difference the hero's nature demands: the file keeps a `hero` base name, so
// stored files read as heroes in the data dir, not as a second avatar.
//
// Everything else is inherited unchanged: the format is sniffed from the bytes
// (never the client's Content-Type or filename), the stored name is derived
// from the sniffed extension, `hero_url` is rewritten to the host-agnostic
// /api/files path in a second save, and neither route carries the
// enforceIdempotency envelope — a multipart body can never satisfy its 512 KB
// buffering cap, and overwriting a single-select FileField is a converging
// replace (PocketBase deletes the previous file on overwrite).

import (
	"net/http"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

const (
	// heroFieldName is the FileField added by migration 1798500000.
	heroFieldName = "hero"
	// heroURLFieldName is the reference column the upload rewrites.
	heroURLFieldName = "hero_url"
	// heroFilePrefix is the base name of the stored hero file.
	heroFilePrefix = "hero"
	// heroUploadMaxBytes is the per-file ceiling, matching the FileField's
	// 2 MB size (see the migration) — the same cap the avatar upload enforces:
	// generous for a cropped banner strip, and it keeps member uploads bounded
	// next to the avatar's.
	heroUploadMaxBytes int64 = 2 << 20
)

// uploadMyHeroHandler stores a new hero banner for the caller's own account.
//
// The access rule mirrors the avatar upload exactly: any authenticated forum
// account except a banned one. Pending accounts keep the self-service right;
// their hero, like their avatar, is stored but not publicly served (the
// ViewRule only publishes active accounts).
func uploadMyHeroHandler(e *core.RequestEvent) error {
	record := e.Auth
	if record == nil {
		return router.NewUnauthorizedError("authentication is required for this action", nil)
	}
	if record.Collection().Name != usersCollectionName {
		return router.NewForbiddenError("this endpoint serves forum accounts only", nil)
	}
	if acc := AccessFrom(e); acc.Status == auth.StatusBanned {
		return router.NewForbiddenError("banned accounts cannot change their profile hero", nil)
	}

	heroURL, err := storeOwnedHero(e, record)
	if err != nil {
		return err
	}

	return e.JSON(http.StatusOK, map[string]any{
		"hero_url":   heroURL,
		"request_id": requestIDFrom(e),
	})
}

// uploadUserHeroHandler stores a new hero banner for ANOTHER account.
//
// Gated on `edit_others_avatars` plus the staff rank matrix, like the staff
// avatar upload: a hero is a picture on somebody else's face of the forum, and
// the permission that governs repainting their avatar is the one that governs
// repainting their banner. Self-targets are refused — your own hero belongs
// on /me/hero.
func uploadUserHeroHandler(e *core.RequestEvent) error {
	record := e.Auth
	if record == nil {
		return router.NewUnauthorizedError("authentication is required for this action", nil)
	}
	if record.Collection().Name != usersCollectionName {
		return router.NewForbiddenError("this endpoint serves forum accounts only", nil)
	}
	acc := AccessFrom(e)
	if !auth.Has(acc.Permissions, auth.PermEditOthersAvatars) {
		return forbiddenError("you are not allowed to change other members' profile heroes")
	}

	targetID := e.Request.PathValue("id")
	target, err := e.App.FindRecordById(usersCollectionName, targetID)
	if err != nil || target == nil {
		return notFoundError("user not found")
	}
	if targetID == record.Id {
		return forbiddenError("you cannot change your own profile hero here; use /me/hero")
	}
	if err := checkStaffRank(e.App, acc.Role, auth.Role(target.GetString("role")), staffRankMessages{
		targetAbove: "you cannot change the profile hero of a higher-ranked account",
		notLower:    "you can only change the profile hero of a strictly lower-ranked account",
		notStaff:    "you are not allowed to change other members' profile heroes",
	}); err != nil {
		return err
	}

	heroURL, err := storeOwnedHero(e, target)
	if err != nil {
		return err
	}

	return e.JSON(http.StatusOK, map[string]any{
		"id":         target.Id,
		"hero_url":   heroURL,
		"request_id": requestIDFrom(e),
	})
}

// storeOwnedHero writes the uploaded file onto a record's hero field and
// returns the rewritten hero_url. Two saves, like the avatar's: PocketBase
// assigns the stored file name during the save, so the reference can only be
// built once the name is known.
func storeOwnedHero(e *core.RequestEvent, record *core.Record) (string, error) {
	data, err := readImageUploadMax(e, "hero", heroUploadMaxBytes)
	if err != nil {
		return "", err
	}

	name := heroFilePrefix + avatarExtension(data)
	if name == heroFilePrefix+".bin" {
		return "", validationError("hero must be a PNG, JPEG, WebP or GIF image")
	}

	file, err := filesystem.NewFileFromBytes(data, name)
	if err != nil {
		return "", internalError("failed to read the uploaded hero", err)
	}
	record.Set(heroFieldName, file)
	if err := e.App.Save(record); err != nil {
		return "", internalError("failed to store the hero", err)
	}

	record.Set(heroURLFieldName, AvatarFilePath(record.Collection().Id, record.Id, record.GetString(heroFieldName)))
	if err := e.App.Save(record); err != nil {
		return "", internalError("failed to update the hero reference", err)
	}

	return record.GetString(heroURLFieldName), nil
}

package pocketbase

// Profile field editing (2026-10-02).
//
// Routes:
//
//	PATCH /api/aerun/me/profile
//	PATCH /api/aerun/users/{id}/profile
//
// WHY THIS EXISTS: the legacy profile form has always existed and always saved
// through the ADMIN endpoint (`PATCH /admin/users/{id}`). Against the Go
// backend that stopped working in two separate ways, and neither was visible
// from the UI:
//
//   - Editing YOUR OWN profile never reached the server at all. The provider
//     called `updateSettings` for the settings blob and then merged everything
//     else into local React state, so a changed status line, bio or nickname
//     looked saved and vanished on reload.
//   - Editing SOMEONE ELSE'S profile went to the admin route, which requires
//     `user-tab permission` and whose body only carries role and status. A moderator
//     editing a player's bio got a 403; an admin got a 200 that discarded every
//     field they had just submitted.
//
// So the form had no working save path at all. This command is that path.
//
// NICKNAME IS NOT HERE, DELIBERATELY. It has its own commands because renaming
// is audited with both the old and new value and is bounded by the RANK matrix —
// moderators may only rename strictly lower accounts. Folding it in here would
// have meant either losing the audit or duplicating the rule in two places.
//
// The biographical fields have no dedicated permission in the legacy matrix —
// they were always writable — so they follow the account-tab gate: your own
// profile, or somebody else's if you hold edit_others_statuses, which is the
// same key the legacy UI already used to decide whether the tab is editable.
//
// `avatar_url` and `hero_url` are the two non-biographical fields here: the
// by-URL avatar and the by-URL hero banner, staged on the profile page and
// applied on Save (a file has its own PUT and never travels through this
// command). Each is accepted only as an external image URL — validated in
// applyProfile — and a staff write of either additionally requires
// `edit_others_avatars`, the key the staff upload endpoints gate the same
// changes on.

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// profileBodyBytes caps a profile save body. The bio column allows 65536
// characters; a Cyrillic bio alone is up to 128 KiB of UTF-8, so the body
// cap must clear that plus the remaining fields and JSON overhead.
const profileBodyBytes = 256 * 1024

// profileForm carries the writable profile columns. Every field is a POINTER so
// "absent" and "cleared to empty" are distinguishable: sending only `bio` must
// not wipe the location, and sending `"bio": ""` must clear it.
//
// `nickname` is absent from this struct on purpose — see the file header.
// `avatar_url` and `hero_url` are the one avatar/hero field pair this command
// accepts — and ONLY as EXTERNAL image URLs, staged by the profile page's
// by-URL mode and applied on Save. A file never travels here: its PUT endpoint
// is the save. Each value is validated in applyProfile (http(s) only, image
// extension, 512 characters) and, when accepted, replaces any stored file:
// the readers prefer the file field over the column, so a leftover file would
// keep painting the old picture over the new URL. A resolved /api/files/...
// URL is refused outright — writing it back would point the column at a file
// this very save deletes from storage.
type profileForm struct {
	StatusLine *string `json:"status_line"`
	Bio        *string `json:"bio"`
	Location   *string `json:"location"`
	Birthday   *string `json:"birthday"`
	Occupation *string `json:"occupation"`
	Interests  *string `json:"interests"`
	Contacts   *string `json:"contacts"`
	AvatarURL  *string `json:"avatar_url"`
	// HeroURL is the by-URL profile banner, the exact mirror of AvatarURL:
	// staged by the profile page's by-URL mode and applied on Save, validated
	// in applyProfile, and refused as a resolved /api/files path for the same
	// reason the avatar URL is. A file hero never travels here — its PUT
	// endpoint (hero_upload.go) is the save.
	HeroURL *string `json:"hero_url"`
	// LastSelectedCharacterID is which mask the author posts as.
	//
	// It is NOT a profile field a member may see or staff may change, so it is
	// excluded from applyProfile's allowlist and accepted ONLY on the self path.
	// It needs a route of its own anyway: the legacy UI saved it through the
	// admin endpoint, which requires user-tab permission and only carries role and
	// status — so picking a character answered 403 for every ordinary member.
	// The Firestore rules allowed exactly this one key on a user's own record
	// (PROJECT_CONTEXT.md, users.allow update), which is why it exists.
	LastSelectedCharacterID *string `json:"last_selected_character_id"`
	// Signature lives in users.settings, not a column. It travels here
	// because the settings command serves only the owner: a staffer
	// editing another member's signature had no save path at all, and
	// the form silently rolled the edit back (2026-12-28).
	Signature *string `json:"signature"`
}

// profileFieldNames is the ALLOWLIST. Fields are applied by iterating this list
// rather than the decoded JSON, so a client cannot reach a column the form does
// not name by sending an extra key.
var profileFieldNames = []string{
	"status_line", "bio", "location", "birthday", "occupation", "interests", "contacts", "avatar_url", "hero_url",
}

// profileFieldLengths mirrors the collection's own Max values, so a value that
// would fail at the database is refused with a readable message instead of a
// raw constraint error.
//
// "bio" is deliberately absent: it is effectively unlimited (migration
// 1798700000 raised the column Max to 65536, parity with posts.content). A missing key reads as 0 in Go, so the length check in
// applyProfile must only fire for fields actually present in this map —
// otherwise every non-empty bio would be refused as "too long".
var profileFieldLengths = map[string]int{
	"status_line": 256,
	"location":    128,
	"birthday":    32,
	"occupation":  128,
	"interests":   512,
	"contacts":    512,
	"avatar_url":  512,
	"hero_url":    512,
}

// avatarURLImageExtensions bounds the by-URL avatar to image files, mirroring
// the uploader's client-side check — the server is the one that enforces it.
var avatarURLImageExtensions = []string{".png", ".jpg", ".jpeg", ".webp", ".gif"}

func applyProfile(app core.App, record *core.Record, form profileForm) error {
	values := map[string]*string{
		"status_line": form.StatusLine,
		"bio":         form.Bio,
		"location":    form.Location,
		"birthday":    form.Birthday,
		"occupation":  form.Occupation,
		"interests":   form.Interests,
		"contacts":    form.Contacts,
		// avatar_url and hero_url are deliberately absent here: neither is a
		// trim-and-set column — see applyImageURL below, which validates the
		// value and clears the stored file field when a remote URL replaces
		// it. The loop skips both (a missing map entry reads as nil), and they
		// are handled after the loop so a refused URL fails the whole save
		// instead of leaving the other fields half-applied.
	}
	for _, name := range profileFieldNames {
		value := values[name]
		if value == nil {
			continue
		}
		trimmed := strings.TrimSpace(*value)
		// Only fields present in profileFieldLengths are bounded: "bio" is
		// unlimited, and a missing map key reads as 0, so a plain
		// `len > profileFieldLengths[name]` would refuse any non-empty bio.
		if max, ok := profileFieldLengths[name]; ok && len([]rune(trimmed)) > max {
			// Economy status styling (§13 п.17): a purchased status_style
			// raises the status_line cap for its owner. Checked against
			// the record being edited, so staff editing a foreign
			// profile benefits only from THAT account's entitlement.
			if name == "status_line" && app != nil {
				if extra := statusStyleLimit(app, record.Id); extra > 0 && len([]rune(trimmed)) <= extra {
					record.Set(name, trimmed)
					continue
				}
			}
			return validationError(name + " is too long")
		}
		record.Set(name, trimmed)
	}
	if form.AvatarURL != nil {
		if err := applyImageURL(record, *form.AvatarURL, avatarURLFieldName, avatarFieldName, "avatar_url"); err != nil {
			return err
		}
	}
	if form.HeroURL != nil {
		if err := applyImageURL(record, *form.HeroURL, heroURLFieldName, heroFieldName, "hero_url"); err != nil {
			return err
		}
	}
	if form.Signature != nil {
		settings, err := decodeSettings(record)
		if err != nil || settings == nil {
			settings = map[string]any{}
		}
		settings["signature"] = strings.TrimSpace(*form.Signature)
		record.Set("settings", settings)
	}
	return nil
}

// applyImageURL validates a staged by-URL image (avatar or hero banner) and
// writes it onto the record. The two pictures share one rule set, so they
// share one function: `urlField` is the reference column, `fileField` the file
// column an accepted remote URL replaces, and `label` names the column in
// refusal messages.
//
// ACCEPTED: an http(s) URL of at most 512 characters whose path ends in an
// image extension. REFUSED: data:/blob: URLs (the old inline-avatar failure
// — a data URL can never fit the 512-char column), scheme-relative or
// schemeless values, non-image extensions, and — the trap — a URL pointing
// at this forum's own /api/files/... path. The client resolves a stored file
// path against the backend origin for display, and writing that resolved URL
// back would point the column at a file this very save deletes (see below).
//
// A remote URL REPLACES a stored file picture: the readers prefer the file
// field over this column (normalizeUserProfile builds avatar_url from
// recordAvatarUrl first), so a leftover file would keep painting the old
// picture over the new URL — and the file would be orphaned, referenced by
// nothing. Clearing the field deletes the stored file on save, the same
// mechanism the delete endpoints rely on (avatar_delete.go, hero_delete.go).
//
// An empty value only clears the URL column: the delete endpoint — not this
// one — is the way to remove both, and a stored file left in place falls
// back into view through the file-first readers.
func applyImageURL(record *core.Record, raw, urlField, fileField, label string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		record.Set(urlField, "")
		return nil
	}
	if len([]rune(trimmed)) > profileFieldLengths[label] {
		return validationError(label + " is too long")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return validationError(label + " must be an http(s) URL")
	}
	if strings.HasPrefix(parsed.Path, "/api/files/") {
		return validationError(label + " must be an external image URL")
	}
	lower := strings.ToLower(parsed.Path)
	accepted := false
	for _, ext := range avatarURLImageExtensions {
		if strings.HasSuffix(lower, ext) {
			accepted = true
			break
		}
	}
	if !accepted {
		return validationError(label + " must end in .png, .jpg, .jpeg, .webp or .gif")
	}
	record.Set(urlField, trimmed)
	record.Set(fileField, "")
	return nil
}

func decodeProfileForm(raw []byte) (profileForm, error) {
	var form profileForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return form, validationError("invalid JSON body")
	}
	return form, nil
}

func profileResponse(record *core.Record) map[string]any {
	payload := map[string]any{}
	for _, name := range profileFieldNames {
		payload[name] = record.GetString(name)
	}
	return payload
}

func updateMyProfileHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication required for this action")
	}
	if e.Auth.Collection().Name != usersCollectionName {
		return forbiddenError("this endpoint serves forum accounts only")
	}

	acc := AccessFrom(e)
	if acc.Status == auth.StatusBanned {
		return forbiddenError("banned accounts cannot edit their profile")
	}
	if !auth.Has(acc.Permissions, auth.PermEditSelfProfile) {
		return forbiddenError("you are not allowed to edit your profile")
	}

	raw, err := readBodyLimited(e, profileBodyBytes)
	if err != nil {
		return err
	}
	form, err := decodeProfileForm(raw)
	if err != nil {
		return err
	}

	record := e.Auth
	// No extra avatar key is consulted for an avatar_url in this body: the
	// self upload endpoint (uploadMyAvatarHandler) likewise lets any
	// non-banned account change its own avatar, and the UI additionally
	// gates the uploader on `edit_self_avatar`. The staff path below is
	// stricter because its upload endpoint is.
	if err := applyProfile(e.App, record, form); err != nil {
		return err
	}
	// Self-only, and deliberately OUTSIDE applyProfile so the staff path can
	// never set it: choosing a mask is the author's own business.
	if form.LastSelectedCharacterID != nil {
		record.Set("last_selected_character_id", strings.TrimSpace(*form.LastSelectedCharacterID))
	}
	if err := e.App.Save(record); err != nil {
		return internalError("failed to save the profile", err)
	}

	return e.JSON(http.StatusOK, map[string]any{
		"profile":    profileResponse(record),
		"request_id": requestIDFrom(e),
	})
}

// updateUserProfileHandler edits another account's profile. Staff only, and
// subject to the same rank rule as renaming: a moderator may not edit a peer or
// anyone above, so staff authority cannot be aimed upward.
func updateUserProfileHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	targetID := e.Request.PathValue("id")
	acc := AccessFrom(e)

	// The biographical block is gated on `edit_others_profile`, NOT on
	// `edit_others_statuses` — that key names the one-line status under a
	// nickname, and reusing it here made the permission list say something the
	// code did not do.
	//
	// Default holder: admins only. Moderators have never held
	// edit_others_avatars, _statuses or _signatures either, so this keeps the
	// family consistent; a custom role can be granted the key per member.
	raw, err := readBodyLimited(e, profileBodyBytes)
	if err != nil {
		return err
	}
	form, err := decodeProfileForm(raw)
	if err != nil {
		return err
	}

	// A signature-only save needs only the signature key; any other
	// field in the body brings back the profile key.
	signatureOnly := form.Signature != nil && form.StatusLine == nil && form.Bio == nil &&
		form.Location == nil && form.Birthday == nil && form.Occupation == nil &&
		form.Interests == nil && form.Contacts == nil && form.AvatarURL == nil && form.HeroURL == nil
	if !signatureOnly && !auth.Has(acc.Permissions, auth.PermEditOthersProfile) {
		return forbiddenError("you are not allowed to edit other members' profiles")
	}

	// An avatar or hero URL is a PICTURE write, not a biographical one: the
	// staff upload endpoints gate the same changes on `edit_others_avatars`,
	// so this path must too — otherwise a staffer holding only
	// `edit_others_profile` could repaint somebody else's picture through a
	// field the upload would refuse them.
	if (form.AvatarURL != nil || form.HeroURL != nil) && !auth.Has(acc.Permissions, auth.PermEditOthersAvatars) {
		return forbiddenError("you are not allowed to change other members' avatars")
	}
	if form.Signature != nil && !auth.Has(acc.Permissions, auth.PermEditOthersSignatures) {
		return forbiddenError("you are not allowed to change other members' signatures")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		target, err := txApp.FindRecordById(usersCollectionName, targetID)
		if err != nil || target == nil {
			return 0, nil, notFoundError("user not found")
		}
		if err := checkNicknameRank(txApp, acc.Role, auth.Role(target.GetString("role")), target.GetString("nickname")); err != nil {
			return 0, nil, err
		}
		if err := applyProfile(txApp, target, form); err != nil {
			return 0, nil, err
		}
		if err := txApp.Save(target); err != nil {
			return 0, nil, internalError("failed to save the profile", err)
		}
		_ = recordAuditLog(txApp, "profile_edit", e.Auth.Id, map[string]any{
			"target_id":   target.Id,
			"status_line": target.GetString("status_line"),
		})
		return http.StatusOK, map[string]any{
			"id":         target.Id,
			"profile":    profileResponse(target),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

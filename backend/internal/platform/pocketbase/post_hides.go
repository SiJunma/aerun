package pocketbase

import (
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/forum"
)

// redactPostHides strips `[hide ...]` and `[hide_secured ...]` blocks that the
// current reader is not permitted to see from every post payload in-place.
// It mirrors `redactPostRolls`: `postPayload` projects the raw stored text,
// and redaction runs per-reader right before returning the response.
func redactPostHides(app core.App, payloads []map[string]any, acc AccessContext, viewerID string) {
	if len(payloads) == 0 {
		return
	}
	canBypass := auth.Has(acc.Permissions, auth.PermBypassHideTags)
	viewerPosts := 0
	if viewerID != "" && !canBypass {
		if userRec, err := app.FindRecordById(usersCollectionName, viewerID); err == nil && userRec != nil {
			viewerPosts = userRec.GetInt("posts_count")
		}
	}

	for _, payload := range payloads {
		content, ok := payload["content"].(string)
		if !ok || content == "" {
			continue
		}
		var authorID string
		if authorMap, ok := payload["author"].(map[string]any); ok && authorMap != nil {
			authorID, _ = authorMap["user_id"].(string)
		}
		redacted := forum.RedactHides(content, viewerID, authorID, viewerPosts, canBypass)
		if redacted != content {
			payload["content"] = redacted
		}
	}
}

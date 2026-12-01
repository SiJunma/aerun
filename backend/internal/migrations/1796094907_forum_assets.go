// 1796094907_forum_assets.go creates the `forum_assets` collection:
// admin-uploaded forum images (post banners, header/footer art, design
// images) with a stored size, so the Assets tab can show how much disk the
// uploads take.
//
//   - name (Text, required): display name, defaults to the uploaded file name.
//   - file (File, 1, 10 MB, PNG/JPEG/WebP/GIF): the image itself, served by
//     PocketBase at /api/files/<collection>/<record>/<file>.
//   - url (Text): the host-agnostic /api/files/... path, like the design
//     background *_url columns.
//   - size_bytes (Int): the uploaded byte count, stored at upload time — the
//     stats endpoint sums it instead of walking the storage dir.
//   - created_at / updated_at (Date): like designs/default_designs.
//
// Server-only (nil browser rules), like designs: all access goes through the
// command layer (GET/POST/DELETE /api/aerun/forum-assets, manage_designs).
package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyForumAssets, revertForumAssets)
}

const forumAssetsCollectionName = "forum_assets"

func forumAssetFields() []core.Field {
	return []core.Field{
		&core.TextField{Name: "name", Required: true, Max: 128},
		&core.FileField{
			Name:      "file",
			MaxSelect: 1,
			MaxSize:   designBackgroundFileMaxSize,
			MimeTypes: designBackgroundMimeTypes,
		},
		&core.TextField{Name: "url", Max: 512},
		&core.NumberField{Name: "size_bytes", OnlyInt: true},
		&core.DateField{Name: "created_at"},
		&core.DateField{Name: "updated_at"},
	}
}

func applyForumAssets(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumAssetsCollectionName)
	if err != nil {
		col = core.NewBaseCollection(forumAssetsCollectionName)
		col.Fields.Add(forumAssetFields()...)
		// Server-only, like designs: all access goes through the command layer.
		col.ListRule = nil
		col.ViewRule = nil
		col.CreateRule = nil
		col.UpdateRule = nil
		col.DeleteRule = nil
		if err := app.Save(col); err != nil {
			return fmt.Errorf("create forum_assets: %w", err)
		}
	}

	return nil
}

func revertForumAssets(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumAssetsCollectionName)
	if err != nil || col == nil {
		return nil
	}
	return app.Delete(col)
}

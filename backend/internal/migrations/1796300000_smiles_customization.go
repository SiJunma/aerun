// 1796300000_smiles_customization.go creates the collections for customizable
// forum smile packs (`smile_groups`, `smile_items`) and per-user custom
// smiles (`user_smiles`). The three legacy packs from `src/config/smiles.js`
// are NOT seeded here — call SeedLegacySmiles() explicitly (tests, or the
// production OnServe hook) to avoid running ~150 record inserts on every
// fresh test database, which stalls the test suite on Windows.
//
// All three collections are server-only (nil browser rules): all reads and
// mutations go through the /api/aerun/* command layer.
package migrations

import (
	"fmt"
	"time"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applySmilesCustomization, revertSmilesCustomization)
}

const (
	smileGroupsCollectionName = "smile_groups"
	smileItemsCollectionName  = "smile_items"
	userSmilesCollectionName  = "user_smiles"
	smileItemFileMaxSize      = int64(5 << 20)
)

var smileItemMimeTypes = []string{
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
}

type seedSmileItem struct {
	Code string
	URL  string
}

type seedSmilePack struct {
	Slug  string
	Name  string
	Items []seedSmileItem
}

var legacySmilePacks = []seedSmilePack{
	{
		Slug: "jcdragon",
		Name: "JC Dragon",
		Items: []seedSmileItem{
			{Code: "[jcdragon]", URL: "/smiles/jcdragon/48166312_jcdragon.gif"},
			{Code: "[jcdragonahh]", URL: "/smiles/jcdragon/48166348_jcdragonahh.gif"},
			{Code: "[jcdragonawak]", URL: "/smiles/jcdragon/48166391_jcdragonawak.gif"},
			{Code: "[jcdragonbad]", URL: "/smiles/jcdragon/48166413_jcdragonbad.gif"},
			{Code: "[jcdragonbite]", URL: "/smiles/jcdragon/48166460_jcdragonbite.gif"},
			{Code: "[jcdragonbiteebby]", URL: "/smiles/jcdragon/48166478_jcdragonbiteebby.gif"},
			{Code: "[jcdragoncom]", URL: "/smiles/jcdragon/48166836_jcdragoncom.gif"},
			{Code: "[jcdragoncool]", URL: "/smiles/jcdragon/48166861_jcdragoncool.gif"},
			{Code: "[jcdragoncrazy]", URL: "/smiles/jcdragon/48166915_jcdragoncrazy.gif"},
			{Code: "[jcdragoncry]", URL: "/smiles/jcdragon/48166966_jcdragoncry.gif"},
			{Code: "[jcdragondrink]", URL: "/smiles/jcdragon/48166994_jcdragondrink.gif"},
			{Code: "[jcdragondrool]", URL: "/smiles/jcdragon/48167118_jcdragondrool.gif"},
			{Code: "[jcdragoneat]", URL: "/smiles/jcdragon/48167179_jcdragoneat.gif"},
			{Code: "[jcdragonerr]", URL: "/smiles/jcdragon/48167223_jcdragonerr.gif"},
			{Code: "[jcdragonfall]", URL: "/smiles/jcdragon/48167313_jcdragonfall.gif"},
			{Code: "[jcdragonhehe]", URL: "/smiles/jcdragon/48167359_jcdragonhehe.gif"},
			{Code: "[jcdragonhi]", URL: "/smiles/jcdragon/48167400_jcdragonhi.gif"},
			{Code: "[jcdragonhot]", URL: "/smiles/jcdragon/48167424_jcdragonhot.gif"},
			{Code: "[jcdragonhug]", URL: "/smiles/jcdragon/48167546_jcdragonhug.gif"},
			{Code: "[jcdragonhuh]", URL: "/smiles/jcdragon/48167601_jcdragonhuh.gif"},
			{Code: "[jcdragonhuhebby]", URL: "/smiles/jcdragon/48167634_jcdragonhuhebby.gif"},
			{Code: "[jcdragonidle]", URL: "/smiles/jcdragon/48167668_jcdragonidle.gif"},
			{Code: "[jcdragonkake]", URL: "/smiles/jcdragon/48167705_jcdragonkake.gif"},
			{Code: "[jcdragonkeke]", URL: "/smiles/jcdragon/48167798_jcdragonkeke.gif"},
			{Code: "[jcdragonlick]", URL: "/smiles/jcdragon/48167826_jcdragonlick.gif"},
			{Code: "[jcdragonlines]", URL: "/smiles/jcdragon/48167869_jcdragonlines.gif"},
			{Code: "[jcdragonlol]", URL: "/smiles/jcdragon/48167909_jcdragonlol.gif"},
			{Code: "[jcdragonmad]", URL: "/smiles/jcdragon/48167947_jcdragonmad.gif"},
			{Code: "[jcdragonmadebby]", URL: "/smiles/jcdragon/48167996_jcdragonmadebby.gif"},
			{Code: "[jcdragonman]", URL: "/smiles/jcdragon/48168032_jcdragonman.gif"},
			{Code: "[jcdragonmos]", URL: "/smiles/jcdragon/48168073_jcdragonmos.gif"},
			{Code: "[jcdragonmusic]", URL: "/smiles/jcdragon/48168108_jcdragonmusic.gif"},
			{Code: "[jcdragonnod]", URL: "/smiles/jcdragon/48168129_jcdragonnod.gif"},
			{Code: "[jcdragonnodebby]", URL: "/smiles/jcdragon/48168151_jcdragonnodebby.gif"},
			{Code: "[jcdragonpet]", URL: "/smiles/jcdragon/48168194_jcdragonpet.gif"},
			{Code: "[jcdragonpoke]", URL: "/smiles/jcdragon/48168290_jcdragonpoke.gif"},
			{Code: "[jcdragonpounce]", URL: "/smiles/jcdragon/48168322_jcdragonpounce.gif"},
			{Code: "[jcdragonpray]", URL: "/smiles/jcdragon/48168393_jcdragonpray.gif"},
			{Code: "[jcdragonpu]", URL: "/smiles/jcdragon/48168435_jcdragonpu.gif"},
			{Code: "[jcdragonQQ]", URL: "/smiles/jcdragon/48168471_jcdragonQQ.gif"},
			{Code: "[jcdragonscratch]", URL: "/smiles/jcdragon/48168516_jcdragonscratch.gif"},
			{Code: "[jcdragonshock]", URL: "/smiles/jcdragon/48168559_jcdragonshock.gif"},
			{Code: "[jcdragonshockebby]", URL: "/smiles/jcdragon/48168611_jcdragonshockebby.gif"},
			{Code: "[jcdragonshy]", URL: "/smiles/jcdragon/48168641_jcdragonshy.gif"},
			{Code: "[jcdragonsleep]", URL: "/smiles/jcdragon/48170651_jcdragonsleep.gif"},
			{Code: "[jcdragonsneeze]", URL: "/smiles/jcdragon/48170734_jcdragonsneeze.gif"},
			{Code: "[jcdragonspin]", URL: "/smiles/jcdragon/48170897_jcdragonspin.gif"},
			{Code: "[jcdragonstretch]", URL: "/smiles/jcdragon/48170945_jcdragonstretch.gif"},
			{Code: "[jcdragontail]", URL: "/smiles/jcdragon/48170996_jcdragontail.gif"},
			{Code: "[jcdragontailfaster]", URL: "/smiles/jcdragon/48171069_jcdragontailfaster.gif"},
			{Code: "[jcdragontea]", URL: "/smiles/jcdragon/48171125_jcdragontea.gif"},
			{Code: "[jcdragontired]", URL: "/smiles/jcdragon/48171319_jcdragontired.gif"},
			{Code: "[jcdragontrick]", URL: "/smiles/jcdragon/48171345_jcdragontrick.gif"},
			{Code: "[jcdragonwant]", URL: "/smiles/jcdragon/48171439_jcdragonwant.gif"},
			{Code: "[jcdragonxd]", URL: "/smiles/jcdragon/48171858_jcdragonxd.gif"},
			{Code: "[jcdragonxp]", URL: "/smiles/jcdragon/48172196_jcdragonxp.gif"},
			{Code: "[jcdragonyawn]", URL: "/smiles/jcdragon/48172240_jcdragonyawn.gif"},
		},
	},
	{
		Slug: "possum",
		Name: "Possum",
		Items: []seedSmileItem{
			{Code: "[possumdead]", URL: "/smiles/possum/possumdead.png"},
			{Code: "[possumfishy]", URL: "/smiles/possum/possumfishy.png"},
			{Code: "[possumhappy]", URL: "/smiles/possum/possumhappy.png"},
			{Code: "[possumhehe]", URL: "/smiles/possum/possumhehe.png"},
			{Code: "[possumlove]", URL: "/smiles/possum/possumlove.png"},
			{Code: "[possumscared]", URL: "/smiles/possum/possumscared.png"},
			{Code: "[possumsleep]", URL: "/smiles/possum/possumsleep.png"},
		},
	},
	{
		Slug: "tumblr",
		Name: "Tumblr",
		Items: []seedSmileItem{
			{Code: "[tumblr118689]", URL: "/smiles/tumblr/118689.gif"},
			{Code: "[tumblr973311]", URL: "/smiles/tumblr/973311.gif"},
			{Code: "[tumblr796028]", URL: "/smiles/tumblr/796028.gif"},
			{Code: "[tumblr67429]", URL: "/smiles/tumblr/67429.gif"},
			{Code: "[tumblr987153]", URL: "/smiles/tumblr/987153.gif"},
			{Code: "[tumblrJ5rGh9L]", URL: "/smiles/tumblr/J5rGh9L.gif"},
			{Code: "[tumblrY3ZccWl]", URL: "/smiles/tumblr/Y3ZccWl.gif"},
			{Code: "[tumblr195515]", URL: "/smiles/tumblr/195515.gif"},
			{Code: "[tumblr977830]", URL: "/smiles/tumblr/977830.gif"},
			{Code: "[tumblr26610]", URL: "/smiles/tumblr/26610.gif"},
			{Code: "[tumblr450765]", URL: "/smiles/tumblr/450765.gif"},
			{Code: "[tumblr28372]", URL: "/smiles/tumblr/28372.gif"},
			{Code: "[tumblr528808]", URL: "/smiles/tumblr/528808.gif"},
			{Code: "[tumblr799065]", URL: "/smiles/tumblr/799065.gif"},
			{Code: "[tumblr840308]", URL: "/smiles/tumblr/840308.gif"},
			{Code: "[tumblr650344]", URL: "/smiles/tumblr/650344.gif"},
			{Code: "[tumblr141341]", URL: "/smiles/tumblr/141341.gif"},
			{Code: "[tumblr949621]", URL: "/smiles/tumblr/949621.gif"},
			{Code: "[tumblr670102]", URL: "/smiles/tumblr/670102.gif"},
			{Code: "[tumblr763081]", URL: "/smiles/tumblr/763081.gif"},
			{Code: "[tumblr164758]", URL: "/smiles/tumblr/164758.gif"},
			{Code: "[tumblr95667]", URL: "/smiles/tumblr/95667.gif"},
			{Code: "[tumblr796896]", URL: "/smiles/tumblr/796896.gif"},
			{Code: "[tumblr557311]", URL: "/smiles/tumblr/557311.gif"},
			{Code: "[tumblr577535]", URL: "/smiles/tumblr/577535.gif"},
			{Code: "[tumblr167096]", URL: "/smiles/tumblr/167096.gif"},
			{Code: "[tumblr144232]", URL: "/smiles/tumblr/144232.gif"},
			{Code: "[tumblr778918]", URL: "/smiles/tumblr/778918.gif"},
			{Code: "[tumblr354889]", URL: "/smiles/tumblr/354889.gif"},
			{Code: "[tumblr559106]", URL: "/smiles/tumblr/559106.gif"},
			{Code: "[tumblr377849]", URL: "/smiles/tumblr/377849.gif"},
			{Code: "[tumblr54825]", URL: "/smiles/tumblr/54825.gif"},
			{Code: "[tumblr898264]", URL: "/smiles/tumblr/898264.gif"},
			{Code: "[tumblr729026]", URL: "/smiles/tumblr/729026.gif"},
			{Code: "[tumblr667443]", URL: "/smiles/tumblr/667443.gif"},
			{Code: "[tumblr422545]", URL: "/smiles/tumblr/422545.gif"},
			{Code: "[tumblr137277]", URL: "/smiles/tumblr/137277.gif"},
			{Code: "[tumblr529698]", URL: "/smiles/tumblr/529698.gif"},
			{Code: "[tumblr247060]", URL: "/smiles/tumblr/247060.gif"},
			{Code: "[tumblr117191]", URL: "/smiles/tumblr/117191.gif"},
			{Code: "[tumblr490690]", URL: "/smiles/tumblr/490690.gif"},
			{Code: "[tumblr715011]", URL: "/smiles/tumblr/715011.gif"},
			{Code: "[tumblr808207]", URL: "/smiles/tumblr/808207.gif"},
			{Code: "[tumblr432162]", URL: "/smiles/tumblr/432162.gif"},
			{Code: "[tumblr774139]", URL: "/smiles/tumblr/774139.gif"},
			{Code: "[tumblr485065]", URL: "/smiles/tumblr/485065.gif"},
			{Code: "[tumblr181036]", URL: "/smiles/tumblr/181036.gif"},
			{Code: "[tumblr816044]", URL: "/smiles/tumblr/816044.gif"},
			{Code: "[tumblr761887]", URL: "/smiles/tumblr/761887.gif"},
			{Code: "[tumblr137447]", URL: "/smiles/tumblr/137447.gif"},
			{Code: "[tumblr104763]", URL: "/smiles/tumblr/104763.gif"},
			{Code: "[tumblr509514]", URL: "/smiles/tumblr/509514.gif"},
			{Code: "[tumblr327249]", URL: "/smiles/tumblr/327249.gif"},
			{Code: "[tumblr782499]", URL: "/smiles/tumblr/782499.gif"},
			{Code: "[tumblr92025]", URL: "/smiles/tumblr/92025.gif"},
			{Code: "[tumblr59474]", URL: "/smiles/tumblr/59474.gif"},
			{Code: "[tumblr868492]", URL: "/smiles/tumblr/868492.gif"},
			{Code: "[tumblr598630]", URL: "/smiles/tumblr/598630.gif"},
			{Code: "[tumblr724616]", URL: "/smiles/tumblr/724616.gif"},
			{Code: "[tumblr270010]", URL: "/smiles/tumblr/270010.gif"},
			{Code: "[tumblr718690]", URL: "/smiles/tumblr/718690.gif"},
			{Code: "[tumblr448441]", URL: "/smiles/tumblr/448441.gif"},
			{Code: "[tumblr202919]", URL: "/smiles/tumblr/202919.gif"},
			{Code: "[tumblr593941]", URL: "/smiles/tumblr/593941.gif"},
			{Code: "[tumblr482053]", URL: "/smiles/tumblr/482053.gif"},
			{Code: "[tumblr325411]", URL: "/smiles/tumblr/325411.gif"},
			{Code: "[tumblr575927]", URL: "/smiles/tumblr/575927.gif"},
			{Code: "[tumblr452670]", URL: "/smiles/tumblr/452670.gif"},
			{Code: "[tumblr979416]", URL: "/smiles/tumblr/979416.gif"},
			{Code: "[tumblr48033]", URL: "/smiles/tumblr/48033.gif"},
			{Code: "[tumblr57019]", URL: "/smiles/tumblr/57019.gif"},
			{Code: "[tumblr556846]", URL: "/smiles/tumblr/556846.gif"},
			{Code: "[tumblr945533]", URL: "/smiles/tumblr/945533.gif"},
			{Code: "[tumblr119943]", URL: "/smiles/tumblr/119943.gif"},
			{Code: "[tumblr493746]", URL: "/smiles/tumblr/493746.gif"},
			{Code: "[tumblr606977]", URL: "/smiles/tumblr/606977.gif"},
			{Code: "[tumblr96074]", URL: "/smiles/tumblr/96074.gif"},
			{Code: "[tumblr942476]", URL: "/smiles/tumblr/942476.gif"},
			{Code: "[tumblr466266]", URL: "/smiles/tumblr/466266.gif"},
			{Code: "[tumblr620473]", URL: "/smiles/tumblr/620473.gif"},
			{Code: "[tumblr345826]", URL: "/smiles/tumblr/345826.gif"},
			{Code: "[tumblr374191]", URL: "/smiles/tumblr/374191.gif"},
			{Code: "[tumblr986992]", URL: "/smiles/tumblr/986992.gif"},
			{Code: "[tumblr364522]", URL: "/smiles/tumblr/364522.gif"},
			{Code: "[tumblr143761]", URL: "/smiles/tumblr/143761.gif"},
			{Code: "[tumblr228247]", URL: "/smiles/tumblr/228247.gif"},
			{Code: "[tumblr76730]", URL: "/smiles/tumblr/76730.gif"},
			{Code: "[tumblr766951]", URL: "/smiles/tumblr/766951.gif"},
			{Code: "[tumblr579950]", URL: "/smiles/tumblr/579950.gif"},
		},
	},
}

func applySmilesCustomization(app core.App) error {
	groupsCol, err := ensureSmileGroupsCollection(app)
	if err != nil {
		return err
	}
	if _, err := ensureSmileItemsCollection(app, groupsCol.Id); err != nil {
		return err
	}
	if err := ensureUserSmilesCollection(app); err != nil {
		return err
	}

	return nil
}

func ensureSmileGroupsCollection(app core.App) (*core.Collection, error) {
	col, err := app.FindCollectionByNameOrId(smileGroupsCollectionName)
	if err == nil && col != nil {
		return col, nil
	}
	col = core.NewBaseCollection(smileGroupsCollectionName)
	col.Fields.Add(
		&core.TextField{Name: "name", Required: true, Max: 64},
		&core.TextField{Name: "slug", Required: true, Max: 64},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
		&core.BoolField{Name: "enabled"},
		&core.DateField{Name: "created_at"},
		&core.DateField{Name: "updated_at"},
	)
	col.ListRule = nil
	col.ViewRule = nil
	col.CreateRule = nil
	col.UpdateRule = nil
	col.DeleteRule = nil
	col.AddIndex("idx_smile_groups_slug", true, "slug", "")
	if err := app.Save(col); err != nil {
		return nil, fmt.Errorf("create smile_groups: %w", err)
	}
	return col, nil
}

func ensureSmileItemsCollection(app core.App, groupsColID string) (*core.Collection, error) {
	col, err := app.FindCollectionByNameOrId(smileItemsCollectionName)
	if err == nil && col != nil {
		return col, nil
	}
	col = core.NewBaseCollection(smileItemsCollectionName)
	col.Fields.Add(
		&core.RelationField{
			Name:          "group",
			CollectionId:  groupsColID,
			MaxSelect:     1,
			Required:      true,
			CascadeDelete: true,
		},
		&core.TextField{Name: "code", Required: true, Max: 64},
		&core.FileField{
			Name:      "image",
			MaxSelect: 1,
			MaxSize:   smileItemFileMaxSize,
			MimeTypes: smileItemMimeTypes,
		},
		&core.TextField{Name: "image_url", Max: 512},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
		&core.BoolField{Name: "enabled"},
		&core.DateField{Name: "created_at"},
		&core.DateField{Name: "updated_at"},
	)
	col.ListRule = nil
	col.ViewRule = nil
	col.CreateRule = nil
	col.UpdateRule = nil
	col.DeleteRule = nil
	col.AddIndex("idx_smile_items_code", true, "code", "")
	col.AddIndex("idx_smile_items_group", false, "group", "")
	if err := app.Save(col); err != nil {
		return nil, fmt.Errorf("create smile_items: %w", err)
	}
	return col, nil
}

func ensureUserSmilesCollection(app core.App) error {
	if col, err := app.FindCollectionByNameOrId(userSmilesCollectionName); err == nil && col != nil {
		return nil
	}
	usersCol, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return fmt.Errorf("users collection missing for user_smiles: %w", err)
	}
	col := core.NewBaseCollection(userSmilesCollectionName)
	col.Fields.Add(
		&core.RelationField{
			Name:          "owner",
			CollectionId:  usersCol.Id,
			MaxSelect:     1,
			Required:      true,
			CascadeDelete: true,
		},
		&core.TextField{Name: "group_name", Required: true, Max: 40},
		&core.TextField{Name: "image_url", Required: true, Max: 2048},
		&core.TextField{Name: "code", Required: true, Max: 64},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
		&core.DateField{Name: "created_at"},
		&core.DateField{Name: "updated_at"},
	)
	col.ListRule = nil
	col.ViewRule = nil
	col.CreateRule = nil
	col.UpdateRule = nil
	col.DeleteRule = nil
	col.AddIndex("idx_user_smiles_owner_code", true, "owner, code", "")
	col.AddIndex("idx_user_smiles_owner_group", false, "owner, group_name", "")
	if err := app.Save(col); err != nil {
		return fmt.Errorf("create user_smiles: %w", err)
	}
	return nil
}

func SeedLegacySmiles(app core.App, groupsCol, itemsCol *core.Collection) error {
	now := time.Now()
	for groupOrder, pack := range legacySmilePacks {
		groupRec, err := app.FindFirstRecordByData(smileGroupsCollectionName, "slug", pack.Slug)
		if err != nil || groupRec == nil {
			groupRec = core.NewRecord(groupsCol)
			groupRec.Set("name", pack.Name)
			groupRec.Set("slug", pack.Slug)
			groupRec.Set("sort_order", groupOrder)
			groupRec.Set("enabled", true)
			groupRec.Set("created_at", now)
			groupRec.Set("updated_at", now)
			if err := app.Save(groupRec); err != nil {
				return fmt.Errorf("seed smile group %s: %w", pack.Slug, err)
			}
		}

		for itemOrder, item := range pack.Items {
			existing, err := app.FindFirstRecordByData(smileItemsCollectionName, "code", item.Code)
			if err == nil && existing != nil {
				continue
			}
			itemRec := core.NewRecord(itemsCol)
			itemRec.Set("group", groupRec.Id)
			itemRec.Set("code", item.Code)
			itemRec.Set("image_url", item.URL)
			itemRec.Set("sort_order", itemOrder)
			itemRec.Set("enabled", true)
			itemRec.Set("created_at", now)
			itemRec.Set("updated_at", now)
			if err := app.Save(itemRec); err != nil {
				return fmt.Errorf("seed smile item %s: %w", item.Code, err)
			}
		}
	}
	return nil
}

func revertSmilesCustomization(app core.App) error {
	for _, name := range []string{userSmilesCollectionName, smileItemsCollectionName, smileGroupsCollectionName} {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil || col == nil {
			continue
		}
		if err := app.Delete(col); err != nil {
			return err
		}
	}
	return nil
}

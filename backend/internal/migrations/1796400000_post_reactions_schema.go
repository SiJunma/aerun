// 1796400000_post_reactions_schema.go creates the collections for Discord-style
// post reactions (`reaction_groups`, `reaction_items`, `post_reactions`,
// `post_reaction_notifications`), seeds the default reaction groups and
// standard Unicode emojis, extends the `roles.permissions` SelectField
// vocabulary with `use_reactions` and `manage_reactions`, and reconciles
// system role rows (`root`, `admin`, `moderator`, `player`, `spectator`).
//
// All four collections are server-only (nil browser rules): all reads and
// mutations go through the /api/aerun/* command layer.
package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyPostReactionsSchema, revertPostReactionsSchema)
}

const (
	reactionGroupsCollectionName            = "reaction_groups"
	reactionItemsCollectionName             = "reaction_items"
	postReactionsCollectionName             = "post_reactions"
	postReactionNotificationsCollectionName = "post_reaction_notifications"
	reactionItemFileMaxSize                 = int64(5 << 20)
)

var reactionItemMimeTypes = []string{
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
}

type seedReactionGroup struct {
	Slug      string
	Name      map[string]string
	Icon      string
	SortOrder int
}

type seedReactionItem struct {
	GroupSlug string
	Key       string
	Emoji     string
	Label     map[string]string
	Keywords  string
	SortOrder int
}

var defaultReactionGroups = []seedReactionGroup{
	{
		Slug:      "custom",
		Name:      map[string]string{"en": "Custom", "ru": "Кастомные"},
		Icon:      "✨",
		SortOrder: 0,
	},
	{
		Slug:      "emotions",
		Name:      map[string]string{"en": "Emotions", "ru": "Эмоции"},
		Icon:      "😄",
		SortOrder: 1,
	},
	{
		Slug:      "gestures",
		Name:      map[string]string{"en": "Gestures & People", "ru": "Жесты и люди"},
		Icon:      "👍",
		SortOrder: 2,
	},
	{
		Slug:      "symbols",
		Name:      map[string]string{"en": "Hearts & Symbols", "ru": "Символы и сердца"},
		Icon:      "❤️",
		SortOrder: 3,
	},
	{
		Slug:      "objects",
		Name:      map[string]string{"en": "Fire, Food & Objects", "ru": "Огонь, еда и объекты"},
		Icon:      "🔥",
		SortOrder: 4,
	},
}

var defaultUnicodeReactions = []seedReactionItem{
	// Emotions
	{GroupSlug: "emotions", Key: "u_1f602", Emoji: "😂", Label: map[string]string{"en": "Joy", "ru": "Смех до слёз"}, Keywords: "joy laugh lol haha смех хаха ржу", SortOrder: 0},
	{GroupSlug: "emotions", Key: "u_1f62d", Emoji: "😭", Label: map[string]string{"en": "Sob", "ru": "Рыдаю"}, Keywords: "cry sob sad tears плач слезы грусть", SortOrder: 1},
	{GroupSlug: "emotions", Key: "u_1f60d", Emoji: "😍", Label: map[string]string{"en": "Heart Eyes", "ru": "Влюблён"}, Keywords: "love heart eyes adore восторг любовь", SortOrder: 2},
	{GroupSlug: "emotions", Key: "u_1f92f", Emoji: "🤯", Label: map[string]string{"en": "Mind Blown", "ru": "Взрыв мозга"}, Keywords: "mind blown shocked wow шок взрыв мозга", SortOrder: 3},
	{GroupSlug: "emotions", Key: "u_1f914", Emoji: "🤔", Label: map[string]string{"en": "Thinking", "ru": "Задумался"}, Keywords: "think hmm wonder думаю хмм вопрос", SortOrder: 4},
	{GroupSlug: "emotions", Key: "u_1f60e", Emoji: "😎", Label: map[string]string{"en": "Cool", "ru": "Круто"}, Keywords: "cool sunglasses круто очки стильно", SortOrder: 5},
	{GroupSlug: "emotions", Key: "u_1f97a", Emoji: "🥺", Label: map[string]string{"en": "Pleading", "ru": "Умоляю"}, Keywords: "pleading puppy eyes мило прошу умиление", SortOrder: 6},
	{GroupSlug: "emotions", Key: "u_1f631", Emoji: "😱", Label: map[string]string{"en": "Scream", "ru": "Ужас"}, Keywords: "scream shock fear ужас страх крик", SortOrder: 7},
	{GroupSlug: "emotions", Key: "u_1f608", Emoji: "😈", Label: map[string]string{"en": "Smiling Imp", "ru": "Чёртик"}, Keywords: "devil imp evil mischief дьявол коварство", SortOrder: 8},
	{GroupSlug: "emotions", Key: "u_1f440", Emoji: "👀", Label: map[string]string{"en": "Eyes", "ru": "Глаза"}, Keywords: "eyes look watch смотрю глаза внимание", SortOrder: 9},

	// Gestures & People
	{GroupSlug: "gestures", Key: "u_1f44d", Emoji: "👍", Label: map[string]string{"en": "Thumbs Up", "ru": "Класс"}, Keywords: "thumbs up like yes ok лайк да хорошо", SortOrder: 0},
	{GroupSlug: "gestures", Key: "u_1f44e", Emoji: "👎", Label: map[string]string{"en": "Thumbs Down", "ru": "Дизлайк"}, Keywords: "thumbs down dislike no дизлайк нет плохо", SortOrder: 1},
	{GroupSlug: "gestures", Key: "u_1f64f", Emoji: "🙏", Label: map[string]string{"en": "Pray", "ru": "Спасибо / Прошу"}, Keywords: "pray please thanks спасибо прошу молю", SortOrder: 2},
	{GroupSlug: "gestures", Key: "u_1f44f", Emoji: "👏", Label: map[string]string{"en": "Clap", "ru": "Аплодисменты"}, Keywords: "clap bravo applause браво хлопаю", SortOrder: 3},
	{GroupSlug: "gestures", Key: "u_1f44c", Emoji: "👌", Label: map[string]string{"en": "OK Hand", "ru": "Окей"}, Keywords: "ok nice perfect окей отлично супер", SortOrder: 4},
	{GroupSlug: "gestures", Key: "u_1f91d", Emoji: "🤝", Label: map[string]string{"en": "Handshake", "ru": "Рукопожатие"}, Keywords: "handshake deal agree договорились согласие", SortOrder: 5},

	// Hearts & Symbols
	{GroupSlug: "symbols", Key: "u_2764", Emoji: "❤️", Label: map[string]string{"en": "Red Heart", "ru": "Сердце"}, Keywords: "heart love red сердце любовь", SortOrder: 0},
	{GroupSlug: "symbols", Key: "u_1f499", Emoji: "💙", Label: map[string]string{"en": "Blue Heart", "ru": "Синее сердце"}, Keywords: "blue heart love синее сердце", SortOrder: 1},
	{GroupSlug: "symbols", Key: "u_1f4af", Emoji: "💯", Label: map[string]string{"en": "100", "ru": "Сотка"}, Keywords: "100 hundred perfect сотка идеально", SortOrder: 2},
	{GroupSlug: "symbols", Key: "u_2728", Emoji: "✨", Label: map[string]string{"en": "Sparkles", "ru": "Искры"}, Keywords: "sparkles magic shine магия блеск искры", SortOrder: 3},
	{GroupSlug: "symbols", Key: "u_2b50", Emoji: "⭐", Label: map[string]string{"en": "Star", "ru": "Звезда"}, Keywords: "star favorite звезда топ", SortOrder: 4},
	{GroupSlug: "symbols", Key: "u_1f480", Emoji: "💀", Label: map[string]string{"en": "Skull", "ru": "Череп"}, Keywords: "skull dead rip череп смерть", SortOrder: 5},

	// Fire, Food & Objects
	{GroupSlug: "objects", Key: "u_1f525", Emoji: "🔥", Label: map[string]string{"en": "Fire", "ru": "Огонь"}, Keywords: "fire lit hot flame огонь жара топ", SortOrder: 0},
	{GroupSlug: "objects", Key: "u_1f389", Emoji: "🎉", Label: map[string]string{"en": "Party Popper", "ru": "Праздник"}, Keywords: "party tada celebrate ура праздник поздравляю", SortOrder: 1},
	{GroupSlug: "objects", Key: "u_2694", Emoji: "⚔️", Label: map[string]string{"en": "Crossed Swords", "ru": "Мечи"}, Keywords: "swords fight battle rpg бой мечи битва", SortOrder: 2},
	{GroupSlug: "objects", Key: "u_1f3b2", Emoji: "🎲", Label: map[string]string{"en": "Game Die", "ru": "Кубик"}, Keywords: "dice roll d20 rpg кубик бросок", SortOrder: 3},
	{GroupSlug: "objects", Key: "u_1f451", Emoji: "👑", Label: map[string]string{"en": "Crown", "ru": "Корона"}, Keywords: "crown king queen корона король", SortOrder: 4},
	{GroupSlug: "objects", Key: "u_2615", Emoji: "☕", Label: map[string]string{"en": "Coffee", "ru": "Кофе"}, Keywords: "coffee tea drink кофе чай", SortOrder: 5},
}

func applyPostReactionsSchema(app core.App) error {
	groupsCol, err := ensureReactionGroupsCollection(app)
	if err != nil {
		return err
	}
	itemsCol, err := ensureReactionItemsCollection(app, groupsCol.Id)
	if err != nil {
		return err
	}
	if err := ensurePostReactionsCollection(app); err != nil {
		return err
	}
	if err := ensurePostReactionNotificationsCollection(app); err != nil {
		return err
	}

	if err := repairRolePermissionDictionary(app); err != nil {
		return fmt.Errorf("roles permissions dictionary: %w", err)
	}
	if err := reconcileSystemRolePermissions(app); err != nil {
		return fmt.Errorf("roles permissions reconcile: %w", err)
	}

	if err := seedDefaultReactions(app, groupsCol, itemsCol); err != nil {
		return err
	}
	return nil
}

func ensureReactionGroupsCollection(app core.App) (*core.Collection, error) {
	col, err := app.FindCollectionByNameOrId(reactionGroupsCollectionName)
	if err == nil && col != nil {
		return col, nil
	}
	col = core.NewBaseCollection(reactionGroupsCollectionName)
	col.Fields.Add(
		&core.TextField{Name: "slug", Required: true, Max: 64},
		&core.JSONField{Name: "name", Required: true, MaxSize: 8192},
		&core.TextField{Name: "icon", Max: 64},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
		&core.BoolField{Name: "enabled"},
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
	)
	col.ListRule = nil
	col.ViewRule = nil
	col.CreateRule = nil
	col.UpdateRule = nil
	col.DeleteRule = nil
	col.AddIndex("idx_reaction_groups_slug", true, "slug", "")
	col.AddIndex("idx_reaction_groups_sort", false, "sort_order", "")
	if err := app.Save(col); err != nil {
		return nil, fmt.Errorf("create reaction_groups: %w", err)
	}
	return col, nil
}

func ensureReactionItemsCollection(app core.App, groupsColID string) (*core.Collection, error) {
	col, err := app.FindCollectionByNameOrId(reactionItemsCollectionName)
	if err == nil && col != nil {
		return col, nil
	}
	col = core.NewBaseCollection(reactionItemsCollectionName)
	col.Fields.Add(
		&core.RelationField{
			Name:          "group_id",
			CollectionId:  groupsColID,
			MaxSelect:     1,
			Required:      true,
			CascadeDelete: true,
		},
		&core.TextField{Name: "key", Required: true, Max: 64},
		&core.TextField{Name: "kind", Required: true, Max: 16},
		&core.TextField{Name: "emoji", Max: 32},
		&core.FileField{
			Name:      "image",
			MaxSelect: 1,
			MaxSize:   reactionItemFileMaxSize,
			MimeTypes: reactionItemMimeTypes,
		},
		&core.TextField{Name: "image_url", Max: 512},
		&core.TextField{Name: "smile_item_id", Max: 64},
		&core.JSONField{Name: "label", MaxSize: 8192},
		&core.TextField{Name: "keywords", Max: 512},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
		&core.BoolField{Name: "enabled"},
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
	)
	col.ListRule = nil
	col.ViewRule = nil
	col.CreateRule = nil
	col.UpdateRule = nil
	col.DeleteRule = nil
	col.AddIndex("idx_reaction_items_key", true, "key", "")
	col.AddIndex("idx_reaction_items_group", false, "group_id", "")
	col.AddIndex("idx_reaction_items_sort", false, "sort_order", "")
	if err := app.Save(col); err != nil {
		return nil, fmt.Errorf("create reaction_items: %w", err)
	}
	return col, nil
}

func ensurePostReactionsCollection(app core.App) error {
	if col, err := app.FindCollectionByNameOrId(postReactionsCollectionName); err == nil && col != nil {
		return nil
	}
	col := core.NewBaseCollection(postReactionsCollectionName)
	col.Fields.Add(
		&core.TextField{Name: "post_id", Required: true, Max: 64},
		&core.TextField{Name: "topic_id", Required: true, Max: 64},
		&core.TextField{Name: "user_id", Required: true, Max: 64},
		&core.TextField{Name: "reaction_key", Required: true, Max: 64},
		&core.AutodateField{Name: "created", OnCreate: true},
	)
	col.ListRule = nil
	col.ViewRule = nil
	col.CreateRule = nil
	col.UpdateRule = nil
	col.DeleteRule = nil
	col.AddIndex("idx_post_reactions_unique", true, "post_id, user_id, reaction_key", "")
	col.AddIndex("idx_post_reactions_post_key", false, "post_id, reaction_key, created", "")
	col.AddIndex("idx_post_reactions_user_recent", false, "user_id, created", "")
	col.AddIndex("idx_post_reactions_topic", false, "topic_id", "")
	if err := app.Save(col); err != nil {
		return fmt.Errorf("create post_reactions: %w", err)
	}
	return nil
}

func ensurePostReactionNotificationsCollection(app core.App) error {
	if col, err := app.FindCollectionByNameOrId(postReactionNotificationsCollectionName); err == nil && col != nil {
		return nil
	}
	col := core.NewBaseCollection(postReactionNotificationsCollectionName)
	col.Fields.Add(
		&core.TextField{Name: "post_id", Required: true, Max: 64},
		&core.TextField{Name: "topic_id", Required: true, Max: 64},
		&core.TextField{Name: "actor_id", Required: true, Max: 64},
		&core.TextField{Name: "reaction_key", Required: true, Max: 64},
		&core.AutodateField{Name: "created", OnCreate: true},
	)
	col.ListRule = nil
	col.ViewRule = nil
	col.CreateRule = nil
	col.UpdateRule = nil
	col.DeleteRule = nil
	col.AddIndex("idx_post_reaction_notifs_unique", true, "post_id, actor_id, reaction_key", "")
	col.AddIndex("idx_post_reaction_notifs_post", false, "post_id", "")
	col.AddIndex("idx_post_reaction_notifs_topic", false, "topic_id", "")
	if err := app.Save(col); err != nil {
		return fmt.Errorf("create post_reaction_notifications: %w", err)
	}
	return nil
}

func seedDefaultReactions(app core.App, groupsCol, itemsCol *core.Collection) error {
	groupIDs := make(map[string]string, len(defaultReactionGroups))
	for _, g := range defaultReactionGroups {
		existing, err := app.FindFirstRecordByData(reactionGroupsCollectionName, "slug", g.Slug)
		if err == nil && existing != nil {
			groupIDs[g.Slug] = existing.Id
			continue
		}
		rec := core.NewRecord(groupsCol)
		rec.Set("slug", g.Slug)
		rec.Set("name", g.Name)
		rec.Set("icon", g.Icon)
		rec.Set("sort_order", g.SortOrder)
		rec.Set("enabled", true)
		if err := app.Save(rec); err != nil {
			return fmt.Errorf("seed reaction group %s: %w", g.Slug, err)
		}
		groupIDs[g.Slug] = rec.Id
	}

	for _, item := range defaultUnicodeReactions {
		existing, err := app.FindFirstRecordByData(reactionItemsCollectionName, "key", item.Key)
		if err == nil && existing != nil {
			continue
		}
		gid, ok := groupIDs[item.GroupSlug]
		if !ok || gid == "" {
			continue
		}
		rec := core.NewRecord(itemsCol)
		rec.Set("group_id", gid)
		rec.Set("key", item.Key)
		rec.Set("kind", "unicode")
		rec.Set("emoji", item.Emoji)
		rec.Set("label", item.Label)
		rec.Set("keywords", item.Keywords)
		rec.Set("sort_order", item.SortOrder)
		rec.Set("enabled", true)
		if err := app.Save(rec); err != nil {
			return fmt.Errorf("seed reaction item %s: %w", item.Key, err)
		}
	}
	return nil
}

func revertPostReactionsSchema(app core.App) error {
	for _, name := range []string{
		postReactionNotificationsCollectionName,
		postReactionsCollectionName,
		reactionItemsCollectionName,
		reactionGroupsCollectionName,
	} {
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

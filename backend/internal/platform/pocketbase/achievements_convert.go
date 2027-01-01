package pocketbase

// Conversion between an award and an achievement (owner,
// 2026-12-31). The motivating case: an event award («2027») handed
// out manually to everyone who registered or visited inside a date
// window, which should become automatic. A clone would leave
// holders with two identical badges, so conversion MOVES the badge:
// the new definition copies the shared look, holders transfer as
// unlocks/grants with source "converted" (no notification, no
// payload — they already have the badge), and the old definition is
// deleted with its rows. From then on the achievement evaluates
// automatically; transferred unlock rows block any duplicate.
//
// Conversion needs BOTH gamification keys: it configures a
// definition (manage) and writes holder rows (grant).

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

func requireBothGamificationKeys(e *core.RequestEvent) error {
	acc := AccessFrom(e)
	if !auth.Has(acc.Permissions, auth.PermManageEconomy) ||
		!auth.Has(acc.Permissions, auth.PermEconomyGrant) {
		return forbiddenError("conversion requires both manage_economy and economy_grant")
	}
	return nil
}

type convertAwardForm struct {
	AwardDefID      string `json:"award_def_id"`
	ConditionType   string `json:"condition_type"`
	ConditionTarget string `json:"condition_target"`
	ConditionFrom   string `json:"condition_from"`
	ConditionTo     string `json:"condition_to"`
	Threshold       int    `json:"threshold"`
	// Thresholds for a leveled award, one per achievement level:
	// index 0 is the award root (achievement level 1), then each
	// award rung in order. The admin supplies them — conversion
	// never invents thresholds.
	Thresholds []int `json:"thresholds"`
}

// convertAwardToAchievementHandler serves
// POST /api/aerun/admin/achievements/convert-from-award.
func convertAwardToAchievementHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
		return err
	}
	if err := requireBothGamificationKeys(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var f convertAwardForm
	if json.Unmarshal(raw, &f) != nil || strings.TrimSpace(f.AwardDefID) == "" {
		return validationError("award_def_id is required")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		award, err := txApp.FindRecordById(economyAwardDefsCollection, strings.TrimSpace(f.AwardDefID))
		if err != nil || award == nil {
			return 0, nil, notFoundError("award definition not found")
		}
		leveled := award.GetBool("leveled")
		rungs := decodeAwardLevels(award.Get("levels"))

		defForm := achievementDefForm{
			Title:       bilingualAny(award.Get("title")),
			Description: bilingualAny(award.Get("description")),
			ShortText:   bilingualAny(award.Get("short_text")),
			Icon:        award.GetString("icon"),
			ImageURL:    award.GetString("image_url"),
			Secret:      award.GetBool("secret"),
			// Created disabled like a new definition: the admin
			// checks the condition in the achievements section and
			// toggles it live, so a conversion never auto-unlocks
			// on a half-chosen condition.
			Enabled:         false,
			SortOrder:       award.GetInt("sort_order"),
			ConditionType:   f.ConditionType,
			ConditionTarget: f.ConditionTarget,
			ConditionFrom:   f.ConditionFrom,
			ConditionTo:     f.ConditionTo,
		}
		if leveled {
			defForm.Mode = achievementModeLevels
			if len(f.Thresholds) != len(rungs)+1 {
				return 0, nil, validationError("thresholds must carry one value per level (root plus each rung)")
			}
			defForm.Levels = append(defForm.Levels, achievementLevelForm{
				Level: 1, Threshold: f.Thresholds[0],
			})
			for i, rung := range rungs {
				defForm.Levels = append(defForm.Levels, achievementLevelForm{
					Level:       rung.Level,
					Threshold:   f.Thresholds[i+1],
					Title:       stringsAny(rung.Title),
					Description: stringsAny(rung.Description),
					ShortText:   stringsAny(rung.ShortText),
					Icon:        rung.Icon,
					ImageURL:    rung.ImageURL,
				})
			}
		} else {
			defForm.Mode = achievementModeSingle
			defForm.Threshold = f.Threshold
		}
		if err := validateAchievementDefForm(txApp, &defForm); err != nil {
			return 0, nil, err
		}
		col, err := txApp.FindCollectionByNameOrId(achievementDefsCollection)
		if err != nil {
			return 0, nil, internalError("achievement defs collection unavailable", err)
		}
		def := core.NewRecord(col)
		applyAchievementDefForm(def, &defForm)
		if err := txApp.Save(def); err != nil {
			return 0, nil, internalError("failed to create achievement definition", err)
		}

		// Holders: distinct members at their highest granted level.
		// A repeatable count collapses to the single badge; grant
		// reasons and post sources have no unlock field and are lost
		// (the admin confirm says so).
		var grants []*core.Record
		if err := txApp.RecordQuery(economyAwardsCollection).
			AndWhere(dbx.HashExp{"award_def_id": award.Id}).All(&grants); err != nil {
			return 0, nil, internalError("failed to list award grants", err)
		}
		highest := map[string]int{}
		for _, grant := range grants {
			if grant.GetBool("revoked") {
				continue
			}
			userID := grant.GetString("user_id")
			level := 0
			if leveled {
				level = grant.GetInt("level")
				if level < 1 {
					level = 1
				}
			}
			if current, ok := highest[userID]; !ok || level > current {
				highest[userID] = level
			}
		}
		unlocksCol, err := txApp.FindCollectionByNameOrId(achievementUnlocksCollection)
		if err != nil {
			return 0, nil, internalError("achievement unlocks collection unavailable", err)
		}
		for userID, level := range highest {
			// Levels mode: every rung up to the held level is an
			// unlock row, like a claim that crossed several at once.
			levels := []int{level}
			if leveled {
				levels = levels[:0]
				for rung := 1; rung <= level; rung++ {
					levels = append(levels, rung)
				}
			}
			for _, rung := range levels {
				row := core.NewRecord(unlocksCol)
				row.Set("user_id", userID)
				row.Set("def_id", def.Id)
				row.Set("level", rung)
				row.Set("source", achievementSourceConverted)
				row.Set("skipped_legs", "[]")
				if err := txApp.Save(row); err != nil {
					return 0, nil, internalError("failed to transfer award holder", err)
				}
			}
		}
		for _, grant := range grants {
			if err := txApp.Delete(grant); err != nil {
				return 0, nil, internalError("failed to delete award grant", err)
			}
		}
		if err := txApp.Delete(award); err != nil {
			return 0, nil, internalError("failed to delete award definition", err)
		}
		_ = recordAuditLog(txApp, "achievement_converted_from_award", e.Auth.Id, map[string]any{
			"award_def_id": award.Id, "def_id": def.Id, "holders_moved": len(highest),
		})
		return http.StatusCreated, map[string]any{
			"def": achievementDefPayload(def), "holders_moved": len(highest),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// convertAchievementToAwardHandler serves
// POST /api/aerun/admin/achievements/convert-to-award. The condition
// and payload legs are dropped; holders become award grants.
func convertAchievementToAwardHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
		return err
	}
	if err := requireBothGamificationKeys(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var f struct {
		DefID string `json:"def_id"`
	}
	if json.Unmarshal(raw, &f) != nil || strings.TrimSpace(f.DefID) == "" {
		return validationError("def_id is required")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		def, err := txApp.FindRecordById(achievementDefsCollection, strings.TrimSpace(f.DefID))
		if err != nil || def == nil {
			return 0, nil, notFoundError("achievement definition not found")
		}
		leveled := def.GetString("mode") == achievementModeLevels
		rungs := decodeAchievementLevels(def.Get("levels"))

		// Level 1 of the achievement becomes the award root: its own
		// look overrides merge into the root fields.
		title := bilingualPayload(def.Get("title"))
		description := bilingualPayload(def.Get("description"))
		shortText := bilingualPayload(def.Get("short_text"))
		icon := def.GetString("icon")
		imageURL := def.GetString("image_url")
		awardLevels := []awardLevel{}
		if leveled {
			for _, rung := range rungs {
				if rung.Level == 1 {
					if len(rung.Title) > 0 {
						title = rung.Title
					}
					if len(rung.Description) > 0 {
						description = rung.Description
					}
					if len(rung.ShortText) > 0 {
						shortText = rung.ShortText
					}
					if rung.Icon != "" {
						icon = rung.Icon
					}
					if rung.ImageURL != "" {
						imageURL = rung.ImageURL
					}
					continue
				}
				awardLevels = append(awardLevels, awardLevel{
					Level:       rung.Level,
					Title:       rung.Title,
					Description: rung.Description,
					ShortText:   rung.ShortText,
					Icon:        rung.Icon,
					ImageURL:    rung.ImageURL,
				})
			}
		}
		col, err := txApp.FindCollectionByNameOrId(economyAwardDefsCollection)
		if err != nil {
			return 0, nil, internalError("award defs collection unavailable", err)
		}
		award := core.NewRecord(col)
		award.Set("title", title)
		award.Set("description", description)
		award.Set("short_text", shortText)
		award.Set("icon", icon)
		award.Set("image_url", imageURL)
		award.Set("secret", def.GetBool("secret"))
		award.Set("enabled", def.GetBool("enabled"))
		award.Set("sort_order", def.GetInt("sort_order"))
		award.Set("leveled", leveled)
		award.Set("repeatable", false)
		award.Set("levels", awardLevels)
		if err := txApp.Save(award); err != nil {
			return 0, nil, internalError("failed to create award definition", err)
		}

		var unlocks []*core.Record
		if err := txApp.RecordQuery(achievementUnlocksCollection).
			AndWhere(dbx.HashExp{"def_id": def.Id}).All(&unlocks); err != nil {
			return 0, nil, internalError("failed to list achievement unlocks", err)
		}
		highest := map[string]int{}
		for _, unlock := range unlocks {
			userID := unlock.GetString("user_id")
			level := 1
			if leveled && unlock.GetInt("level") > 1 {
				level = unlock.GetInt("level")
			}
			if current, ok := highest[userID]; !ok || level > current {
				highest[userID] = level
			}
		}
		grantsCol, err := txApp.FindCollectionByNameOrId(economyAwardsCollection)
		if err != nil {
			return 0, nil, internalError("awards collection unavailable", err)
		}
		for userID, level := range highest {
			row := core.NewRecord(grantsCol)
			row.Set("user_id", userID)
			row.Set("award_def_id", award.Id)
			row.Set("level", level)
			row.Set("source", achievementSourceConverted)
			row.Set("revoked", false)
			if err := txApp.Save(row); err != nil {
				return 0, nil, internalError("failed to transfer achievement holder", err)
			}
		}
		for _, unlock := range unlocks {
			if err := txApp.Delete(unlock); err != nil {
				return 0, nil, internalError("failed to delete achievement unlock", err)
			}
		}
		if err := txApp.Delete(def); err != nil {
			return 0, nil, internalError("failed to delete achievement definition", err)
		}
		_ = recordAuditLog(txApp, "achievement_converted_to_award", e.Auth.Id, map[string]any{
			"def_id": def.Id, "award_def_id": award.Id, "holders_moved": len(highest),
		})
		return http.StatusCreated, map[string]any{
			"def": awardDefPayload(award), "holders_moved": len(highest),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// bilingualAny renders a stored {ru,en} leaf as a form map.
func bilingualAny(raw any) map[string]any {
	decoded := bilingualPayload(raw)
	return map[string]any{"ru": decoded["ru"], "en": decoded["en"]}
}

func stringsAny(in map[string]string) map[string]any {
	if len(in) == 0 {
		return nil
	}
	out := make(map[string]any, len(in))
	for key, value := range in {
		out[key] = value
	}
	return out
}

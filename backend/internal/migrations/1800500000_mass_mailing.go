package migrations

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"slices"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// 1800500000_mass_mailing.go is phase 1 of CONCEPT_MASS_MAILING.md
// (route A: campaigns ride the existing outbox).
//
//   - `mail_campaigns` — one row per campaign: subject, BBCode body,
//     the audience filter as sent by the admin UI, lifecycle status,
//     and the recipient snapshot fixed at launch. Progress counters
//     are NOT stored here; they are computed from outbox_events at
//     read time so the numbers can never drift from the queue.
//   - `outbox_events.campaign_id` — indexed link from a queued letter
//     back to its campaign (empty for every other event type).
//   - `users.email_undeliverable` — hard-bounce marker. Phase 1 only
//     reads it as a hard audience exclusion; phase 2 (provider
//     webhooks) is what sets it automatically.
//   - forum_settings mailing columns: hourly/daily campaign caps, an
//     optional separate From / Reply-To for campaigns, and the
//     server-only unsubscribe HMAC secret (minted here, never served
//     to the client — the generic settings write has no allowlist
//     entry for it).
//   - `manage_mass_mailing` enters the roles.permissions dictionary
//     and the admin/root rows. It is ceiling-bound to administrator
//     rank and above: any lower-ranked row carrying it loses it here,
//     and role writes refuse to recreate that state.
func init() {
	m.Register(applyMassMailing, revertMassMailing)
}

const mailCampaignsCollectionTable = "mail_campaigns"

func applyMassMailing(app core.App) error {
	if err := createMailCampaigns(app); err != nil {
		return fmt.Errorf("mail_campaigns: %w", err)
	}
	if err := addOutboxCampaignID(app); err != nil {
		return fmt.Errorf("outbox_events campaign_id: %w", err)
	}
	if err := addUserUndeliverableFlag(app); err != nil {
		return fmt.Errorf("users email_undeliverable: %w", err)
	}
	if err := addMailingSettings(app); err != nil {
		return fmt.Errorf("forum_settings mailing columns: %w", err)
	}
	if err := repairRolePermissionDictionary(app); err != nil {
		return fmt.Errorf("roles permissions dictionary: %w", err)
	}
	if err := grantMassMailingPermission(app); err != nil {
		return fmt.Errorf("roles manage_mass_mailing: %w", err)
	}
	return nil
}

func createMailCampaigns(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(mailCampaignsCollectionTable); err == nil && existing != nil {
		return nil
	}
	col := core.NewBaseCollection(mailCampaignsCollectionTable)
	col.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "subject", Max: 256},
		// BBCode source, exactly as authored; HTML and plain text are
		// rendered from it per recipient at launch.
		&core.TextField{Name: "body", Max: 65536},
		// The audience filter JSON the admin built (base choice, rules,
		// manual include/exclude). Kept for history and re-resolution.
		&core.JSONField{Name: "audience", MaxSize: 262144},
		// draft / queued / sending / paused / done / cancelled.
		&core.TextField{Name: "status", Max: 16},
		&core.TextField{Name: "created_by", Max: 15},
		&core.TextField{Name: "started_at", Max: 64},
		&core.TextField{Name: "finished_at", Max: 64},
		// The launch snapshot: recipient user ids, fixed when the
		// campaign leaves draft. Opt-out and bans are still re-checked
		// per letter at send time; the snapshot only fixes WHO was
		// addressed, never that a letter must go out.
		&core.JSONField{Name: "recipient_ids", MaxSize: 1048576},
	)
	lockBrowserRules(col)
	col.AddIndex("idx_mail_campaigns_status", false, "status, created", "")
	return app.Save(col)
}

func addOutboxCampaignID(app core.App) error {
	col, err := app.FindCollectionByNameOrId("outbox_events")
	if err != nil {
		return err
	}
	if col.Fields.GetByName("campaign_id") != nil {
		return nil
	}
	ensureField(col, &core.TextField{Name: "campaign_id", Max: 15})
	col.AddIndex("idx_outbox_campaign", false, "campaign_id, status", "")
	return app.Save(col)
}

func addUserUndeliverableFlag(app core.App) error {
	col, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}
	if col.Fields.GetByName("email_undeliverable") != nil {
		return nil
	}
	ensureField(col, &core.BoolField{Name: "email_undeliverable"})
	return app.Save(col)
}

func addMailingSettings(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return err
	}
	changed := false
	for _, field := range []core.Field{
		&core.NumberField{Name: "mailing_hourly_cap", OnlyInt: true},
		&core.NumberField{Name: "mailing_daily_cap", OnlyInt: true},
		&core.TextField{Name: "mailing_from_address", Max: 256},
		&core.TextField{Name: "mailing_reply_to", Max: 256},
		&core.TextField{Name: "mailing_unsubscribe_secret", Max: 128},
	} {
		if col.Fields.GetByName(field.GetName()) == nil {
			ensureField(col, field)
			changed = true
		}
	}
	if changed {
		if err := app.Save(col); err != nil {
			return err
		}
	}

	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		// No singleton yet (fresh install order): the runtime loader
		// defaults the caps and mints the secret on first use.
		return nil
	}
	seeded := false
	if record.GetInt("mailing_hourly_cap") <= 0 {
		record.Set("mailing_hourly_cap", 200)
		seeded = true
	}
	if record.GetInt("mailing_daily_cap") <= 0 {
		// 200 of the provider's 300/day free ceiling: the whole current
		// audience in one go, with a third of the day left for
		// transactional mail (CONCEPT_MASS_MAILING.md §3, §7).
		record.Set("mailing_daily_cap", 200)
		seeded = true
	}
	if record.GetString("mailing_unsubscribe_secret") == "" {
		record.Set("mailing_unsubscribe_secret", newMailingSecret())
		seeded = true
	}
	if seeded {
		return app.Save(record)
	}
	return nil
}

// newMailingSecret mints the unsubscribe HMAC secret: 32 random bytes,
// hex. It signs per-user unsubscribe tokens and never leaves the
// server; rotating it invalidates every outstanding unsubscribe link,
// which is why it is minted once and stored, not derived per boot.
func newMailingSecret() string {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		// Broken entropy source: leave the secret empty rather than
		// mint a predictable one. The runtime mints and stores a real
		// secret on first use (mailingUnsubscribeSecret).
		return ""
	}
	return hex.EncodeToString(b[:])
}

// grantMassMailingPermission adds the key to the admin and root rows
// and strips it from every lower-ranked row (the ceiling).
func grantMassMailingPermission(app core.App) error {
	roles, err := app.FindAllRecords("roles")
	if err != nil {
		return err
	}
	key := string(auth.PermManageMassMailing)
	for _, role := range roles {
		rank := role.GetInt("rank")
		if spec, ok := auth.SpecFor(auth.Role(role.GetString("role_id"))); ok {
			rank = spec.Rank
		}
		current := role.GetStringSlice("permissions")
		has := slices.Contains(current, key)
		switch {
		case rank >= auth.AdminRank && !has:
			role.Set("permissions", append(slices.Clone(current), key))
		case rank < auth.AdminRank && has:
			kept := make([]string, 0, len(current)-1)
			for _, perm := range current {
				if perm != key {
					kept = append(kept, perm)
				}
			}
			role.Set("permissions", kept)
		default:
			continue
		}
		if err := app.Save(role); err != nil {
			return fmt.Errorf("role %s: %w", role.GetString("role_id"), err)
		}
	}
	return nil
}

func revertMassMailing(app core.App) error {
	if col, err := app.FindCollectionByNameOrId(mailCampaignsCollectionTable); err == nil && col != nil {
		if err := app.Delete(col); err != nil {
			return err
		}
	}
	// Columns on outbox_events / users / forum_settings and the
	// permission key stay: dropping them would destroy queued letters'
	// campaign links and the unsubscribe secret every sent letter
	// points at. A rollback keeps the data and loses only the feature.
	return nil
}

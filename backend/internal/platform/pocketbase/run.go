package pocketbase

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/config"
	"github.com/SiJunma/aerun/backend/internal/migrations"
)

const (
	startupTimeout      = 15 * time.Second
	healthCheckInterval = 200 * time.Millisecond
	healthPath          = "/api/aerun/health"
)

// Run starts the PocketBase host for cfg and blocks until the process ends.
// Domain packages stay PocketBase-free: only this adapter knows the framework.
func Run(cfg config.Config, logger *slog.Logger) error {
	// Defense in depth: fail fast on invalid/missing secrets before any server,
	// database or listener exists.
	if err := config.Validate(cfg, nil); err != nil {
		return err
	}

	pb := pocketbase.NewWithConfig(pocketbase.Config{
		DefaultDataDir: cfg.DataDir,
		// Settings are encrypted only while AERUN_ENCRYPTION_KEY is present
		// (required by config.Validate in production); with an empty key value
		// PocketBase stores settings as plaintext, so local runs stay keyless.
		// Verified against core/settings_model.go in PocketBase v0.40.4.
		DefaultEncryptionEnv: "AERUN_ENCRYPTION_KEY",
	})

	// SSE keepalive — bound on OnServe (AFTER apis.Serve has run
	// RunAllMigrations; OnBootstrap fires BEFORE migrations, and at that
	// point the realtime_signals collection does not exist yet, so
	// publishSignal fails silently and no keepalive bytes ever flow —
	// the stream idles out exactly as before). PocketBase v0.40.4 closes
	// a realtime connection after IdleTimeout (5m default) of SILENCE on
	// the client channel; Cloudflare's edge and the browser both idle-
	// close a stream that carries no bytes for ~100s. An idle forum emits
	// no signals, so every open page otherwise reconnects every few
	// minutes by design: that is the "one drop, then a storm" the client
	// sees. Raising the timeout alone postpones it; keeping the stream
	// warm is what stops it.
	pb.OnServe().BindFunc(func(se *core.ServeEvent) error {
		setGeoIPDataDir(se.App.DataDir())
		registerRealtimeKeepalive(se.App)
		logger.Info("realtime keepalive hook registered")
		se.Router.BindFunc(assignRequestID)
		// PocketBase starts its scheduler from an OnServe hook bound at
		// priority 999, so a job registered here is always in place before the
		// first tick (see registerGuestPresenceCron).
		if err := registerGuestPresenceCron(se.App); err != nil {
			return err
		}
		// TASK-4: the outbox worker existed but was never scheduled, so no
		// queued email could ever leave the queue. Registered here, at the same
		// point and for the same reason as the prune above: PocketBase starts
		// its scheduler at priority 999, after this hook.
		if err := registerOutboxWorkerCron(se.App); err != nil {
			return err
		}
		// The Min-Watermark collector for direct messages, for the same
		// reason: a user's own delete is a per-member projection, and the
		// physical removal is a separate job that runs after every participant
		// has released the messages.
		if err := registerDMCollectorCron(se.App); err != nil {
			return err
		}
		// SEC-09: prune idempotency keys older than 48 hours
		if err := registerIdempotencyPruneCron(se.App); err != nil {
			return err
		}
		// Economy widget expiry sweep (phase 2): pending offers/requests
		// past their deadline release their holds on this tick; the lazy
		// expiry on any widget touch covers the gap between ticks.
		if err := registerEconomyWidgetExpiryCron(se.App); err != nil {
			return err
		}
		// Economy automation outbox worker (phase 5): applies accrual
		// rules to source events asynchronously; failures stay on the
		// event row and never fail a post (§8).
		if err := registerEconomyAutomationCron(se.App); err != nil {
			return err
		}
		// Scheduled-posts publication worker (every minute; 15-minute grace
		// period, stale beyond it — see scheduled_posts.go).
		if err := registerScheduledPostsCron(se.App); err != nil {
			return err
		}
		// ECONOMY×PREMODERATION SEAM RETRY (new-features остаточный шов 1):
		// approved posts whose carried widget spec failed to activate at
		// approval time still hold the spec on the row — sweep them now so
		// the recovery converges even when nobody re-approves by hand.
		retryStrandedWidgetSpecs(se.App)
		// Visits and retention crons (§7.2 of PLAN_ADMIN_VISITS_AND_ACTIVITY_DASHBOARD.md)
		if err := registerVisitsDailyAggregationCron(se.App); err != nil {
			return err
		}
		if err := registerVisitsRetentionCron(se.App); err != nil {
			return err
		}
		// Auto-backup scheduler (PLAN_Admin_Backups.md phase 2): a
		// five-minute tick that starts a run when the configured
		// moment arrives. Lives in-process on purpose -- no service,
		// no backups.
		if err := registerAutoBackupCron(se.App); err != nil {
			return err
		}
		// Fail fast on a binary/data-directory mismatch. touchMemberLastSeen
		// cannot report this: it is best-effort by design, so a missing column
		// would degrade the members table to registration dates with a 200 on
		// every heartbeat and no other signal anywhere.
		if err := verifyPresenceSchema(se.App); err != nil {
			return err
		}
		// Ensure VAPID keys exist for Web Push (migration 1780100000).
		if err := ensureVAPIDKeys(se.App); err != nil {
			return err
		}
		if err := verifyDeletedUserSchema(se.App); err != nil {
			return err
		}
		// Guest authorship columns are mandatory: a missing column means Record.Set
		// silently drops the guest identity and the index renders "Deleted user".
		// Snapshot restores that predate migration 1770000000 are repaired by an
		// explicit operator migration with a report, never by silent runtime code.
		if err := verifyAuthorRefSchema(se.App); err != nil {
			return err
		}
		// Seed legacy smile packs into the new collections (idempotent: skipped
		// if groups/items already exist).
		if err := seedSmilesOnBootstrap(se.App); err != nil {
			return err
		}
		// Sprint 2 task 3: the Google login follows the environment on every
		// startup (same defense-in-depth idea as the SMTP reset in OnBootstrap
		// below). It runs here — after apis.Serve applied RunAllMigrations —
		// so credentials that arrive after a first credential-less boot still
		// enable the provider without a new migration.
		if err := configureOAuth2(se.App, cfg); err != nil {
			return err
		}
		// Same reasoning for mail: the relay is environment state, and this hook
		// runs after apis.Serve applied RunAllMigrations, so a relay supplied or
		// rotated after the first boot takes effect without a new migration. It
		// must also run before registerRoutes' traffic reaches the auth handlers
		// and before the outbox cron's first tick.
		if err := configureSMTP(se.App, cfg); err != nil {
			return err
		}
		// Same reasoning for the auth mail templates: they are deployment content
		// on the users collection, not schema, so they reconcile on every boot
		// rather than freezing at whatever a migration found.
		if err := configureAuthTemplates(se.App, cfg); err != nil {
			return err
		}
		registerAuthMailHooks(se.App)
		registerEmailChangeConfirmHook(se.App)
		registerRoutes(se, cfg)
		// Records every completed identity-provider sign-in, so the chief-admin
		// handover can accept "sign in with Google again" as proof of identity
		// for an account that has no usable password. See oauth_signin_recent.go.
		registerOAuthSignInHook(se.App)
		// Promotes a still-pending forum account to active on sign-in when the
		// "require approval" gate is off — the server-side half of that switch
		// that nothing used to honour. See account_activation.go.
		registerAccountActivationHook(se.App)
		// Splits sign-in failures into "no account with this email" vs
		// "wrong password" instead of PocketBase's generic answer, which
		// the frontend used to render as a password blame even when the
		// email itself was the problem. See login_errors.go.
		registerLoginErrorHook(se.App)
		// Rejects soft-deleted accounts in the OAuth2 flow so a
		// deleted user's Google sign-in becomes a brand-new
		// registration instead of resurrecting the deleted record
		// (bug O9: deleted account's email re-added, 403 after the
		// fact). See registerOAuth2RejectedDeletedHook.
		registerOAuth2RejectedDeletedHook(se.App)
		// Refuses an authenticated OAuth2 link whose verified identity
		// already belongs to another account, instead of letting
		// PocketBase silently sign the caller in as that account.
		// See oauth_link_guard.go.
		registerOAuthLinkGuardHook(se.App)
		registerIPBanAuthHook(se.App)
		return se.Next()
	})

	// Sprint 2 mail guardrail: intercept every outgoing email at the app
	// hook level before an SMTP connection or sendmail exec can happen.
	//
	// Bound ONLY in the disabled mode. It was unconditional until Sprint 8,
	// which is why a configured relay could never deliver anything: the guard
	// returned 503 for every message regardless of AERUN_MAIL_MODE, so
	// switching the mode changed nothing. In "smtp" and "dashboard" modes
	// there is nothing to guard against: smtp opted in explicitly (and
	// config.Validate refused to boot on an incomplete relay), dashboard
	// makes the PocketBase admin UI the operator's surface — a relay that is
	// not configured yet simply fails at the connection, which the senders
	// report, rather than being vetoed here.
	if cfg.MailMode == MailModeDisabled {
		pb.OnMailerSend().BindFunc(MailHardDisableGuard())
	}

	pb.OnBootstrap().BindFunc(func(e *core.BootstrapEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		// The mail settings themselves are owned by configureSMTP in OnServe, which
		// runs after migrations and therefore also fixes a relay that was rotated
		// or first supplied after the initial boot. This hook keeps only the
		// Meta defaults it always owned.
		//
		// It no longer forces SMTP.Enabled=false: with the mode in "smtp" that line
		// silently undid the relay configuration on every restart, which is the
		// second half of why email could never work. In "disabled" mode
		// configureSMTP clears the flag anyway, and this hook still resets it
		// before the first OnServe so nothing can send during startup.
		// In "disabled" mode configureSMTP clears the flag anyway, and this hook
		// still resets it before the first OnServe so nothing can send during
		// startup. In "dashboard" mode the flag BELONGS to the admin UI — the
		// whole point of the mode is that the operator turns email on there —
		// so it must not be forced off here either.
		settings := pb.Settings()
		settings.Meta.AppName = "Aerun"
		settings.Meta.AppURL = cfg.PublicURL
		if settings.Meta.SenderAddress == "" {
			settings.Meta.SenderAddress = "no-reply@aerun.invalid"
		}
		if settings.Meta.SenderName == "" {
			settings.Meta.SenderName = "Aerun"
		}
		if cfg.MailMode == MailModeDisabled {
			settings.SMTP.Enabled = false
		}
		// Trusted proxy headers: without them RealIP() falls back to the
		// direct TCP peer (Caddy on 127.0.0.1), so every visit recorded ip
		// 127.0.0.1 and GeoIP returned XX / Local Network for real visitors
		// on production. See trusted_proxy.go for the chain and the trust
		// model; the reconcile itself saves when the stored config differs.
		if err := configureTrustedProxy(pb); err != nil {
			return err
		}
		return pb.Save(settings)
	})

	// apis.Serve requires a bootstrapped app (DB connections, settings, system
	// tables). pb.Start() used to bootstrap implicitly; the programmatic path
	// must do it explicitly before serving.
	if err := pb.Bootstrap(); err != nil {
		return fmt.Errorf("bootstrap: %w", err)
	}

	// Explicit programmatic serve. Verified against v0.40.4: pb.Start() with no
	// arguments only bootstraps, prints the cobra help and exits — it never
	// serves and never applies app migrations (RunAllMigrations runs only
	// inside the serve command). apis.Serve blocks for the process lifetime,
	// applies every new migration itself, triggers OnServe on its own router
	// and never parses os.Args, so the env-only configuration (CLI arguments
	// stay rejected) holds for local and VPS deployments alike. The listener
	// is the validated loopback AERUN_LISTEN; production terminates TLS in a
	// reverse proxy in front of this address. CORS is PocketBase's own
	// apis.CORS middleware fed by the validated origins allowlist (proper
	// per-origin echo; the invalid comma-joined custom header is gone).
	serveErr := make(chan error, 1)
	go func() {
		serveErr <- apis.Serve(pb, apis.ServeConfig{
			ShowStartBanner: false,
			HttpAddr:        cfg.Listen,
			AllowedOrigins:  cfg.Origins,
		})
	}()

	// Relay termination signals into PocketBase's OnTerminate hook, where
	// apis.Serve binds its graceful HTTP shutdown (mirrors pb.Start()).
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(sigCh)

	select {
	case err := <-serveErr:
		return err
	case <-sigCh:
		termErr := pb.OnTerminate().Trigger(&core.TerminateEvent{App: pb}, func(e *core.TerminateEvent) error {
			return e.App.ClearBootstrap()
		})
		return errors.Join(termErr, <-serveErr)
	case <-time.After(startupTimeout):
	}

	// The listener is up or about to fail; self-probe the health endpoint.
	url := fmt.Sprintf("http://%s", cfg.Listen)
	client := &http.Client{Timeout: 2 * time.Second}
	var lastErr error
	deadline := time.Now().Add(startupTimeout)
	for time.Now().Before(deadline) {
		resp, err := client.Get(url + healthPath)
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				logger.Info("backend healthy",
					"env", cfg.Environment, "listen", cfg.Listen,
					"data_dir", cfg.DataDir, "health", healthPath)
				// Block until the server stops; returning earlier would let main
				// exit and kill the freshly started backend process.
				return <-serveErr
			}
			lastErr = fmt.Errorf("health status %d", resp.StatusCode)
		} else {
			lastErr = err
		}
		time.Sleep(healthCheckInterval)
	}
	// Prefer the actual serve failure (e.g. busy port) over the probe timeout.
	select {
	case err := <-serveErr:
		return err
	default:
	}
	// Surface the probe failure; main exits and the process stops.
	return fmt.Errorf("health check failed after %s at %s: %w", startupTimeout, url, lastErr)
}

func registerRoutes(se *core.ServeEvent, cfg config.Config) {
	// The AccessResolver middleware runs for every /api/aerun route; custom
	// command routes bound later in this group can then use RequirePermission.
	resolver := NewAccessResolver(se.App.Logger())
	group := se.Router.Group("/api/aerun")
	group.BindFunc(errorContractMiddleware)
	group.BindFunc(resolver.Middleware())
	// Backup write lock (PLAN_Admin_Backups.md phase 2): while a
	// backup snapshot runs, mutating requests outside the backup
	// routes are refused with 503 + backup_in_progress. Bound right
	// after the resolver so the refusal still carries the contract
	// envelope, and before every other middleware that could write.
	group.BindFunc(backupWriteGuard)
	// Router-level bind of the same guard: PocketBase's native
	// /api/collections/* and /api/admins/* mutations bypass the
	// /api/aerun group, and a backup snapshot must not race those
	// writes either. The guard is idempotent, so Aerun routes seeing
	// it twice (router + group) is harmless; reads and the documented
	// exemptions (presence, realtime) pass through both times.
	se.Router.BindFunc(backupWriteGuard)
	// A soft-deleted account is out of circulation. The gate is here, on the
	// group, rather than in a list of handlers: a list is a promise the next
	// handler breaks, and the handlers that consult the status already do so
	// for their own reasons (the author branch, the recipient check). It runs
	// AFTER the resolver, because the status it reads comes from the resolved
	// access context.
	group.BindFunc(requireLiveAccount)
	// The configured public origin, stashed so handlers that need it (the
	// guest principal cookie's Secure decision) can read it without taking
	// config.Config — the same reason RequirePermission closes over the
	// resolver's context rather than a parameter.
	group.BindFunc(func(e *core.RequestEvent) error {
		e.Set(publicURLContextKey, cfg.PublicURL)
		return e.Next()
	})

	group.GET("/health", func(e *core.RequestEvent) error {
		return e.JSON(http.StatusOK, map[string]any{
			"status":      "ok",
			"service":     "aerun-backend",
			"environment": cfg.Environment,
			"request_id":  requestIDFrom(e),
		})
	})

	// Unified status & health probe (combines liveness check with presence stats)
	group.GET("/status", statusHandler)

	// Global forum settings (public snapshot read, admin write)
	group.GET("/settings", getGlobalSettingsHandler).BindFunc(requireAdmitted)
	// Public Top page (PLAN_TOP_PAGE.md): guests and members read the
	// same blocks; a disabled page answers 404 in the handler.
	group.GET("/tops", topsHandler).BindFunc(requireAdmitted)
	// Gate bootstrap (Sprint 1): the one public read a caller behind the
	// wall may make. Strict allowlist — see gate.go.
	group.GET("/gate", gateHandler)
	// Dynamic PWA manifest and icon redirects (migration 1780100001):
	// public, no auth — browsers fetch the manifest before anyone signs in.
	group.GET("/manifest.webmanifest", getManifestHandler)
	group.GET("/pwa-icon/{kind}", getPWAIconHandler)
	// Settings write: admin_access, except a toggles-only body
	// (enableEconomy/enableRewards) from a manage_economy holder —
	// see requireGlobalSettingsWritePermission.
	group.PATCH("/admin/settings", updateGlobalSettingsHandler(cfg)).
		BindFunc(requireGlobalSettingsWritePermission).BindFunc(enforceIdempotency)
	group.PUT("/admin/settings", updateGlobalSettingsHandler(cfg)).
		BindFunc(requireGlobalSettingsWritePermission).BindFunc(enforceIdempotency)
	// Design force (brief «Форс дизайна», §4). Admin-only, same permission
	// as the settings write. No enforceIdempotency: the frontend calls it
	// with a plain sendApi POST and no Idempotency-Key, and the operation
	// is convergent by construction (enable-while-enabled is a no-op, so a
	// retried request cannot bump the version or rewrite twice).
	group.POST("/settings/design-force", updateDesignForceHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess))

	// Admin secrets & integrations (MaxMind license key, Google OAuth2, SMTP, IP salt).
	// Strictly gated on PermManageForum; values never appear in public GET /settings.
	group.GET("/admin/secrets", getAdminSecretsHandler(cfg)).
		BindFunc(RequirePermission(auth.PermManageForum))
	group.PATCH("/admin/secrets", updateAdminSecretsHandler(cfg)).
		BindFunc(RequirePermission(auth.PermManageForum)).BindFunc(enforceIdempotency)
	group.POST("/admin/geoip/download", downloadGeoIPHandler).
		BindFunc(RequirePermission(auth.PermManageForum)).BindFunc(enforceIdempotency)

	// Admin backups (PLAN_Admin_Backups.md phases 1-2). Chief admin
	// ONLY: PermAdminAccess is the cheap first gate, requireRoot is
	// the prohibition -- a non-root admin gets 403 on every route.
	// Create/delete/upload/settings carry enforceIdempotency like
	// every other mutation; upload is multipart and instead relies on
	// the staging+rename atomicity (same deviation as the image
	// uploads above). The write-lock guard exempts this prefix
	// itself -- these handlers own the lock.
	group.GET("/admin/backups", listBackupsHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot)
	group.POST("/admin/backups", createBackupHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)
	group.GET("/admin/backups/{name}/download", downloadBackupHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot)
	group.DELETE("/admin/backups/{name}", deleteBackupHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)
	group.POST("/admin/backups/upload", uploadBackupHandler).
		Bind(apis.BodyLimit(backupUploadMaxBytes)).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot)
	group.PATCH("/admin/backups/settings", updateBackupSettingsHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)
	group.POST("/admin/backups/run-now", runNowBackupHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)
	// Restore (phase 4): the endpoint verifies and queues; the swap
	// itself runs in the external helper while the service is stopped.
	group.POST("/admin/backups/{name}/restore", requestRestoreHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)
	group.POST("/admin/backups/restore-status/clear", clearRestoreStatusHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)

	// Offsite cloud destinations (phase 6). Same gate as every backup
	// route: PermAdminAccess first, requireRoot is the prohibition.
	// Destinations carry cloud credentials, so they are root-only too --
	// an ordinary admin must never see (or rotate) them.
	group.GET("/admin/backups/cloud", listCloudDestinationsHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot)
	group.POST("/admin/backups/cloud", createCloudDestinationHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)
	group.PATCH("/admin/backups/cloud/encryption", updateCloudEncryptionHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)
	group.PATCH("/admin/backups/cloud/{id}", updateCloudDestinationHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)
	group.DELETE("/admin/backups/cloud/{id}", deleteCloudDestinationHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)
	group.POST("/admin/backups/cloud/{id}/test", testCloudDestinationHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot)
	group.POST("/admin/backups/cloud/{id}/upload-latest", uploadLatestToCloudHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)
	group.POST("/admin/backups/cloud/{id}/oauth/start", startCloudOAuthHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot)
	// OAuth exchange (phase-6 fix P0-2): the provider redirects the
	// BROWSER to a frontend page (/auth/backup-cloud-oauth), which
	// forwards code+state here with the root's own session header —
	// the old GET callback behind requireRoot was unreachable because
	// a provider redirect carries no Authorization header.
	group.POST("/admin/backups/cloud/oauth/exchange", cloudOAuthExchangeHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(requireRoot).BindFunc(enforceIdempotency)

	// Sign-in providers (Sprint 7): the catalog the admin panel renders
	// cards from, and the one-card save with live-apply. PermManageForum,
	// like the secrets routes above; secrets travel masked only.
	group.GET("/admin/auth-providers", listAuthProvidersHandler).
		BindFunc(RequirePermission(auth.PermManageForum))
	group.PATCH("/admin/auth-providers", updateAuthProviderHandler).
		BindFunc(RequirePermission(auth.PermManageForum)).BindFunc(enforceIdempotency)
	// Telegram Login Widget sign-in (Sprint 7): public like the other auth
	// commands — the signed widget payload IS the proof. No idempotency
	// envelope: Telegram may retry a callback, and a retry must simply
	// sign the same account in again, not be refused as a replay.
	group.POST("/auth/telegram", telegramAuthHandler)

	// Identity placeholder image upload (plan I5/D2). No enforceIdempotency:
	// that middleware buffers the body and caps it at 512 KB, which a multipart
	// image can never satisfy (same reasoning as /me/avatar). The write is a
	// replace on a single-select FileField, so it is safe without the envelope.
	group.PUT("/admin/settings/placeholder/{kind}", uploadIdentityPlaceholderHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess))
	group.PUT("/admin/settings/favicon", uploadSettingsFaviconHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess))
	group.PUT("/admin/settings/spinner", uploadSettingsSpinnerHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess))
	group.PUT("/admin/settings/navbar-logo", uploadSettingsNavbarLogoHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess))
	// Gate image upload (Sprint 4): multipart, like the favicon/spinner —
	// no enforceIdempotency (see uploadGateImageHandler).
	group.PUT("/admin/settings/gate-image", uploadGateImageHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess))
	// PWA icon upload (migration 1780100001). No enforceIdempotency: the
	// middleware buffers the body and caps it at 512 KB, which a multipart
	// image can never satisfy (same reasoning as the favicon).
	group.PUT("/admin/settings/pwa-icon/{kind}", uploadPWAIconHandler).
		BindFunc(RequirePermission(auth.PermAdminAccess))

	group.GET("/me", meHandler)
	group.PUT("/me/settings", updateSettingsHandler)
	// No enforceIdempotency: that middleware buffers the body and caps it at
	// 512 KB, which a multipart avatar can never satisfy (see avatar_upload.go).
	group.PUT("/me/avatar", uploadMyAvatarHandler)
	// No enforceIdempotency: the delete is a convergent clear — a retried
	// request returns the same 200 with an empty avatar_url (see avatar_delete.go).
	group.DELETE("/me/avatar", deleteMyAvatarHandler)
	// Nicknames. Self-service needs no route-level permission: the handler
	// checks `edit_self_nickname` so a role that has it revoked by the status
	// narrowing is refused, and the rank matrix lives in the handler because
	// it is not expressible as a single permission.
	group.PATCH("/me/nickname", changeMyNicknameHandler).BindFunc(enforceIdempotency)
	group.PATCH("/users/{id}/nickname", changeUserNicknameHandler).BindFunc(enforceIdempotency)
	// Profile fields. The legacy profile form used to save through the ADMIN
	// route, which silently discarded everything but role and status — see
	// profile_commands.go for the two ways that failed.
	group.PATCH("/me/profile", updateMyProfileHandler)
	group.PATCH("/users/{id}/profile", updateUserProfileHandler).BindFunc(enforceIdempotency)
	// Custom profile fields (CONCEPT_CUSTOM_PROFILE_FIELDS.md §4.1). Values
	// are not `users` columns, so they never travel through the profile
	// commands above — these routes are their only path. Definition writes
	// are gated on `manage_profile_fields` at the route; value writes check
	// ownership / `edit_others_profile` + the staff rank matrix in the
	// handler, because the rank rule is not expressible as one permission.
	group.PATCH("/me/profile-fields", updateMyProfileFieldsHandler).BindFunc(enforceIdempotency)
	group.GET("/users/{id}/profile-fields", getUserProfileFieldsHandler)
	group.PATCH("/users/{id}/profile-fields", updateUserProfileFieldsHandler).BindFunc(enforceIdempotency)
	group.GET("/admin/profile-fields", listAdminProfileFieldsHandler).BindFunc(RequirePermission(auth.PermManageProfileFields))
	group.POST("/admin/profile-fields", createAdminProfileFieldHandler).BindFunc(RequirePermission(auth.PermManageProfileFields)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/profile-fields/{id}", updateAdminProfileFieldHandler).BindFunc(RequirePermission(auth.PermManageProfileFields)).BindFunc(enforceIdempotency)
	group.DELETE("/admin/profile-fields/{id}", deleteAdminProfileFieldHandler).BindFunc(RequirePermission(auth.PermManageProfileFields)).BindFunc(enforceIdempotency)
	// Avatars of other members. No enforceIdempotency: the delete is a
	// convergent clear — a retried request returns the same 200 with an empty
	// avatar_url (see avatar_delete.go). The handler checks
	// `edit_others_avatars` and the staff rank matrix, like the nickname and
	// profile commands above it.
	group.DELETE("/users/{id}/avatar", deleteUserAvatarHandler)
	// No enforceIdempotency: that middleware buffers the body and caps it at
	// 512 KB, which a multipart avatar can never satisfy (see avatar_upload.go).
	group.PUT("/users/{id}/avatar", uploadUserAvatarHandler)

	// Profile hero (cover banner). Same contract as the avatar routes above:
	// no idempotency envelope (a multipart body can never satisfy its 512 KB
	// buffer — see hero_upload.go), the self path follows the avatar keys, and
	// the staff path adds the rank matrix. `hero_url` also travels through
	// PATCH /me/profile as the by-URL form, mirroring avatar_url.
	group.PUT("/me/hero", uploadMyHeroHandler)
	group.DELETE("/me/hero", deleteMyHeroHandler)
	group.PUT("/users/{id}/hero", uploadUserHeroHandler)
	group.DELETE("/users/{id}/hero", deleteUserHeroHandler)

	// Sign-in credentials. The legacy Security tab called
	// pb.collection('users').update(), which this backend refuses by design
	// (users.UpdateRule = nil), so the whole tab had no save path — see
	// account_credentials.go. Each mutation carries enforceIdempotency: they are
	// destructive-if-repeated (a re-sent password change re-hashes, a re-sent
	// email change is a second audit row) and a double-clicked Save must not
	// produce two of either.
	group.GET("/me/auth", listMyAuthMethodsHandler)
	group.PUT("/me/password", changeMyPasswordHandler).BindFunc(enforceIdempotency)
	group.PATCH("/me/email", changeMyEmailHandler).BindFunc(enforceIdempotency)
	group.POST("/me/email/resend", resendEmailChangeHandler).BindFunc(enforceIdempotency)
	group.DELETE("/me/auth/{provider}", unlinkMyAuthProviderHandler).BindFunc(enforceIdempotency)
	// Telegram linking: Telegram has no PocketBase OAuth2 provider to fall
	// back through, so the widget binds through this authenticated command
	// instead (see linkTelegramHandler in telegram_auth.go). OAuth2 linking
	// needs no route — PocketBase's auth-with-oauth2 binds to the caller.
	group.POST("/me/auth/telegram", linkTelegramHandler).BindFunc(enforceIdempotency)

	// Sprint 2 identity commands.
	group.POST("/auth/register", registerHandler)
	group.POST("/auth/registration-message", registrationMessageHandler).BindFunc(enforceIdempotency)
	group.POST("/auth/resend-verification", resendVerificationHandler).BindFunc(enforceIdempotency)
	group.GET("/admin/users", adminListUsersHandler).BindFunc(RequirePermission(auth.PermAdminAccess))
	group.PATCH("/admin/users/{id}", adminUpdateUserHandler).BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(enforceIdempotency)
	group.DELETE("/admin/users/{id}", adminDeleteUserHandler).BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(enforceIdempotency)
	// DELETE /admin/users/{id}/posts is the standalone "delete all posts"
	// half of the user delete (see adminDeleteUserPostsHandler). It carries
	// neither RequirePermission nor enforceIdempotency: the gate is
	// `delete_users`, checked in the handler — a moderator holds
	// `delete_others_posts` but not `delete_users`, so the moderator key
	// does not open it — and a repeat call converges to 200 with zeros,
	// like the avatar delete, so there is nothing for an idempotency
	// envelope to protect.
	group.DELETE("/admin/users/{id}/posts", adminDeleteUserPostsHandler)
	group.PATCH("/admin/users/bulk", adminBulkUpdateUsersHandler).BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(enforceIdempotency)
	group.DELETE("/admin/users/bulk", adminBulkDeleteUsersHandler).BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(enforceIdempotency)
	group.POST("/admin/users/content-counts", adminUsersContentCountsHandler).BindFunc(RequirePermission(auth.PermAdminAccess))
	// The root role changes hands only through this command; a plain role write
	// refuses it for every caller (see checkRoleChange). Gated on admin_access
	// as a cheap first gate, but the handler demands the root role AND the
	// caller's password — see root_transfer.go.
	group.POST("/admin/transfer-root", transferRootHandler).BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(enforceIdempotency)

	// Catalog & metadata commands (public read + permissioned CRUD)
	group.GET("/roles", listRolesHandler).BindFunc(requireAdmitted)
	// The role EDITOR's list. Same rows, plus the configuration the public route no
	// longer carries — the permission matrix, system/custom, base role, mask limit.
	// Public /roles stays ungated on purpose (badges must render before sign-in),
	// so this is where the security model lives now.
	group.GET("/admin/roles", listAdminRolesHandler).BindFunc(RequirePermission(auth.PermManageRoles))
	group.POST("/roles", createRoleHandler).BindFunc(RequirePermission(auth.PermManageRoles)).BindFunc(enforceIdempotency)
	group.PATCH("/roles/{id}", updateRoleHandler).BindFunc(RequirePermission(auth.PermManageRoles)).BindFunc(enforceIdempotency)
	group.DELETE("/roles/{id}", deleteRoleHandler).BindFunc(RequirePermission(auth.PermManageRoles)).BindFunc(enforceIdempotency)

	group.GET("/designs", listDesignsHandler).BindFunc(requireAdmitted)
	group.GET("/designs/{id}", getDesignHandler).BindFunc(requireAdmitted)
	group.POST("/designs", createDesignHandler).BindFunc(RequirePermission(auth.PermManageDesigns)).BindFunc(enforceIdempotency)
	// Custom-card mutations are gated INSIDE the handlers by
	// requireCanMutateCustomDesign (Theme Sandbox S9): manage_designs
	// always, an assigned account only on a card listing it. The
	// route-level RequirePermission would refuse an assigned user
	// before the handler could compare the assignment list.
	group.PATCH("/designs/{id}", updateDesignHandler).BindFunc(enforceIdempotency)
	group.PUT("/designs/{id}/favicon", uploadDesignFaviconHandler)
	group.PUT("/designs/{id}/spinner", uploadDesignSpinnerHandler)
	group.PUT("/designs/{id}/navbar-logo", uploadDesignNavbarLogoHandler)
	group.PUT("/designs/{id}/background/{kind}", uploadDesignBackgroundHandler)
	group.PUT("/designs/{id}/placeholder/{kind}", uploadDesignPlaceholderHandler)
	group.DELETE("/designs/{id}", deleteDesignHandler).BindFunc(RequirePermission(auth.PermManageDesigns)).BindFunc(enforceIdempotency)
	// ZIP transfer (design_transfer.go): export streams one design as a
	// .zip; import creates a new inactive design from such an archive.
	// Import carries no enforceIdempotency, like the image uploads.
	group.GET("/designs/{id}/export", exportDesignHandler).BindFunc(RequirePermission(auth.PermManageDesigns))
	group.POST("/designs/import", importDesignHandler).BindFunc(RequirePermission(auth.PermManageDesigns))

	// Forum assets (Appearance → Forum Assets): admin-uploaded images for
	// use across the forum. Uploads are multipart and carry no
	// enforceIdempotency, like the design uploads; delete is idempotent.
	group.GET("/forum-assets", listForumAssetsHandler).BindFunc(RequirePermission(auth.PermManageDesigns))
	group.POST("/forum-assets", uploadForumAssetHandler).BindFunc(RequirePermission(auth.PermManageDesigns))
	group.GET("/forum-assets/stats", forumAssetsStatsHandler).BindFunc(RequirePermission(auth.PermManageDesigns))
	group.DELETE("/forum-assets/{id}", deleteForumAssetHandler).BindFunc(RequirePermission(auth.PermManageDesigns)).BindFunc(enforceIdempotency)

	// Smiles customization: default packs (public read + admin CRUD) and per-user
	// custom smiles by URL. Multipart item upload omits enforceIdempotency (5 MB cap).
	group.GET("/smiles", listSmilesHandler).BindFunc(requireAdmitted)
	group.GET("/admin/smiles", adminListSmilesHandler).BindFunc(RequirePermission(auth.PermManageForum))
	group.POST("/admin/smiles/groups", adminCreateSmileGroupHandler).BindFunc(RequirePermission(auth.PermManageForum)).BindFunc(enforceIdempotency)
	group.PUT("/admin/smiles/groups/reorder", adminReorderSmileGroupsHandler).BindFunc(RequirePermission(auth.PermManageForum)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/smiles/groups/{id}", adminUpdateSmileGroupHandler).BindFunc(RequirePermission(auth.PermManageForum)).BindFunc(enforceIdempotency)
	group.DELETE("/admin/smiles/groups/{id}", adminDeleteSmileGroupHandler).BindFunc(RequirePermission(auth.PermManageForum)).BindFunc(enforceIdempotency)
	group.POST("/admin/smiles/items", adminUploadSmileItemHandler).BindFunc(RequirePermission(auth.PermManageForum))
	group.POST("/admin/smiles/import", adminImportSmilePackHandler).Bind(apis.BodyLimit(smilePackUploadMaxBytes + 64*1024)).BindFunc(RequirePermission(auth.PermManageForum))
	group.PUT("/admin/smiles/items/reorder", adminReorderSmileItemsHandler).BindFunc(RequirePermission(auth.PermManageForum)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/smiles/items/{id}", adminUpdateSmileItemHandler).BindFunc(RequirePermission(auth.PermManageForum)).BindFunc(enforceIdempotency)
	group.DELETE("/admin/smiles/items/{id}", adminDeleteSmileItemHandler).BindFunc(RequirePermission(auth.PermManageForum)).BindFunc(enforceIdempotency)

	// Blacklist & content filters (CONCEPT_Blacklist.md): personal
	// filters behind the enable_blacklist feature toggle; handlers
	// refuse while it is off and rows survive the toggle.
	group.GET("/me/blacklist", listMyBlacklistHandler)
	group.POST("/me/blacklist", addToBlacklistHandler).BindFunc(enforceIdempotency)
	group.PUT("/me/blacklist/prefs", updateBlacklistPrefsHandler).BindFunc(enforceIdempotency)
	group.DELETE("/me/blacklist/{target_type}/{target_id}", removeTargetFromBlacklistHandler).BindFunc(enforceIdempotency)
	group.DELETE("/me/blacklist/{id}", removeFromBlacklistHandler).BindFunc(enforceIdempotency)

	group.GET("/me/smiles", listMySmilesHandler)
	group.POST("/me/smiles", createMySmileHandler).BindFunc(enforceIdempotency)
	group.PATCH("/me/smiles/groups/rename", renameMySmileGroupHandler).BindFunc(enforceIdempotency)
	group.DELETE("/me/smiles/groups", deleteMySmileGroupHandler).BindFunc(enforceIdempotency)
	group.PATCH("/me/smiles/{id}", updateMySmileHandler).BindFunc(enforceIdempotency)
	group.DELETE("/me/smiles/{id}", deleteMySmileHandler).BindFunc(enforceIdempotency)

	// Default (built-in) design cards: the three seeded themes as their own
	// surface (PLAN_DESIGNS_TAB_SURFACES.md §3.2). Public list/get, admin
	// PATCH; create and delete are refused with 405 — the cards are seeded
	// by migration and undeletable. Uploads follow the design pattern and
	// carry no enforceIdempotency (multipart, same as the favicon).
	group.GET("/default-designs", listDefaultDesignsHandler).BindFunc(requireAdmitted)
	group.GET("/default-designs/{key}", getDefaultDesignHandler).BindFunc(requireAdmitted)
	group.POST("/default-designs", createDefaultDesignHandler).BindFunc(RequirePermission(auth.PermManageDesigns))
	group.PATCH("/default-designs/{key}", updateDefaultDesignHandler).BindFunc(RequirePermission(auth.PermManageDesigns)).BindFunc(enforceIdempotency)
	group.PUT("/default-designs/{key}/favicon", uploadDefaultDesignFaviconHandler).BindFunc(RequirePermission(auth.PermManageDesigns))
	group.PUT("/default-designs/{key}/spinner", uploadDefaultDesignSpinnerHandler).BindFunc(RequirePermission(auth.PermManageDesigns))
	group.PUT("/default-designs/{key}/navbar-logo", uploadDefaultDesignNavbarLogoHandler).BindFunc(RequirePermission(auth.PermManageDesigns))
	group.PUT("/default-designs/{key}/background/{kind}", uploadDefaultDesignBackgroundHandler).BindFunc(RequirePermission(auth.PermManageDesigns))
	group.PUT("/default-designs/{key}/placeholder/{kind}", uploadDefaultDesignPlaceholderHandler).BindFunc(RequirePermission(auth.PermManageDesigns))
	group.DELETE("/default-designs/{key}", deleteDefaultDesignHandler).BindFunc(RequirePermission(auth.PermManageDesigns))

	group.GET("/category-groups", listCategoryGroupsHandler).BindFunc(requireAdmitted)
	group.POST("/category-groups", createCategoryGroupHandler).BindFunc(RequirePermission(auth.PermManageCategories)).BindFunc(enforceIdempotency)
	group.PATCH("/category-groups/{id}", updateCategoryGroupHandler).BindFunc(RequirePermission(auth.PermManageCategories)).BindFunc(enforceIdempotency)
	group.DELETE("/category-groups/{id}", deleteCategoryGroupHandler).BindFunc(RequirePermission(auth.PermManageCategories)).BindFunc(enforceIdempotency)

	// Categories
	group.GET("/categories", listCategoriesHandler).BindFunc(requireAdmitted)
	// The editor's view of the same rows, and the only response that carries
	// `allowed_roles`. Gated on the permission to change a category, because
	// that list is the permission model of the board.
	group.GET("/admin/categories", listAdminCategoriesHandler).BindFunc(RequirePermission(auth.PermManageCategories))
	// The forum index: categories AND the groups they are filed under, in one
	// response, because the screen cannot render without both.
	group.GET("/forum-index", listForumIndexHandler).BindFunc(requireAdmitted)
	// Forum-wide totals for the stats panel. Counted on read rather than cached —
	// see listForumStatsHandler.
	group.GET("/forum-stats", listForumStatsHandler).BindFunc(requireAdmitted)
	// Full-text search (PLAN_SEARCH_PAGE_SPRINTS.md). Public like the topic
	// lists (guests included); the handler scopes every query through
	// canViewCategory/canViewTopic itself, so no permission gate lives here.
	group.GET("/search", searchHandler).BindFunc(requireAdmitted)
	group.POST("/categories", createCategoryHandler).BindFunc(RequirePermission(auth.PermManageCategories)).BindFunc(enforceIdempotency)
	group.PATCH("/categories/{id}", updateCategoryHandler).BindFunc(RequirePermission(auth.PermManageCategories)).BindFunc(enforceIdempotency)
	group.POST("/categories/{id}/make-game-topics", makeCategoryTopicsGameHandler).BindFunc(RequirePermission(auth.PermManageCategories)).BindFunc(enforceIdempotency)
	group.DELETE("/categories/{id}", deleteCategoryHandler).BindFunc(RequirePermission(auth.PermManageCategories)).BindFunc(enforceIdempotency)

	// The public profile DTO and the public member board. The browser used to
	// read the `users` table through the SDK, which handed a signed-out visitor
	// the whole auth record — private `settings` included. See user_profile.go.
	group.GET("/users", listUsersHandler).BindFunc(requireAdmitted)
	group.GET("/users/search", searchUsersHandler).BindFunc(requireAdmitted)
	group.GET("/nicknames/check", checkNicknameHandler)
	group.GET("/users/{id}", getUserProfileHandler).BindFunc(requireAdmitted)
	// Characters (masks). Reads follow the users profile visibility rule;
	// writes are owner-only and self-service (ADR-5).
	group.GET("/users/{id}/characters", listUserCharactersHandler).BindFunc(requireAdmitted)
	// The profile's Posts tab. It used to read `posts` through the browser SDK,
	// which lockBrowserRules answers with 403 for every non-superuser — see
	// user_posts.go.
	group.GET("/users/{id}/posts", listUserPostsHandler).BindFunc(requireAdmitted)
	group.GET("/characters/{id}", getCharacterHandler).BindFunc(requireAdmitted)
	group.POST("/me/characters", createCharacterHandler).BindFunc(enforceIdempotency)
	// The staff path: a mask owned by ANOTHER account. The owner is the path
	// parameter and the server checks create_others_mask plus the rank matrix
	// (see createUserCharacterHandler).
	group.POST("/users/{id}/characters", createUserCharacterHandler).BindFunc(enforceIdempotency)
	group.PATCH("/characters/{id}", updateCharacterHandler).BindFunc(enforceIdempotency)
	group.DELETE("/characters/{id}", deleteCharacterHandler).BindFunc(enforceIdempotency)
	// No enforceIdempotency: multipart upload, same documented deviation as
	// PUT /me/avatar (ADR-4, avatar_upload.go header).
	group.PUT("/characters/{id}/avatar", uploadCharacterAvatarHandler)

	// Presence. One heartbeat route serves both identities: an authenticated
	// beat refreshes the in-process member map, an anonymous one upserts a
	// guest_presence row. Guests leave through a POST (navigator.sendBeacon
	// can only POST) and read the public counter through GET /presence/guests.
	group.POST("/presence/heartbeat", heartbeatHandler)
	// The two leaves stay UNGATED on purpose: leaving is the one act an
	// evicted caller must still be able to perform. A maintenance/ban
	// eviction signs the member out precisely because the gate no longer
	// admits them — behind requireAdmitted their leave would be refused
	// with the same 403 that threw them out, and the account would linger
	// in "online now" for a full presenceTTL (the reported screenshot).
	// Both handlers are self-scoped (memberLeaveHandler removes only the
	// caller's own row; guestLeaveHandler only drops the named guest row),
	// so ungating grants nothing beyond one's own departure.
	group.POST("/presence/guest/leave", guestLeaveHandler)
	// The member counterpart of the guest leave. Without it a signed-in account
	// can only stop beating, which leaves it in the online list for the whole
	// presenceTTL — see memberLeaveHandler.
	group.POST("/presence/leave", memberLeaveHandler)
	group.GET("/presence/guests", listGuestsHandler).BindFunc(requireAdmitted)
	group.GET("/presence/online-users", listOnlineUsersHandler).BindFunc(requireAdmitted)

	// Guest principal. Not re-issued: a browser that already carries a valid
	// principal cookie gets a 200 no-op rather than a fresh identity.
	group.POST("/guest/principal", createGuestPrincipalHandler).BindFunc(enforceIdempotency)

	// Sprint 3 forum command layer.
	group.POST("/topics", createTopicHandler).BindFunc(enforceIdempotency)
	group.GET("/topics", listTopicsHandler).BindFunc(requireAdmitted)
	group.GET("/topics/{id}", getTopicHandler).BindFunc(requireAdmitted)
	group.GET("/topics/{id}/stats", getTopicStatsHandler).BindFunc(requireAdmitted)
	group.GET("/topics/{id}/context", getTopicContextHandler).BindFunc(requireAdmitted)
	group.PATCH("/topics/{id}", updateTopicHandler).BindFunc(enforceIdempotency)
	group.POST("/topics/{id}/move", moveTopicHandler).BindFunc(RequirePermission(auth.PermMoveTopics)).BindFunc(enforceIdempotency)
	group.DELETE("/topics/{id}", deleteTopicHandler).BindFunc(enforceIdempotency)

	group.POST("/topics/{id}/posts", createPostHandler).BindFunc(enforceIdempotency)
	group.GET("/topics/{id}/posts", listPostsHandler).BindFunc(requireAdmitted)
	group.GET("/posts/{id}", getPostHandler).BindFunc(requireAdmitted)
	// Premoderation queue decisions (PLAN_Post_Premoderation.md §3): the
	// existing moderate_content key, no new permission. Batch-approve is
	// bound BEFORE /posts/{id}/approve so "batch-approve" is never read as
	// a post id.
	group.POST("/posts/batch-approve", batchApprovePostsHandler).BindFunc(RequirePermission(auth.PermModerateContent)).BindFunc(enforceIdempotency)
	group.POST("/posts/{id}/approve", approvePostHandler).BindFunc(RequirePermission(auth.PermModerateContent)).BindFunc(enforceIdempotency)
	group.POST("/posts/{id}/reject", rejectPostHandler).BindFunc(RequirePermission(auth.PermModerateContent)).BindFunc(enforceIdempotency)
	// The premoderation queue (§3): grouped pending posts + hidden topics.
	// Gated on moderate_content in the handler too (the route gate is the
	// cheap first check; the feature-off shape is answered there).
	group.GET("/admin/premoderation", listModerationQueueHandler).BindFunc(RequirePermission(auth.PermModerateContent))
	group.PATCH("/posts/{id}", editPostHandler).BindFunc(enforceIdempotency)
	group.DELETE("/posts/{id}", deletePostHandler).BindFunc(enforceIdempotency)
	group.POST("/topics/{id}/posts/move", movePostsHandler).BindFunc(RequirePermission(auth.PermMoveTopics)).BindFunc(enforceIdempotency)

	// Draft posts (drafts page + in-topic editing).
	//
	// The unverified-write-rights architecture (plan PLAN_UNVERIFIED_WRITE_RIGHTS_2026-10-21)
	// moved the permission decision from the route middleware into the handlers:
	// upsertDraftHandler and publishDraftHandler call categoryWriteAllowed
	// directly, which lets pending/unverified accounts write in guest zones and
	// refuses them elsewhere. The routes themselves only require authentication
	// (claimFrom) plus idempotency.
	group.GET("/me/drafts", listMyDraftsHandler)
	group.GET("/topics/{id}/draft", getDraftHandler)
	group.PUT("/topics/{id}/draft", upsertDraftHandler).BindFunc(enforceIdempotency)
	// Deleting one's own draft grants nothing, so it stays ungated: a banned
	// account tidying up its unsent text is harmless.
	group.DELETE("/drafts/{id}", deleteDraftHandler).BindFunc(enforceIdempotency)
	group.POST("/drafts/{id}/publish", publishDraftHandler).BindFunc(enforceIdempotency)

	// Scheduled (delayed) posts. Permission decisions live in the handlers
	// (create_scheduled_posts for create/convert/reschedule; custody verbs
	// ungated), same shape as the draft routes above.
	group.POST("/topics/{id}/scheduled-posts", createScheduledPostHandler).BindFunc(enforceIdempotency)
	group.GET("/topics/{id}/scheduled-posts", listTopicScheduledPostsHandler)
	group.GET("/me/scheduled-posts", listMyScheduledPostsHandler)
	group.POST("/drafts/{id}/schedule", scheduleDraftHandler).BindFunc(enforceIdempotency)
	group.PATCH("/scheduled-posts/{id}", updateScheduledPostHandler).BindFunc(enforceIdempotency)
	group.DELETE("/scheduled-posts/{id}", deleteScheduledPostHandler).BindFunc(enforceIdempotency)

	// Sprint 4 reputation, subscriptions and audit routes.
	group.GET("/admin/audit-logs", adminListAuditLogsHandler).BindFunc(RequirePermission(auth.PermViewAuditLog))

	group.POST("/topics/{id}/subscribe", subscribeTopicHandler).BindFunc(enforceIdempotency)
	group.POST("/topics/{id}/unsubscribe", unsubscribeTopicHandler).BindFunc(enforceIdempotency)
	group.DELETE("/topics/{id}/subscription", unsubscribeTopicHandler).BindFunc(enforceIdempotency)
	group.GET("/topics/{id}/subscription", getTopicSubscriptionStatusHandler)
	group.GET("/me/subscriptions", listUserSubscriptionsHandler)
	// Read state. These carry no enforceIdempotency: they write exactly one row
	// keyed (user, topic) and repeat to the same value, so an idempotency key
	// would only add a way for "I opened a topic" to fail.
	group.POST("/topics/{id}/read", markTopicReadHandler)
	group.POST("/me/topics/read-all", markAllTopicsReadHandler)

	group.POST("/posts/{id}/vote", votePostHandler).BindFunc(RequirePermission(auth.PermUseReputation)).BindFunc(enforceIdempotency)
	group.DELETE("/posts/{id}/vote", deletePostVoteHandler).BindFunc(RequirePermission(auth.PermUseReputation)).BindFunc(enforceIdempotency)
	group.POST("/users/{id}/vote", voteUserHandler).BindFunc(RequirePermission(auth.PermUseReputation)).BindFunc(enforceIdempotency)
	group.DELETE("/users/{id}/vote", deleteUserVoteHandler).BindFunc(RequirePermission(auth.PermUseReputation)).BindFunc(enforceIdempotency)
	// Reputation edit and delete are gated ONLY on use_reputation here, and the
	// per-action decision is made inside the handlers.
	//
	// That is a deliberate inversion of the previous shape. The route used to
	// require `delete_reputation`, a staff-only key, which meant a player could not
	// retract their own entry even when that was the only entry they were entitled
	// to touch. Ownership is a property of the RECORD, and the record is loaded
	// inside the command — a route-level check would have to guess which of the
	// four keys applies before it has read `voter_id`, and guessing there means
	// either locking members out or letting them through.
	group.PUT("/reputation/{id}", editReputationHandler).BindFunc(RequirePermission(auth.PermUseReputation)).BindFunc(enforceIdempotency)
	group.DELETE("/reputation/{id}", deleteReputationHandler).BindFunc(RequirePermission(auth.PermUseReputation)).BindFunc(enforceIdempotency)
	group.GET("/posts/{id}/voters", getPostVotersHandler).BindFunc(requireAdmitted)
	group.GET("/reactions/catalog", listReactionsCatalogHandler).BindFunc(requireAdmitted)
	group.GET("/posts/{id}/reactions", getPostReactionsHandler).BindFunc(requireAdmitted)
	group.POST("/posts/{id}/reactions", togglePostReactionHandler).BindFunc(RequirePermission(auth.PermUseReactions)).BindFunc(enforceIdempotency)
	group.GET("/admin/reactions", adminListReactionsHandler).BindFunc(RequirePermission(auth.PermManageReactions))
	group.POST("/admin/reaction-groups", adminCreateReactionGroupHandler).BindFunc(RequirePermission(auth.PermManageReactions)).BindFunc(enforceIdempotency)
	group.POST("/admin/reaction-groups/reorder", adminReorderReactionGroupsHandler).BindFunc(RequirePermission(auth.PermManageReactions)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/reaction-groups/{id}", adminUpdateReactionGroupHandler).BindFunc(RequirePermission(auth.PermManageReactions)).BindFunc(enforceIdempotency)
	group.DELETE("/admin/reaction-groups/{id}", adminDeleteReactionGroupHandler).BindFunc(RequirePermission(auth.PermManageReactions)).BindFunc(enforceIdempotency)
	group.POST("/admin/reaction-items", adminCreateReactionItemHandler).BindFunc(RequirePermission(auth.PermManageReactions))
	group.POST("/admin/reaction-items/import", adminImportReactionPackHandler).Bind(apis.BodyLimit(reactionPackUploadMaxBytes + 64*1024)).BindFunc(RequirePermission(auth.PermManageReactions))
	group.POST("/admin/reaction-items/reorder", adminReorderReactionItemsHandler).BindFunc(RequirePermission(auth.PermManageReactions)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/reaction-items/{id}", adminUpdateReactionItemHandler).BindFunc(RequirePermission(auth.PermManageReactions))
	group.DELETE("/admin/reaction-items/{id}", adminDeleteReactionItemHandler).BindFunc(RequirePermission(auth.PermManageReactions)).BindFunc(enforceIdempotency)
	group.GET("/users/{id}/reputation", getUserReputationLogsHandler).BindFunc(requireAdmitted)
	// The caller's OWN votes. The browser used to read `reputation_votes`
	// directly over the PocketBase SDK, which that collection's nil browser
	// rules (migration 1766300000) refuse with 403 — see listMyVotesHandler.
	group.GET("/me/votes", listMyVotesHandler)

	// Sprint 5 direct messages, notifications and outbox routes.
	group.POST("/dms", createDMHandler).BindFunc(RequirePermission(auth.PermUseDirectMessages)).BindFunc(enforceIdempotency)
	group.GET("/dms", listConversationsHandler)
	// Under its own resource root rather than /dms/peer/{peerId}: the router rejects
	// that shape outright, because /dms/peer/{peerId} and /dms/{id}/messages both
	// match /dms/peer/messages and neither is more specific.
	group.GET("/conversations/peer/{peerId}", findConversationWithPeerHandler).BindFunc(RequirePermission(auth.PermUseDirectMessages))
	// The DM header's view of the correspondent: a nickname, an avatar and whether
	// the account may still be written to. Deliberately NOT /users/{id}, which is
	// the profile page and carries a member's `settings` — see getPeerCardHandler.
	group.GET("/peers/{id}", getPeerCardHandler).BindFunc(requireAdmitted)
	group.POST("/dms/{id}/messages", sendDMMessageHandler).BindFunc(RequirePermission(auth.PermUseDirectMessages)).BindFunc(enforceIdempotency)
	group.GET("/dms/{id}/messages", listDMMessagesHandler)
	group.POST("/dms/{id}/read", markConversationReadHandler)
	group.POST("/dms/{id}/clear", clearConversationHandler)
	// The TWO steps of the conversation delete (owner's model, 2026-10-19):
	// the clear above hides what the member has seen, the delete below moves
	// the chat into their "Deleted" folder, and the DELETE erases it for good
	// — but only the messages no participant can read any more.
	group.DELETE("/dms/{id}", eraseConversationHandler).BindFunc(enforceIdempotency)
	// Message lifecycle. No RequirePermission: authority here is MEMBERSHIP and
	// authorship, both checked in the handler, because `edit_others_posts` must
	// not extend into a private conversation.
	group.PATCH("/dm-messages/{id}", editDMMessageHandler).BindFunc(enforceIdempotency)
	group.DELETE("/dm-messages/{id}", deleteDMMessageHandler).BindFunc(enforceIdempotency)

	group.GET("/me/notifications", listUserNotificationsHandler)
	group.PATCH("/me/notifications/{id}/read", markNotificationReadHandler)
	group.POST("/me/notifications/read-all", markAllNotificationsReadHandler)
	group.POST("/me/notifications/archive-all", archiveAllNotificationsHandler)
	group.PATCH("/me/notifications/{id}/archive", archiveNotificationHandler)
	group.GET("/me/unread-counts", getUnreadCountsHandler)

	// Web Push subscription management (migration 1780100000)
	group.GET("/me/push/vapid-public-key", getVAPIDPublicKeyHandler)
	group.POST("/me/push/subscribe", subscribePushHandler).BindFunc(enforceIdempotency)
	group.DELETE("/me/push/subscribe", unsubscribePushHandler).BindFunc(enforceIdempotency)
	group.GET("/me/push/subscriptions", listPushSubscriptionsHandler)
	group.DELETE("/me/push/subscriptions/{id}", deletePushSubscriptionHandler).BindFunc(enforceIdempotency)
	// Debug test push: deliberately no idempotency binding — every press is
	// meant to send again (see testPushHandler).
	group.POST("/me/push/test", testPushHandler)

	group.GET("/admin/outbox-events", adminListOutboxEventsHandler).BindFunc(RequirePermission(auth.PermViewAuditLog))
	group.POST("/admin/outbox-events/{id}/retry", adminRetryOutboxEventHandler).BindFunc(RequirePermission(auth.PermViewAuditLog))

	// Admin email template management (plan step 5).
	group.GET("/admin/email-templates", getEmailTemplatesHandler).BindFunc(RequirePermission(auth.PermAdminAccess))
	group.PUT("/admin/email-templates", putEmailTemplatesHandler).BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(enforceIdempotency)
	group.POST("/admin/email-templates/test", testEmailTemplatesHandler).BindFunc(RequirePermission(auth.PermAdminAccess)).BindFunc(enforceIdempotency)

	// Mass mailing (CONCEPT_MASS_MAILING.md phase 1). Every admin route
	// is gated on the ceiling-bound manage_mass_mailing key; the
	// unsubscribe route is public by design — the HMAC token is the
	// credential, and a mail client one-click POST carries no session.
	group.POST("/admin/mailing/audience/preview", mailingAudiencePreviewHandler).BindFunc(RequirePermission(auth.PermManageMassMailing))
	group.GET("/admin/mailing/campaigns", listMailCampaignsHandler).BindFunc(RequirePermission(auth.PermManageMassMailing))
	group.POST("/admin/mailing/campaigns", createMailCampaignHandler).BindFunc(RequirePermission(auth.PermManageMassMailing)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/mailing/campaigns/{id}", updateMailCampaignHandler).BindFunc(RequirePermission(auth.PermManageMassMailing)).BindFunc(enforceIdempotency)
	group.POST("/admin/mailing/campaigns/{id}/launch", launchMailCampaignHandler).BindFunc(RequirePermission(auth.PermManageMassMailing)).BindFunc(enforceIdempotency)
	group.POST("/admin/mailing/campaigns/{id}/pause", pauseMailCampaignHandler).BindFunc(RequirePermission(auth.PermManageMassMailing)).BindFunc(enforceIdempotency)
	group.POST("/admin/mailing/campaigns/{id}/resume", resumeMailCampaignHandler).BindFunc(RequirePermission(auth.PermManageMassMailing)).BindFunc(enforceIdempotency)
	group.POST("/admin/mailing/campaigns/{id}/cancel", cancelMailCampaignHandler).BindFunc(RequirePermission(auth.PermManageMassMailing)).BindFunc(enforceIdempotency)
	group.POST("/admin/mailing/preview-email", mailingPreviewEmailHandler).BindFunc(RequirePermission(auth.PermManageMassMailing))
	group.POST("/admin/mailing/test", mailingTestSendHandler).BindFunc(RequirePermission(auth.PermManageMassMailing)).BindFunc(enforceIdempotency)
	group.GET("/admin/mailing/settings", getMailingSettingsHandler).BindFunc(RequirePermission(auth.PermManageMassMailing))
	group.PATCH("/admin/mailing/settings", updateMailingSettingsHandler).BindFunc(RequirePermission(auth.PermManageMassMailing)).BindFunc(enforceIdempotency)
	group.GET("/mailing/unsubscribe", unsubscribeHandler)
	group.POST("/mailing/unsubscribe", unsubscribeHandler)

	// Visits & Analytics routes (PLAN_ADMIN_VISITS_AND_ACTIVITY_DASHBOARD.md)
	group.POST("/telemetry/visit", telemetryVisitHandler)
	group.GET("/admin/analytics/dashboard", adminAnalyticsDashboardHandler).BindFunc(RequirePermission(auth.PermViewVisitsDashboard))
	group.GET("/admin/analytics/topics", adminAnalyticsTopicsHandler).BindFunc(RequirePermission(auth.PermViewVisitsDashboard))
	group.GET("/admin/analytics/visits", adminAnalyticsVisitsHandler).BindFunc(RequirePermission(auth.PermViewVisitsDashboard))
	group.GET("/admin/analytics/ip-dossier", adminAnalyticsIPDossierHandler).BindFunc(RequirePermission(auth.PermViewVisitsDashboard))
	group.GET("/admin/analytics/suspicious", adminAnalyticsSuspiciousHandler).BindFunc(RequirePermission(auth.PermViewVisitsDashboard))
	group.GET("/admin/users/{id}/ips", adminUserIPsHandler).BindFunc(RequirePermission(auth.PermViewVisitsDashboard))

	// IP Bans management
	group.POST("/admin/ip-bans", adminCreateIPBanHandler).BindFunc(RequirePermission(auth.PermManageIPBans)).BindFunc(enforceIdempotency)
	group.POST("/admin/ip-bans/{id}/unban", adminUnbanIPHandler).BindFunc(RequirePermission(auth.PermManageIPBans)).BindFunc(enforceIdempotency)
	group.GET("/admin/ip-bans", adminListIPBansHandler).BindFunc(RequirePermission(auth.PermManageIPBans))

	// Gamification module (economy phases 1–6, split into economy /
	// shop / rewards systems). Every mutation carries
	// enforceIdempotency like every other command; the phase-1 routes
	// below are registered here and later phases append theirs in the
	// same block. Config reads/writes are gated on manage_economy;
	// grants on economy_grant; the journal on EITHER of the pair. The
	// admin sections stay visible with a system toggle off — these
	// routes never consult the toggles, the handlers inside do.
	group.GET("/me/economy", getMyEconomyHandler)
	group.GET("/me/economy/history", myEconomyHistoryHandler)
	group.GET("/admin/economy/settings", getEconomySettingsHandler).BindFunc(RequirePermission(auth.PermManageEconomy))
	group.PATCH("/admin/economy/settings", updateEconomySettingsHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.POST("/admin/economy/grant", adminManualGrantHandler).BindFunc(RequirePermission(auth.PermEconomyGrant)).BindFunc(enforceIdempotency)
	group.POST("/posts/{id}/economy/grant", postManualGrantHandler).BindFunc(RequirePermission(auth.PermEconomyGrant)).BindFunc(enforceIdempotency)
	group.POST("/admin/economy/ledger/{id}/reverse", adminReverseLedgerHandler).BindFunc(RequirePermission(auth.PermEconomyGrant)).BindFunc(enforceIdempotency)
	group.GET("/admin/economy/ledger", adminLedgerHandler).BindFunc(RequireAnyPermission(auth.PermManageEconomy, auth.PermEconomyGrant))
	group.GET("/admin/economy/ledger.csv", adminLedgerCSVHandler).BindFunc(RequireAnyPermission(auth.PermManageEconomy, auth.PermEconomyGrant))
	group.GET("/admin/economy/bulk-welcome/preview", bulkWelcomePreviewHandler).BindFunc(RequirePermission(auth.PermManageEconomy))
	group.POST("/admin/economy/bulk-welcome", bulkWelcomeGrantHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	registerEconomyPhaseRoutes(group)
}

// seedSmilesOnBootstrap seeds the three legacy smile packs into the
// smile_groups / smile_items collections. It is idempotent: existing
// groups and items are skipped, so it is safe to call on every startup.
func seedSmilesOnBootstrap(app core.App) error {
	groupsCol, err := app.FindCollectionByNameOrId(smileGroupsCollectionName)
	if err != nil || groupsCol == nil {
		return nil // collections not yet created (migrations run before OnServe)
	}
	itemsCol, err := app.FindCollectionByNameOrId(smileItemsCollectionName)
	if err != nil || itemsCol == nil {
		return nil
	}
	return migrations.SeedLegacySmiles(app, groupsCol, itemsCol)
}

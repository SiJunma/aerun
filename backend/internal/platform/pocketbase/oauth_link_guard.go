package pocketbase

// Linking guard for the Security tab's "Link {provider}" button.
//
// WHY THIS EXISTS. PocketBase's own OAuth2 endpoint already supports
// linking: authWithOAuth2 sends the current session token, and when the
// caller is authenticated PocketBase falls back to THAT record (its
// `fallbackAuthRecord`) and writes a new ExternalAuth row for the provider
// identity it just verified. That is the whole mechanism — no custom link
// endpoint is needed, and no provider credential ever touches our code.
//
// But the same fallback has a sharp edge the client-side check in
// SecurityTab cannot close on its own: the fallback only applies when NO
// existing ExternalAuth matches the provider identity. If the identity the
// member just proved already belongs to ANOTHER account, PocketBase signs
// them in as that account instead — silently, in a popup the member may not
// even notice switched identities. The tab's "restore the previous session"
// dance only undoes the_authStore_ client-side; it cannot undo anything the
// endpoint did server-side, and it races the rest of the app.
//
// So the rule is enforced here, inside the one hook that sees both the
// verified provider identity and the authenticated caller:
//
//   - an authenticated caller (the link case) may only attach an identity
//     that is not already bound to a different account, and the resulting
//     record must be the caller's own;
//   - otherwise the request is refused BEFORE oauth2Submit writes anything.
//
// An unauthenticated caller (ordinary sign-in / sign-up) is untouched: the
// hook passes straight through, exactly like the other OAuth hooks.
//
// Bound from run.go alongside registerOAuth2RejectedDeletedHook. The
// ordering between the two OnRecordAuthWithOAuth2Request hooks does not
// matter for the link case: the deleted-record hook only acts on a deleted
// record, which the guard refuses to link to anyway; for plain sign-in the
// guard is a no-op.

import "github.com/pocketbase/pocketbase/core"

func registerOAuthLinkGuardHook(app core.App) {
	app.OnRecordAuthWithOAuth2Request().BindFunc(func(e *core.RecordAuthWithOAuth2RequestEvent) error {
		caller := e.Auth
		if caller == nil || caller.Collection().Name != usersCollectionName {
			return e.Next() // ordinary sign-in/sign-up: nothing to guard
		}
		if e.Record != nil && e.Record.Id != caller.Id {
			// The verified provider identity already belongs to a
			// different account. Linking must not become a silent
			// sign-in as that account.
			return e.ForbiddenError("that sign-in identity is already linked to a different account", nil)
		}
		return e.Next()
	})
}

package pocketbase

import (
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestSignInUnknownEmailSaysSo pins the honest sign-in errors: an identity
// that belongs to no account must say so instead of blaming the password
// (the reported case was signing in with the pre-change email address).
func TestSignInUnknownEmailSaysSo(t *testing.T) {
	scenario := tests.ApiScenario{
		Name:           "sign-in with an unknown email names the email as the problem",
		Method:         http.MethodPost,
		URL:            "/api/collections/users/auth-with-password",
		Body:           strings.NewReader(`{"identity":"nobody@example.com","password":"` + testPassword + `"}`),
		TestAppFactory: newAerunTestApp,
		ExpectedStatus: http.StatusBadRequest,
		ExpectedContent: []string{
			`"message":"No account with this email address."`,
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			registerLoginErrorHook(app)
			seedIdentityFixtures(t, app)
		},
	}
	scenario.Test(t)
}

// TestSignInWrongPasswordSaysSo is the other half: a known email with a
// mismatched password keeps the password message.
func TestSignInWrongPasswordSaysSo(t *testing.T) {
	scenario := tests.ApiScenario{
		Name:           "sign-in with a known email and wrong password names the password",
		Method:         http.MethodPost,
		URL:            "/api/collections/users/auth-with-password",
		Body:           strings.NewReader(`{"identity":"pending@example.com","password":"WrongHorse1!"}`),
		TestAppFactory: newAerunTestApp,
		ExpectedStatus: http.StatusBadRequest,
		ExpectedContent: []string{
			`"message":"Wrong password."`,
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			registerLoginErrorHook(app)
			seedIdentityFixtures(t, app)
		},
	}
	scenario.Test(t)
}

// TestSignInCorrectCredentialsStillWork guards the hook's pass-through: a
// correct identity+password pair must reach PocketBase's own auth response.
func TestSignInCorrectCredentialsStillWork(t *testing.T) {
	scenario := tests.ApiScenario{
		Name:           "sign-in with correct credentials succeeds through the hook",
		Method:         http.MethodPost,
		URL:            "/api/collections/users/auth-with-password",
		Body:           strings.NewReader(`{"identity":"pending@example.com","password":"` + testPassword + `"}`),
		TestAppFactory: newAerunTestApp,
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"token":"`,
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			registerLoginErrorHook(app)
			seedIdentityFixtures(t, app)
		},
	}
	scenario.Test(t)
}

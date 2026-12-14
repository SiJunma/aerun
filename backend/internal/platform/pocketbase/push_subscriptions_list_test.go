package pocketbase

import (
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestListPushSubscriptionsReturnsEmptyList is a regression probe: listing a
// member's push devices must succeed (200, empty items) on a fresh migrated
// database. A 500 here means the list handler's query fails — e.g. the
// push_subscriptions collection the migration creates is missing.
func TestListPushSubscriptionsReturnsEmptyList(t *testing.T) {
	scenario := tests.ApiScenario{
		Name:           "list push subscriptions as player",
		Method:         http.MethodGet,
		URL:            "/api/aerun/me/push/subscriptions",
		TestAppFactory: newAerunTestApp,
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"items":[]`,
		},
	}
	scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
		scenario.Headers = authHeader(seedIdentityFixtures(t, app)["player"])
	}
	scenario.Test(t)
}

// TestListPushSubscriptionsRequiresAuth pins the 403 for guests.
func TestListPushSubscriptionsRequiresAuth(t *testing.T) {
	scenario := tests.ApiScenario{
		Name:           "list push subscriptions as guest",
		Method:         http.MethodGet,
		URL:            "/api/aerun/me/push/subscriptions",
		TestAppFactory: newAerunTestApp,
		ExpectedStatus: http.StatusForbidden,
		ExpectedContent: []string{
			"Authentication required.",
		},
	}
	scenario.Test(t)
}

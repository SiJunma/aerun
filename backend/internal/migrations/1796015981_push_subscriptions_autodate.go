// 1796015981_push_subscriptions_autodate.go adds the timestamp columns the
// push_subscriptions collection was created without.
//
// 1780100000 created the collection with only the payload fields (user_id,
// endpoint, p256dh, auth_key, user_agent). Unlike every other collection in
// this codebase it declared no AutodateFields — and in PocketBase the
// `created`/`updated` columns exist only when declared, so the table has
// neither. The list endpoint orders by `created` and reads both timestamps
// for the response, so every call failed: first with `invalid sort field
// "created"` through FindRecordsByFilter, then with `no such column:
// created` through RecordQuery — both surfacing as 500 "Failed to list push
// subscriptions." on a fresh database, which is exactly the local 500.
//
// Adding the fields here (rather than editing 1780100000) keeps the applied
// migration untouched: deployments that already ran it gain the columns via
// this one.
package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(addPushSubscriptionsAutodate, revertPushSubscriptionsAutodate)
}

func addPushSubscriptionsAutodate(app core.App) error {
	collection, err := app.FindCollectionByNameOrId("push_subscriptions")
	if err != nil {
		return err
	}

	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
	)

	return app.Save(collection)
}

func revertPushSubscriptionsAutodate(app core.App) error {
	collection, err := app.FindCollectionByNameOrId("push_subscriptions")
	if err != nil {
		return err
	}

	collection.Fields.RemoveByName("created")
	collection.Fields.RemoveByName("updated")

	return app.Save(collection)
}

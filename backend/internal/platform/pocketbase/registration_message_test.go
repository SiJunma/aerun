package pocketbase

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/tools/types"
)

// Sprint 5: pending admin message delivery for OAuth registrations.
// The email path already carries admin_message into registerHandler; the
// OAuth path creates the account inside PocketBase, so the client posts
// the collected step-1 message afterwards exactly once.

func registrationMessageCount(t *testing.T, app interface {
	CountRecords(any, ...dbx.Expression) (int64, error)
}, recipientID, newcomerID string) int64 {
	t.Helper()
	count, err := app.CountRecords(notificationsCollectionName, dbx.HashExp{
		"recipient_id": recipientID,
		"sender_id":    newcomerID,
		"type":         "new_registration",
	})
	if err != nil {
		t.Fatalf("count registration notices: %v", err)
	}
	return count
}

func TestRegistrationMessageDeliversOnce(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	body := `{"message":"I write stories here."}`
	status, payload, _ := categoryCall(t, http.MethodPost, server.URL+"/api/aerun/auth/registration-message", body, tokens["player"], "registration-message-once")
	if status != http.StatusOK {
		t.Fatalf("first delivery status = %d, body %s", status, payload)
	}

	var decoded map[string]any
	if err := json.Unmarshal(payload, &decoded); err != nil {
		t.Fatalf("decode delivery response: %v", err)
	}
	if decoded["delivered"] != true {
		t.Fatalf("first delivery = %v, want delivered=true (%s)", decoded["delivered"], payload)
	}

	// Root is always a registration-notice recipient. The payload must
	// carry the newcomer's text even though this was not the email path.
	if got := registrationMessageCount(t, app, fixRootID, fixPlayerID); got != 1 {
		t.Fatalf("root registration notices = %d, want 1", got)
	}
	notices, err := app.FindAllRecords(notificationsCollectionName, dbx.HashExp{
		"recipient_id": fixRootID,
		"sender_id":    fixPlayerID,
		"type":         "new_registration",
	})
	if err != nil || len(notices) != 1 {
		t.Fatalf("load registration notice: count=%d err=%v", len(notices), err)
	}
	if !strings.Contains(notices[0].GetString("payload"), "I write stories here.") {
		t.Fatalf("registration notice payload does not carry the message: %s", notices[0].GetString("payload"))
	}

	// A second call is a deliberate no-op: 200, delivered=false, and no
	// second notice is fanned out.
	status, payload, _ = categoryCall(t, http.MethodPost, server.URL+"/api/aerun/auth/registration-message", body, tokens["player"], "registration-message-twice")
	if status != http.StatusOK {
		t.Fatalf("second delivery status = %d, body %s", status, payload)
	}
	if err := json.Unmarshal(payload, &decoded); err != nil {
		t.Fatalf("decode second delivery response: %v", err)
	}
	if decoded["delivered"] != false || decoded["reason"] != "already_delivered" {
		t.Fatalf("second delivery = %v/%v, want false/already_delivered", decoded["delivered"], decoded["reason"])
	}
	if got := registrationMessageCount(t, app, fixRootID, fixPlayerID); got != 1 {
		t.Fatalf("root registration notices after retry = %d, want still 1", got)
	}
}

func TestRegistrationMessageRejectsStaleAccount(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	record, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil {
		t.Fatalf("load player fixture: %v", err)
	}
	record.SetRaw("created", types.NowDateTime().Add(-time.Hour))
	if err := app.Save(record); err != nil {
		t.Fatalf("age player fixture: %v", err)
	}

	status, payload, _ := categoryCall(t, http.MethodPost, server.URL+"/api/aerun/auth/registration-message", `{"message":"too late"}`, tokens["player"], "registration-message-stale")
	if status != http.StatusOK {
		t.Fatalf("stale delivery status = %d, body %s", status, payload)
	}
	var decoded map[string]any
	if err := json.Unmarshal(payload, &decoded); err != nil {
		t.Fatalf("decode stale response: %v", err)
	}
	if decoded["delivered"] != false || decoded["reason"] != "not_fresh" {
		t.Fatalf("stale delivery = %v/%v, want false/not_fresh", decoded["delivered"], decoded["reason"])
	}
	if got := registrationMessageCount(t, app, fixRootID, fixPlayerID); got != 0 {
		t.Fatalf("root registration notices for stale account = %d, want 0", got)
	}
}

func TestRegistrationMessageRequiresAccount(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	status, _, _ := categoryCall(t, http.MethodPost, server.URL+"/api/aerun/auth/registration-message", `{"message":"hello"}`, "", "registration-message-guest")
	if status == http.StatusOK {
		t.Fatalf("guest delivery status = 200, want an auth refusal")
	}
}

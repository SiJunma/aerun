package pocketbase

// Tests for the TASK-4 outbox dispatch wiring.
//
// The worker itself was already covered by TestSprint5OutboxWorkerRetryAndDoD.
// What was untested — and what made the gap invisible — is the wiring: nothing
// called the worker at all. These tests pin the two properties the cron entry
// introduces, ADR-6 and the overlap guard.

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"net"
	"net/mail"
	"net/textproto"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// seedPendingOutboxEvent writes one pending event, which is the state a DM or a
// notification leaves behind.
func seedPendingOutboxEvent(t testing.TB, app *tests.TestApp, dedupeKey, to string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(outboxEventsCollectionName)
	if err != nil {
		t.Fatalf("outbox_events collection missing: %v", err)
	}
	rec := core.NewRecord(col)
	rec.Set("dedupe_key", dedupeKey)
	rec.Set("event_type", "dm_message")
	rec.Set("payload", []byte(`{"to_email":"`+to+`","subject":"hi","body_text":"there"}`))
	rec.Set("status", "pending")
	rec.Set("attempts", 0)
	rec.Set("max_attempts", 3)
	rec.Set("last_error", "")
	rec.Set("next_attempt_at", "")
	rec.Set("sent_at", "")
	if err := app.Save(rec); err != nil {
		t.Fatalf("failed to seed outbox event: %v", err)
	}
	return rec
}

// TestDispatchOutboxLeavesRowsUntouchedWhenSMTPDisabled is the ADR-6 contract.
//
// The failure this prevents is quiet and expensive: with mail hard-disabled
// (which is every deployment today), a dispatch that tried and failed would walk
// every pending event through its retry budget and end as `failed`, and enabling
// SMTP later would then find an empty queue. The command's guarantee — commit
// first, deliver after, never lose the action — depends on the queue surviving.
func TestDispatchOutboxLeavesRowsUntouchedWhenSMTPDisabled(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	event := seedPendingOutboxEvent(t, app, "adr6-pending", "player@example.com")

	processed := dispatchOutboxOnce(app, time.Now())
	if processed != 0 {
		t.Fatalf("a disabled SMTP must process nothing, got %d", processed)
	}

	reloaded, err := app.FindRecordById(outboxEventsCollectionName, event.Id)
	if err != nil || reloaded == nil {
		t.Fatalf("event disappeared: %v", err)
	}
	if reloaded.GetString("status") != "pending" {
		t.Fatalf("status must stay pending, got %q", reloaded.GetString("status"))
	}
	if reloaded.GetInt("attempts") != 0 {
		t.Fatalf("attempt counter must stay 0, got %d", reloaded.GetInt("attempts"))
	}
	if reloaded.GetString("last_error") != "" {
		t.Fatalf("no error may be recorded for a send that was never attempted, got %q",
			reloaded.GetString("last_error"))
	}
}

// TestDispatchOutboxSkipsOverlappingTick covers the second property: two batches
// must never run at once. The first tick here is made to block by holding the
// in-flight flag, which is exactly the state a slow SMTP relay produces.
func TestDispatchOutboxSkipsOverlappingTick(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	event := seedPendingOutboxEvent(t, app, "overlap-pending", "player@example.com")

	// Simulate the previous tick still running.
	outboxDispatchInFlight.Store(true)
	defer outboxDispatchInFlight.Store(false)

	if processed := dispatchOutboxOnce(app, time.Now()); processed != 0 {
		t.Fatalf("an overlapping tick must process nothing, got %d", processed)
	}

	reloaded, err := app.FindRecordById(outboxEventsCollectionName, event.Id)
	if err != nil || reloaded == nil {
		t.Fatalf("event disappeared: %v", err)
	}
	if reloaded.GetString("status") != "pending" {
		t.Fatalf("a skipped tick must not touch the row, got %q", reloaded.GetString("status"))
	}
}

// TestRegisterOutboxWorkerCronIsIdempotent mirrors the presence prune: the
// OnServe hook can be bound more than once (every test that builds a server does
// it), and re-adding the same job id must replace rather than duplicate.
func TestRegisterOutboxWorkerCronIsIdempotent(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	if err := registerOutboxWorkerCron(app); err != nil {
		t.Fatalf("first registration: %v", err)
	}
	if err := registerOutboxWorkerCron(app); err != nil {
		t.Fatalf("second registration must replace, not fail: %v", err)
	}
}

// TestOutboxSenderRejectsMissingRecipient covers the one input the transport
// cannot handle. Returning an error (rather than a nil "success") is what lets
// the worker record the reason and retire the event honestly instead of marking
// a message nobody will ever receive as sent.
func TestOutboxSenderRejectsMissingRecipient(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	sender := pocketBaseMailSender{app: app}
	if err := sender.Send(t.Context(), MailPayload{ToEmail: "   ", Subject: "subject", BodyText: "body"}); err == nil {
		t.Fatal("a blank recipient must be an error, not a silent success")
	}
}

type observingSender func(context.Context, MailPayload) error

func (s observingSender) Send(ctx context.Context, p MailPayload) error { return s(ctx, p) }

func TestOutboxDurableAttempt(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	event := seedPendingOutboxEvent(t, app, "durable", "a@example.org")
	calls := 0
	sender := observingSender(func(ctx context.Context, p MailPayload) error {
		calls++
		r, err := app.FindRecordById(outboxEventsCollectionName, event.Id)
		if err != nil || r.GetString("status") != "sending" || r.GetInt("attempts") != 1 {
			t.Error("attempt not committed before transport")
		}
		if _, ok := ctx.Deadline(); !ok || p.Headers["Message-ID"] != "<"+event.Id+"@outbox.aerun>" {
			t.Error("missing deadline or stable id")
		}
		return nil
	})
	w := NewOutboxWorker()
	payoutSQL(t, app, "CREATE TRIGGER deny_attempt BEFORE UPDATE ON outbox_events WHEN NEW.status='sending' BEGIN SELECT RAISE(ABORT,'simulated claim failure'); END")
	if n, err := w.ProcessBatch(t.Context(), app, sender, 5); n != 0 || err == nil || calls != 0 {
		t.Fatalf("transport ran without claim: %d %d %v", calls, n, err)
	}
	payoutSQL(t, app, "DROP TRIGGER deny_attempt")
	payoutSQL(t, app, "CREATE TRIGGER deny_sent BEFORE UPDATE ON outbox_events WHEN NEW.status='sent' BEGIN SELECT RAISE(ABORT,'simulated write failure'); END")
	n, err := w.ProcessBatch(t.Context(), app, sender, 5)
	if n != 0 || err == nil {
		t.Errorf("lost transition error: %d %v", n, err)
	}
	payoutSQL(t, app, "DROP TRIGGER deny_sent")
	n, err = w.ProcessBatch(t.Context(), app, sender, 5)
	if calls != 1 || n != 0 || err != nil {
		t.Errorf("redelivery: %d %d %v", calls, n, err)
	}
	r, _ := app.FindRecordById(outboxEventsCollectionName, event.Id)
	if r.GetString("status") != "uncertain" {
		t.Errorf("got %s", r.GetString("status"))
	}
	path := "/api/aerun/admin/outbox-events/" + event.Id + "/retry"
	st, _ := doJSON(t, server.URL, "POST", path, tokens["root"], "no-blind-retry", "{}")
	if st != 409 {
		t.Errorf("blind retry %d", st)
	}
	st, body := doJSON(t, server.URL, "POST", path, tokens["root"], "confirm-delivery", `{"resolution":"delivered","attempt":1}`)
	if st != 200 {
		t.Errorf("reconcile %d %v", st, body)
	}
	r, _ = app.FindRecordById(outboxEventsCollectionName, event.Id)
	if r.GetString("status") != "sent" || r.GetInt("attempts") != 1 {
		t.Error("missing reconciled state")
	}
	second := seedPendingOutboxEvent(t, app, "timeout", "b@example.org")
	timeout := observingSender(func(context.Context, MailPayload) error { return context.DeadlineExceeded })
	if n, err := w.ProcessBatch(t.Context(), app, timeout, 5); err != nil || n != 1 {
		t.Fatalf("timeout: %d %v", n, err)
	}
	path = "/api/aerun/admin/outbox-events/" + second.Id + "/retry"
	st, _ = doJSON(t, server.URL, "POST", path, tokens["root"], "old-attempt", `{"resolution":"not_delivered","attempt":2}`)
	if st != 409 {
		t.Errorf("stale resolution %d", st)
	}
	st, _ = doJSON(t, server.URL, "POST", path, tokens["root"], "confirm-not-delivered", `{"resolution":"not_delivered","attempt":1}`)
	if st != 200 {
		t.Fatalf("explicit retry %d", st)
	}
	ok := observingSender(func(ctx context.Context, p MailPayload) error {
		if p.Headers["Message-ID"] != "<"+second.Id+"@outbox.aerun>" {
			t.Error("retry changed Message-ID")
		}
		return nil
	})
	if n, err := w.ProcessBatch(t.Context(), app, ok, 5); err != nil || n != 1 {
		t.Errorf("retry: %d %v", n, err)
	}
	second, _ = app.FindRecordById(outboxEventsCollectionName, second.Id)
	if second.GetInt("attempts") != 2 || second.GetString("status") != "sent" {
		t.Error("bad retry result")
	}
}

func TestOutboxNoSMTPFiltersBeforeLimit(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	seedIdentityFixtures(t, app)
	for i := 0; i < 25; i++ {
		seedPendingOutboxEvent(t, app, fmt.Sprintf("mail-%d", i), "b@example.org")
	}
	if err := enqueueOutboxEvent(app, "push-last", "push:dm", map[string]any{"recipient_id": fixPlayerID, "title": "Hi"}); err != nil {
		t.Fatal(err)
	}
	n, err := NewOutboxWorker().ProcessBatch(t.Context(), app, nil, 20)
	if err != nil || n != 1 {
		t.Fatalf("push behind mail %d %v", n, err)
	}
}

func TestOutboxSMTPDeadline(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	// Accept but never greet. The server-side guard keeps a regression bounded.
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		conn.SetReadDeadline(time.Now().Add(2 * time.Second))
		conn.Read(make([]byte, 1))
	}()
	// Replace the test app mail interceptor with the loopback relay.
	app.OnMailerSend().UnbindAll()
	cfg := &app.Settings().SMTP
	cfg.Enabled = true
	cfg.Host = "127.0.0.1"
	cfg.Port = listener.Addr().(*net.TCPAddr).Port
	ctx, cancel := context.WithTimeout(t.Context(), 150*time.Millisecond)
	defer cancel()
	started := time.Now()
	err = (pocketBaseMailSender{app: app}).Send(ctx, MailPayload{ToEmail: "one@example.org", Subject: "Deadline", BodyText: "x"})
	if err == nil || time.Since(started) > time.Second || time.Since(started) < 100*time.Millisecond {
		t.Fatalf("unbounded SMTP send: %v %v", time.Since(started), err)
	}
}

// Exercise the actual wire path, including loss of the relay acknowledgement
// after DATA. All network traffic stays on the test's loopback listener.
func TestOutboxSMTPAcknowledgement(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	app.OnMailerSend().UnbindAll()
	for _, ack := range []bool{true, false} {
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer listener.Close()
		cfg := &app.Settings().SMTP
		cfg.Enabled = true
		cfg.Host = "127.0.0.1"
		cfg.Port = listener.Addr().(*net.TCPAddr).Port
		event := seedPendingOutboxEvent(t, app, fmt.Sprintf("relay-%v", ack), "one@example.org")
		received := make(chan []byte, 1)
		go func() {
			defer close(received)
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			defer conn.Close()
			conn.SetDeadline(time.Now().Add(5 * time.Second))
			c := textproto.NewConn(conn)
			c.PrintfLine("220 localhost")
			for _, code := range []int{250, 250, 250, 354} {
				if _, err := c.ReadLine(); err != nil {
					return
				}
				c.PrintfLine("%d ok", code)
			}
			raw, err := c.ReadDotBytes()
			if err != nil {
				return
			}
			received <- raw
			if ack {
				c.PrintfLine("250 accepted")
			}
		}()
		ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
		n, err := NewOutboxWorker().ProcessBatch(ctx, app, pocketBaseMailSender{app: app}, 1)
		cancel()
		listener.Close()
		if err != nil || n != 1 {
			t.Fatalf("SMTP batch: %d %v", n, err)
		}
		msg, err := mail.ReadMessage(bufio.NewReader(bytes.NewReader(<-received)))
		if err != nil || msg.Header.Get("Message-ID") != "<"+event.Id+"@outbox.aerun>" {
			t.Fatalf("wire Message-ID: %v", err)
		}
		want := "uncertain"
		if ack {
			want = "sent"
		}
		row, err := app.FindRecordById(outboxEventsCollectionName, event.Id)
		if err != nil || row.GetString("status") != want {
			t.Fatalf("ack=%v, wanted %s: %v", ack, want, err)
		}
	}
}

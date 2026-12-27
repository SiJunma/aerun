package pocketbase

import (
	"context"
	"crypto/tls"
	"errors"
	"net"
	"net/smtp"
	"net/textproto"
	"strconv"
	"strings"

	"github.com/domodwyer/mailyak/v3"
	"github.com/pocketbase/pocketbase/tools/mailer"
)

// Keep PocketBase's MIME builder and relay settings. The outbox has a
// single recipient and supplies both bodies. Bound the dial, greeting,
// TLS handshake and DATA acknowledgement with the same deadline.
func sendOutboxSMTP(parent context.Context, relay *mailer.SMTPClient, msg *mailer.Message) error {
	ctx, cancel := context.WithTimeout(parent, outboxDispatchTimeout)
	defer cancel()
	addr := net.JoinHostPort(relay.Host, strconv.Itoa(relay.Port))
	if len(msg.To) != 1 || len(msg.Cc)+len(msg.Bcc)+len(msg.Attachments)+len(msg.InlineAttachments) > 0 {
		return errors.New("unsupported outbox envelope")
	}
	m := mailyak.New(addr, nil)
	m.From(msg.From.Address)
	m.FromName(msg.From.Name)
	m.To(msg.To[0].Address)
	m.Subject(msg.Subject)
	m.Plain().Set(msg.Text)
	m.HTML().Set(msg.HTML)
	for key, value := range msg.Headers {
		m.AddHeader(key, value)
	}
	body, err := m.MimeBuf()
	if err != nil {
		return err
	}

	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", addr)
	if err != nil {
		return err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		return err
	}
	config := &tls.Config{ServerName: relay.Host, MinVersion: tls.VersionTLS12}
	wire := conn
	if relay.TLS {
		wire = tls.Client(conn, config)
	}
	client, err := smtp.NewClient(wire, relay.Host)
	if err != nil {
		return err
	}
	defer client.Close()
	if relay.LocalName != "" {
		if err := client.Hello(relay.LocalName); err != nil {
			return err
		}
	}
	if !relay.TLS {
		if ok, _ := client.Extension("STARTTLS"); ok {
			if err := client.StartTLS(config); err != nil {
				return err
			}
		}
	}
	if relay.Username != "" || relay.Password != "" {
		auth := smtp.PlainAuth("", relay.Username, relay.Password, relay.Host)
		if relay.AuthMethod == mailer.SMTPAuthLogin {
			auth = outboxLogin{relay}
		}
		if err := client.Auth(auth); err != nil {
			return err
		}
	}
	if err := client.Mail(msg.From.Address); err != nil {
		return err
	}
	if err := client.Rcpt(msg.To[0].Address); err != nil {
		return err
	}
	data, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := body.WriteTo(data); err != nil {
		return err
	}
	// Only after the terminating dot could the relay have accepted it.
	// An explicit SMTP rejection is safe to retry. Lost ACKs are not.
	if err := data.Close(); err != nil {
		var rejection *textproto.Error
		if errors.As(err, &rejection) {
			return err
		}
		return errors.Join(errDeliveryUncertain, err)
	}
	return nil
}

type outboxLogin struct{ relay *mailer.SMTPClient }

func (a outboxLogin) Start(server *smtp.ServerInfo) (string, []byte, error) {
	if server.Name != a.relay.Host || (!server.TLS && server.Name != "localhost" && !net.ParseIP(server.Name).IsLoopback()) {
		return "", nil, errors.New("SMTP LOGIN requires a trusted TLS connection")
	}
	return "LOGIN", nil, nil
}

func (a outboxLogin) Next(prompt []byte, more bool) ([]byte, error) {
	if !more {
		return nil, nil
	}
	switch strings.ToLower(strings.TrimSpace(string(prompt))) {
	case "username:":
		return []byte(a.relay.Username), nil
	case "password:":
		return []byte(a.relay.Password), nil
	default:
		return nil, errors.New("unexpected SMTP LOGIN prompt")
	}
}

package pocketbase

import (
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"syscall"
	"time"
)

// Only browser push services may receive the signed request. Check stored
// subscriptions too, including those created before this policy.
func validPushEndpoint(endpoint string) bool {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" ||
		(u.Port() != "" && u.Port() != "443") || strings.HasSuffix(u.Host, ":") {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host == "fcm.googleapis.com" || host == "updates.push.services.mozilla.com" ||
		strings.HasSuffix(host, ".push.apple.com") || host == "notify.windows.com" ||
		strings.HasSuffix(host, ".notify.windows.com")
}

var pushNonPublic = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001:db8::/32"), netip.MustParsePrefix("2002::/16"),
}

// net.Dialer calls Control with the actual resolved socket address before
// connecting. No second DNS lookup can change the checked destination.
func checkPushAddress(_, address string, _ syscall.RawConn) error {
	dst, err := netip.ParseAddrPort(address)
	if err != nil {
		return err
	}
	ip := dst.Addr().Unmap()
	if dst.Port() != 443 || !ip.IsGlobalUnicast() || ip.IsPrivate() ||
		(ip.Is6() && !netip.MustParsePrefix("2000::/3").Contains(ip)) {
		return errors.New("invalid push destination")
	}
	for _, blocked := range pushNonPublic {
		if blocked.Contains(ip) {
			return errors.New("invalid push destination")
		}
	}
	return nil
}

var pushHTTPClient = &http.Client{
	Timeout:       10 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport: &http.Transport{
		DialContext:     (&net.Dialer{Timeout: 5 * time.Second, Control: checkPushAddress}).DialContext,
		IdleConnTimeout: 90 * time.Second,
	},
}

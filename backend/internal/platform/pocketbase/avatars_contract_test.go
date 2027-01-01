package pocketbase

import (
	"strings"
	"testing"
)

func TestCommandAvatars(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	c := commandCases(t, "avatars")
	for _, who := range []string{"My", "User"} {
		base, token := "me/", tokens["player"]
		if who == "User" {
			base, token = "users/"+fixPlayerID+"/", tokens["root"]
		}
		for _, kind := range []string{"Avatar", "Hero"} {
			field := strings.ToLower(kind)
			path := base + field
			check := func(reply map[string]any, empty bool) {
				t.Helper()
				if who == "User" && reply["id"] != fixPlayerID || who == "My" && reply["id"] != nil {
					t.Fatal(reply)
				}
				row, err := app.FindRecordById("users", fixPlayerID)
				if err != nil {
					t.Fatal(err)
				}
				if row.GetString(field+"_url") != reply[field+"_url"] || (row.GetString(field) == "") != empty || (reply[field+"_url"] == "") != empty {
					t.Fatal(path, reply)
				}
			}
			check(c["upload"+who+kind].image(t, ts.URL, token, "PUT", path), false)
			for range 2 {
				check(c["delete"+who+kind].send(t, ts.URL, token, "DELETE", path, "clear-"+who+kind, 200), true)
			}
		}
	}
}

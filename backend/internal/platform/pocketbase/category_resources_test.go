package pocketbase

import (
	"bytes"
	"reflect"
	"testing"
	"time"
)

func TestCategoryResources(t *testing.T) {
	f := forumResources(t)
	groups := commandCases(t, "category-groups")
	f.read(groups["empty"], "", "category-groups")
	group := commandCases(t, "group-create")["root"].send(t, f.url, f.tokens["root"], "POST", "category-groups", "resource-group", 201)
	gid := group["id"].(string)
	readGroups := f.read(groups["guest"], "", "category-groups")
	g := readGroups["items"].([]any)[0].(map[string]any)
	if g["id"] != gid || !reflect.DeepEqual(g["title"], map[string]any{"en": "Group", "ru": "Раздел"}) || g["sort_order"] != float64(2) || readGroups["available"] != true {
		t.Fatal(readGroups)
	}
	create := commandCases(t, "category-create")["root"]
	create.Body = bytes.Replace(create.Body, []byte(`"g"`), []byte(`"`+gid+`"`), 1)
	f.cat = create.send(t, f.url, f.tokens["root"], "POST", "categories", "resource-category", 201)["id"].(string)
	check := func(sample commandSample, path, role string) {
		t.Helper()
		result := (commandSample{}).send(t, f.url, f.tokens[role], "GET", path, "", 200)
		if path == "forum-index" && (!reflect.DeepEqual(result["groups"], readGroups["items"]) || result["available"] != true) {
			t.Fatal(result)
		}
		want := sample.Reply["items"].([]any)[0].(map[string]any)
		for _, item := range result["items"].([]any) {
			row := item.(map[string]any)
			if row["id"] != f.cat {
				continue
			}
			checkCommandShape(t, path, want, row)
			for _, key := range []string{"name", "description", "permissions", "sort_order", "show_special_settings", "default_game_topic", "require_post_approval", "allowed_roles", "topics_count", "posts_count", "unread"} {
				w, expected := want[key]
				got, present := row[key]
				if expected != present || !reflect.DeepEqual(w, got) {
					t.Fatal(path, key, row)
				}
			}
			if _, ok := row["last_post_topic_id"]; ok != (path == "forum-index") || row["group_id"] != gid {
				t.Fatal(row)
			}
			return
		}
		t.Fatal(path, "category missing")
	}
	check(commandCases(t, "categories")["guest"], "categories", "")
	admin := commandCases(t, "admin-categories")
	check(admin["root"], "admin/categories", "root")
	refused := admin["guest"].send(t, f.url, "", "GET", "admin/categories", "", 401)
	if _, ok := refused["items"]; ok || refused["data"].(map[string]any)["kind"] != "unauthorized" {
		t.Fatal(refused)
	}
	stampRegistration(t, f.app, fixPlayerID, time.Now().Add(-time.Hour))
	f.create("guest")
	index := commandCases(t, "forum-index")
	check(index["guest"], "forum-index", "")
	check(index["member"], "forum-index", "player")
	stats := f.read(commandCases(t, "forum-totals")["guest"], "", "forum-stats")["stats"].(map[string]any)
	if stats["totalTopics"] != float64(1) || stats["totalPosts"] != float64(1) {
		t.Fatal(stats)
	}
}

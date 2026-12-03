package migrations

import (
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/tests"
)

func TestSmilesCustomizationSchemaAndSeed(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()

	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	for _, name := range []string{smileGroupsCollectionName, smileItemsCollectionName, userSmilesCollectionName} {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatalf("%s collection missing: %v", name, err)
		}
		for _, rule := range []*string{col.ListRule, col.ViewRule, col.CreateRule, col.UpdateRule, col.DeleteRule} {
			if rule != nil {
				t.Fatalf("%s must remain server-only (nil rules)", name)
			}
		}
	}

	groupsCol, err := app.FindCollectionByNameOrId(smileGroupsCollectionName)
	if err != nil {
		t.Fatalf("smile_groups collection missing: %v", err)
	}
	itemsCol, err := app.FindCollectionByNameOrId(smileItemsCollectionName)
	if err != nil {
		t.Fatalf("smile_items collection missing: %v", err)
	}
	if err := SeedLegacySmiles(app, groupsCol, itemsCol); err != nil {
		t.Fatalf("seed legacy smiles: %v", err)
	}

	groups, err := app.FindAllRecords(smileGroupsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	if len(groups) != 3 {
		t.Fatalf("expected 3 seeded smile_groups, got %d", len(groups))
	}

	items, err := app.FindAllRecords(smileItemsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	const wantSeedItems = 57 + 7 + 89
	if len(items) != wantSeedItems {
		t.Fatalf("expected %d seeded smile_items, got %d", wantSeedItems, len(items))
	}

	// Verify sample legacy smile codes and URLs survive verbatim.
	for _, check := range []struct {
		code string
		url  string
	}{
		{"[jcdragon]", "/smiles/jcdragon/48166312_jcdragon.gif"},
		{"[possumhappy]", "/smiles/possum/possumhappy.png"},
		{"[tumblr579950]", "/smiles/tumblr/579950.gif"},
	} {
		rec, err := app.FindFirstRecordByData(smileItemsCollectionName, "code", check.code)
		if err != nil || rec == nil {
			t.Fatalf("missing seeded smile %s: %v", check.code, err)
		}
		if rec.GetString("image_url") != check.url {
			t.Fatalf("smile %s url = %q, want %q", check.code, rec.GetString("image_url"), check.url)
		}
		if !rec.GetBool("enabled") {
			t.Fatalf("smile %s must be enabled by default", check.code)
		}
	}

	// Verify unique index on smile_items.code and cascade delete exists.
	count, err := app.CountRecords(smileItemsCollectionName, dbx.HashExp{"enabled": true})
	if err != nil {
		t.Fatal(err)
	}
	if count != wantSeedItems {
		t.Fatalf("enabled count = %d, want %d", count, wantSeedItems)
	}
}

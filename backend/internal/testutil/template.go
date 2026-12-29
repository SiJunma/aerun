// Package testutil contains helpers shared by Aerun's PocketBase test binaries.
package testutil

import (
	"sync"
	"testing"

	"github.com/pocketbase/pocketbase/tests"
)

// Template is private to one test binary. The package using it must register
// its migrations and defer Cleanup in TestMain. The zero value is ready to use.
type Template struct {
	once sync.Once
	seed *tests.TestApp
	err  error
}

// NewApp returns an independent, fully migrated app. The caller owns Cleanup,
// including when ownership passes to tests.ApiScenario.
func (s *Template) NewApp(t testing.TB) *tests.TestApp {
	t.Helper()
	s.once.Do(func() {
		// NewTestApp clones even the empty input directory. Only that empty
		// input belongs to t; the migrated clone lives until TestMain returns.
		s.seed, s.err = tests.NewTestApp(t.TempDir())
		if s.err == nil {
			// Close both SQLite databases before publishing the directory.
			// Never clone a running app or copy a live WAL.
			s.err = s.seed.ClearBootstrap()
		}
	})
	if s.err != nil {
		t.Fatalf("prepare migrated PocketBase template: %v", s.err)
	}

	// PocketBase copies the entire directory, opens fresh pools and checks
	// the migration history. No app, hooks, store or open DB is shared.
	app, err := tests.NewTestApp(s.seed.DataDir())
	if err != nil {
		t.Fatalf("clone migrated PocketBase template: %v", err)
	}
	return app
}

// Cleanup runs after all tests (including parallel tests) have finished.
func (s *Template) Cleanup() {
	if s.seed != nil {
		s.seed.Cleanup()
	}
}

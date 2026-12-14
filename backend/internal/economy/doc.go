// Package economy holds the framework-free domain rules of the forum
// economy module (CONCEPT_ECONOMY.md): currency naming and plural forms,
// amount bounds, visibility decisions, hold/ledger arithmetic helpers,
// sign counting for length-based rules, forum-day/streak math, and the
// declarative rule vocabulary of phase 5.
//
// It must never import PocketBase. The platform adapter
// (internal/platform/pocketbase) enforces these rules inside transactional
// commands — the same layering as internal/forum. Pure decisions live here
// so they can be tested without a database; every WRITE goes through the
// ledger in the adapter, never through a direct balance edit.
package economy

package pocketbase

import "github.com/pocketbase/pocketbase/core"

// Phase seams for shop deliveries of kinds whose subsystems land later
// (awards phase 6). The inventory seam (phase 4) lives in
// economy_inventory.go now; the award stub below keeps the shop HONEST:
// a good of a not-yet-built kind refuses at purchase time rather than
// eating the buyer's money for nothing. Phase 6 replaces the body; the
// signature stays.

func grantAward(txApp core.App, userID, awardDefID, source, sourceID, reason string) error {
	return validationError("awards are not available yet")
}

func revokeAward(txApp core.App, userID, awardDefID, source, sourceID string) error {
	return nil
}

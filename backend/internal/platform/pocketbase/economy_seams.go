package pocketbase

import "github.com/pocketbase/pocketbase/core"

// Phase seams for shop deliveries of kinds whose subsystems land later
// (inventory phase 4, awards phase 6). These stubs keep the shop
// compiling and HONEST: a good of a not-yet-built kind refuses at
// purchase time rather than eating the buyer's money for nothing.
// Phases 4 and 6 replace the bodies; the signatures stay.

func grantInventoryItem(txApp core.App, userID, itemDefID, origin, originID string) error {
	return validationError("inventory items are not available yet")
}

func revokeInventoryItem(txApp core.App, userID, itemDefID, orderID string) error {
	return nil
}

func grantAward(txApp core.App, userID, awardDefID, source, sourceID, reason string) error {
	return validationError("awards are not available yet")
}

func revokeAward(txApp core.App, userID, awardDefID, source, sourceID string) error {
	return nil
}

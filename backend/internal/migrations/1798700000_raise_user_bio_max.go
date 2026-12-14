// 1798700000_raise_user_bio_max.go raises the users.bio column cap from
// 4096 to 65536, parity with posts.content — effectively unlimited for a bio.
//
// The cap was raised 2048 -> 4096 by 1798600000, but it was still arbitrary:
// a rich BBCode "About me" legitimately exceeds it, and there is no forum
// setting governing bio length, so the cap served no purpose.
//
// NOTE: Max: 0 does NOT mean unlimited here. PocketBase v0.40.4's TextField
// validation treats Max 0 as the 5000-character default
// (field_text.go: `max := f.Max; if max == 0 { max = 5000 }`), so setting 0
// would have silently re-capped the bio at 5000 — worse than the 4096 it
// replaced for nobody, and still a cap. 65536 is the honest ceiling: it
// matches posts.content, and the profile endpoint's own 32 KB body limit
// (profileBodyBytes) is the binding constraint above it anyway.
//
// Idempotent: safe to re-run. The collection is always saved so PocketBase
// reloads the schema into memory even when the stored value is already
// 65536 (a running server may hold a stale in-memory copy).
//
// Future sprints append new timestamped migrations; never edit an applied
// migration, always add a new one.
package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// userBioMaxUnlimited is the users.bio column cap: 65536, the same ceiling
// posts.content uses. See the NOTE above for why 0 is not used.
const userBioMaxUnlimited = 65536

func init() {
	m.Register(raiseUserBioMax, revertRaiseUserBioMax)
}

func raiseUserBioMax(app core.App) error {
	return setUserBioMax(app, userBioMaxUnlimited)
}

func revertRaiseUserBioMax(app core.App) error {
	return setUserBioMax(app, userBioMax)
}

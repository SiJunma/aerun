package economy

// BalanceVisibility decides who may SEE a balance on a public surface.
// The server is the only enforcement point: a hidden balance must not
// leak through posts, the members board, the profile DTO or widgets
// (§11), so every projection asks CanViewBalance before writing the key.
type BalanceVisibility string

const (
	// BalanceVisibilityAll: anyone, guests included, may see balances.
	BalanceVisibilityAll BalanceVisibility = "all"
	// BalanceVisibilityMembers: authenticated accounts only (the default,
	// owner ruling 2026-12-12, §13 п.3).
	BalanceVisibilityMembers BalanceVisibility = "members"
	// BalanceVisibilityOwnerStaff: only the wallet owner and staff holding
	// the economy permissions may see it.
	BalanceVisibilityOwnerStaff BalanceVisibility = "owner_staff"
)

// IsValid reports whether the value is one of the known visibility modes.
func (v BalanceVisibility) IsValid() bool {
	switch v {
	case BalanceVisibilityAll, BalanceVisibilityMembers, BalanceVisibilityOwnerStaff:
		return true
	}
	return false
}

// BalanceVisibilityValues returns every known mode, ready for select
// fields and validation.
func BalanceVisibilityValues() []string {
	return []string{
		string(BalanceVisibilityAll),
		string(BalanceVisibilityMembers),
		string(BalanceVisibilityOwnerStaff),
	}
}

// Reader describes the viewer of a projection: whether the request is
// authenticated, and whether the reader is the wallet owner or staff with
// economy rights. Built by the adapter from the AccessContext — the same
// snapshot shape profile_fields' reader uses, kept separate because the
// economy decision is a different question (whose wallet, not which role).
type Reader struct {
	Authenticated bool
	IsOwner       bool
	IsStaff       bool
}

// CanViewBalance applies the configured visibility to one reader.
// Unknown/empty modes degrade to the default (members), never to "all":
// a broken settings row must hide, not publish.
func CanViewBalance(mode BalanceVisibility, reader Reader) bool {
	switch mode {
	case BalanceVisibilityAll:
		return true
	case BalanceVisibilityOwnerStaff:
		return reader.IsOwner || reader.IsStaff
	default: // members and anything unrecognised
		return reader.Authenticated
	}
}

// InventoryVisibility mirrors BalanceVisibility for the inventory surface
// (§7: "видимость инвентаря настраивается"). Same three modes, same
// degrade-to-members rule.
type InventoryVisibility string

const (
	InventoryVisibilityAll        InventoryVisibility = "all"
	InventoryVisibilityMembers    InventoryVisibility = "members"
	InventoryVisibilityOwnerStaff InventoryVisibility = "owner_staff"
)

// IsValid reports whether the value is one of the known modes.
func (v InventoryVisibility) IsValid() bool {
	switch v {
	case InventoryVisibilityAll, InventoryVisibilityMembers, InventoryVisibilityOwnerStaff:
		return true
	}
	return false
}

// InventoryVisibilityValues returns every known mode.
func InventoryVisibilityValues() []string {
	return []string{
		string(InventoryVisibilityAll),
		string(InventoryVisibilityMembers),
		string(InventoryVisibilityOwnerStaff),
	}
}

// CanViewInventory applies the inventory visibility to one reader,
// with the same degrade-to-members rule as balances.
func CanViewInventory(mode InventoryVisibility, reader Reader) bool {
	switch mode {
	case InventoryVisibilityAll:
		return true
	case InventoryVisibilityOwnerStaff:
		return reader.IsOwner || reader.IsStaff
	default:
		return reader.Authenticated
	}
}

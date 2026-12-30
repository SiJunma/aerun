package auth

// AdminTabPermissions mirrors the top-level paths of ADMIN_NAV_GROUPS.
// Backups are the only role-only section, enforced by requireRoot.
var AdminTabPermissions = map[string][]Permission{
	"users":                     {PermApproveUsers, PermBanUsers, PermChangeRoles, PermDeleteUsers},
	"roles":                     {PermManageRoles},
	"profile-fields":            {PermManageProfileFields},
	"categories":                {PermManageCategories},
	"premoderation":             {PermModerateContent},
	"smiles":                    {PermManageForum, PermManageReactions},
	"designs-defaults":          {PermManageDesigns},
	"designs-custom":            {PermManageDesigns},
	"designs-builtin":           {PermManageDesigns},
	"designs-assets":            {PermManageDesigns},
	"settings":                  {PermManageForum, PermManageMassMailing},
	"push":                      {PermManageForum},
	"visits":                    {PermViewVisitsDashboard},
	"backups":                   nil,
	"audit":                     {PermViewAuditLog},
	"gamification-economy":      {PermManageEconomy, PermEconomyGrant},
	"gamification-shop":         {PermManageEconomy},
	"gamification-rules":        {PermManageEconomy},
	"gamification-rewards":      {PermManageEconomy},
	"gamification-inventory":    {PermManageEconomy},
	"gamification-achievements": {PermManageEconomy, PermEconomyGrant},
}

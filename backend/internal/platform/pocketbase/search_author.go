package pocketbase

// Author resolution for search (PLAN_SEARCH_PAGE_SPRINTS.md §1.4).
//
// The plan names `users.username` as an exact-match column; the live schema
// has no such column (identity is `nickname` + `nickname_normalized`), so
// resolution follows the schema: users by nickname (exact via the
// normalized key, substring via a bound LIKE on nickname), characters
// (masks) by name, and guest posts by guest_display_name. Soft-deleted
// accounts are excluded — a deleted author's posts are not a findable
// identity, matching the member board.
//
// The result is bound into the candidate query as an OR of three arms over
// the posts table (searchAuthorCondition), never interpolated.

import (
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

const maxSearchAuthorIDs = 200

// resolveAuthorIDs maps the free-text author filter onto concrete account
// ids, character ids and a LIKE pattern for guest posts. An empty author
// yields three empty results and no error. Exact mode compares the
// normalized nickname / lowered names; substring mode uses a bound LIKE
// with % and _ escaped, so a typed `%` can never widen the match.
func resolveAuthorIDs(app core.App, authorQuery string, exact bool) (userIDs, charIDs []string, guestPattern string, err error) {
	q := strings.TrimSpace(authorQuery)
	if q == "" {
		return nil, nil, "", nil
	}

	if exact {
		normalized := auth.NormalizeNickname(q)
		var users []*core.Record
		if normalized != "" {
			users, err = app.FindAllRecords(usersCollectionName,
				dbx.NewExp("nickname_normalized = {:n} AND (is_deleted = {:no} OR is_deleted IS NULL)",
					dbx.Params{"n": normalized, "no": false}))
			if err != nil {
				return nil, nil, "", err
			}
		}
		for _, u := range users {
			if !isUserDeleted(u) {
				userIDs = append(userIDs, u.Id)
			}
		}
		var chars []*core.Record
		chars, err = app.FindAllRecords(charactersCollectionName,
			dbx.NewExp("LOWER(name) = LOWER({:q})", dbx.Params{"q": q}))
		if err != nil {
			return nil, nil, "", err
		}
		for _, c := range chars {
			charIDs = append(charIDs, c.Id)
		}
		return userIDs, charIDs, escapeLikePattern(q), nil
	}

	pattern := escapeLikePattern(q)
	users, err := app.FindAllRecords(usersCollectionName,
		dbx.NewExp("nickname LIKE {:p} ESCAPE '\\' AND (is_deleted = {:no} OR is_deleted IS NULL)",
			dbx.Params{"p": pattern, "no": false}))
	if err != nil {
		return nil, nil, "", err
	}
	for _, u := range users {
		if !isUserDeleted(u) {
			userIDs = append(userIDs, u.Id)
		}
	}
	chars, err := app.FindAllRecords(charactersCollectionName,
		dbx.NewExp("name LIKE {:p} ESCAPE '\\'", dbx.Params{"p": pattern}))
	if err != nil {
		return nil, nil, "", err
	}
	for _, c := range chars {
		charIDs = append(charIDs, c.Id)
	}
	return userIDs, charIDs, pattern, nil
}

// escapeLikePattern wraps q as a contains-LIKE pattern with the LIKE
// metacharacters (%, _, \) escaped, for use with ESCAPE '\'.
func escapeLikePattern(q string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return "%" + r.Replace(q) + "%"
}

// searchAuthorCondition binds the resolved author ids into params and
// returns the SQL condition over the FTS candidate set (post_id is the
// join key into posts). An empty condition string means "author filter
// matched nobody" — the handler answers an empty page.
func searchAuthorCondition(params dbx.Params, userIDs, charIDs []string, guestPattern string) (string, error) {
	var arms []string
	if len(userIDs) > 0 {
		if len(userIDs) > maxSearchAuthorIDs {
			userIDs = userIDs[:maxSearchAuthorIDs]
		}
		ph := make([]string, 0, len(userIDs))
		for i, id := range userIDs {
			key := "au" + itoaPM(i)
			ph = append(ph, "{:"+key+"}")
			params[key] = id
		}
		arms = append(arms, "f.post_id IN (SELECT id FROM posts WHERE author_id IN ("+strings.Join(ph, ",")+"))")
	}
	if len(charIDs) > 0 {
		if len(charIDs) > maxSearchAuthorIDs {
			charIDs = charIDs[:maxSearchAuthorIDs]
		}
		ph := make([]string, 0, len(charIDs))
		for i, id := range charIDs {
			key := "ac" + itoaPM(i)
			ph = append(ph, "{:"+key+"}")
			params[key] = id
		}
		arms = append(arms, "f.post_id IN (SELECT id FROM posts WHERE author_character_id IN ("+strings.Join(ph, ",")+"))")
	}
	if guestPattern != "" {
		arms = append(arms, "f.post_id IN (SELECT id FROM posts WHERE guest_display_name LIKE {:guest_pat} ESCAPE '\\')")
		params["guest_pat"] = guestPattern
	}
	if len(arms) == 0 {
		return "", nil
	}
	return "(" + strings.Join(arms, " OR ") + ")", nil
}

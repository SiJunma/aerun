// Display label for a visit entry path, shared by the recent-visits table
// and the top-entry-paths ranked list: a topic shows its title, "/" shows
// the home label, anything else shows the raw path.
export function entryDisplayLabel(entryPath, entryTitle, homeLabel) {
  if (entryTitle) return entryTitle;
  if (entryPath === '/') return homeLabel;
  return entryPath || '/';
}

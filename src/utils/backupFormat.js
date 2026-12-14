// Formatting helpers for the admin backups section
// (PLAN_Admin_Backups.md phase 3). Kept out of the component so the
// tab file exports only its component (fast-refresh lint rule).

// Human size for a byte count (the server sends raw bytes; the plan
// wants human-readable weights in the list, §1.2).
export const formatBackupSize = (bytes) => {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = n;
  let unit = 'B';
  for (const u of units) {
    if (value < 1024) break;
    value /= 1024;
    unit = u;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${unit}`;
};

// Operator-timezone rendering (plan §1.2: the server speaks UTC ISO,
// the panel shows the operator's zone).
export const formatBackupDate = (iso, lang) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

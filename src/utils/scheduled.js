/**
 * Scheduled-post time helpers.
 *
 * The publication moment is stored and sent as a UTC instant (RFC3339), but
 * every surface the author reads or picks it on speaks the USER's own time:
 * the label («Scheduled for DD.MM.YYYY HH:MM»), the plate under the composer
 * and the date+time picker all use the browser timezone — never the forum
 * timezone, which governs forum ranges/timers only. Converting wall time in
 * an IANA zone to UTC needs the zone offset AT that wall time; Intl gives it
 * via formatToParts.
 */

/** The author's browser timezone (IANA name), UTC when unavailable. */
export const userTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

const partsInZone = (date, timeZone) => {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: timeZone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const out = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== 'literal') out[part.type] = part.value;
  }
  return out;
};

/** "DD.MM.YYYY HH:MM" for an instant, in the user's timezone. */
export const formatScheduledLabel = (iso, timeZone = userTimeZone()) => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    const p = partsInZone(date, timeZone);
    return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
};

/** Split an instant into the picker's date/time field values (user time). */
export const scheduledPickerValues = (iso, timeZone = userTimeZone()) => {
  const date = iso ? new Date(iso) : new Date(Date.now() + 60 * 60 * 1000);
  try {
    const p = partsInZone(date, timeZone);
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
  } catch {
    return { date: date.toISOString().slice(0, 10), time: date.toISOString().slice(11, 16) };
  }
};

/**
 * Convert picker wall time (user's timezone) to a UTC ISO instant.
 * Two-pass offset resolution: guess UTC = wall time, read the zone offset
 * at the guess, correct, and re-check once (DST edges settle on the second
 * pass for every real zone transition the picker can name).
 */
export const scheduledWallTimeToISO = (dateValue, timeValue, timeZone = userTimeZone()) => {
  if (!dateValue || !timeValue) return null;
  const [y, mo, d] = dateValue.split('-').map(Number);
  const [h, mi] = timeValue.split(':').map(Number);
  if ([y, mo, d, h, mi].some((n) => Number.isNaN(n))) return null;
  const wallAsUTC = Date.UTC(y, mo - 1, d, h, mi, 0);
  const offsetAt = (utcMs) => {
    const p = partsInZone(new Date(utcMs), timeZone);
    const zonedAsUTC = Date.UTC(
      Number(p.year), Number(p.month) - 1, Number(p.day),
      Number(p.hour), Number(p.minute), Number(p.second),
    );
    return zonedAsUTC - utcMs;
  };
  try {
    let utc = wallAsUTC - offsetAt(wallAsUTC);
    utc = wallAsUTC - offsetAt(utc);
    return new Date(utc).toISOString();
  } catch {
    return new Date(wallAsUTC).toISOString();
  }
};

/** Reason code -> dictionary key suffix (scheduled.reason_<code>). */
export const scheduledReasonKey = (code) => `scheduled.reason_${code || 'unknown'}`;

// Human timezone picker labels: offset numbers + city names, sorted
// by the offset in effect, IANA name kept for exactness.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatUtcOffset,
  timeZoneLabel,
  timeZoneOffsetMinutes,
  timeZoneOptions,
} from '../src/utils/timezones.js';

// Fixed winter date: Kyiv UTC+2, Toronto UTC−5, no DST ambiguity.
const WINTER = new Date('2026-01-15T12:00:00Z');

describe('timezone labels', () => {
  it('reads offsets from the platform', () => {
    assert.equal(timeZoneOffsetMinutes('UTC', WINTER), 0);
    assert.equal(timeZoneOffsetMinutes('Europe/Kyiv', WINTER), 120);
    assert.equal(timeZoneOffsetMinutes('America/Toronto', WINTER), -300);
    assert.equal(timeZoneOffsetMinutes('Asia/Kathmandu', WINTER), 345);
    assert.equal(timeZoneOffsetMinutes('No/Such_Zone', WINTER), null);
  });

  it('formats offsets with numbers', () => {
    assert.equal(formatUtcOffset(120), 'UTC+02:00');
    assert.equal(formatUtcOffset(-300), 'UTC−05:00');
    assert.equal(formatUtcOffset(345), 'UTC+05:45');
    assert.equal(formatUtcOffset(0), 'UTC+00:00');
  });

  it('labels with offset, city and IANA name', () => {
    assert.equal(timeZoneLabel('Europe/Kyiv', 'ru', WINTER), '(UTC+02:00) Киев (Europe/Kyiv)');
    assert.equal(timeZoneLabel('America/Toronto', 'ru', WINTER), '(UTC−05:00) Торонто (America/Toronto)');
    assert.equal(timeZoneLabel('Europe/Kyiv', 'en', WINTER), '(UTC+02:00) Kyiv (Europe/Kyiv)');
    assert.equal(timeZoneLabel('UTC', 'ru', WINTER), '(UTC+00:00) UTC');
  });

  it('groups options by offset, ascending', () => {
    const groups = timeZoneOptions('ru', 'Europe/Kyiv', WINTER);
    const labels = groups.map((g) => g.label);
    assert.match(labels[0], /^\(UTC−1[12]:00\)$/);
    assert.ok(labels.includes('(UTC+02:00)'));
    const kyivGroup = groups.find((g) => g.label === '(UTC+02:00)');
    assert.ok(kyivGroup.options.some((o) => o.value === 'Europe/Kyiv'));
    // Every option label starts with its offset, never a bare IANA path.
    for (const group of groups) {
      for (const option of group.options) {
        assert.match(option.label, /^\(UTC[+−]\d{2}:\d{2}\) /);
      }
    }
  });

  it('keeps a stored value the platform does not list', () => {
    const groups = timeZoneOptions('en', 'Custom/Zone', WINTER);
    assert.equal(groups[0].options[0].value, 'Custom/Zone');
  });
});

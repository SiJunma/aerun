import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isBuiltinThemeId,
  isCustomId,
  parseForceVersion,
  shouldForceGuest,
} from '../src/utils/designForce.js';

test('builtin theme ids are the three built-in keys only', () => {
  assert.equal(isBuiltinThemeId('dark'), true);
  assert.equal(isBuiltinThemeId('light'), true);
  assert.equal(isBuiltinThemeId('neutral'), true);
  assert.equal(isBuiltinThemeId('some-custom-id'), false);
  assert.equal(isBuiltinThemeId(''), false);
  assert.equal(isBuiltinThemeId(null), false);
  assert.equal(isBuiltinThemeId(undefined), false);
});

test('theme choice is a master toggle: only an explicit false restricts', () => {
  assert.equal(isThemeChoiceAllowed({ allowUserCustomDesign: false }), false);
  assert.equal(isThemeChoiceAllowed({ allowUserCustomDesign: true }), true);
  // Fail-open before the snapshot lands (flag absent — the boot literal,
  // gate bootstrap and older servers all read as "allowed").
  assert.equal(isThemeChoiceAllowed({}), true);
  assert.equal(isThemeChoiceAllowed({ allowUserCustomDesign: undefined }), true);
  assert.equal(isThemeChoiceAllowed(null), true);
  assert.equal(isThemeChoiceAllowed(undefined), true);
});

test('custom ids are non-empty ids that are not built-in', () => {
  assert.equal(isCustomId('some-custom-id'), true);
  assert.equal(isCustomId('dark'), false);
  assert.equal(isCustomId('light'), false);
  assert.equal(isCustomId('neutral'), false);
  assert.equal(isCustomId(''), false);
  assert.equal(isCustomId(null), false);
});

test('stored force version parses leniently, absent means 0', () => {
  assert.equal(parseForceVersion(null), 0);
  assert.equal(parseForceVersion(undefined), 0);
  assert.equal(parseForceVersion(''), 0);
  assert.equal(parseForceVersion('not-a-number'), 0);
  assert.equal(parseForceVersion('3'), 3);
  assert.equal(parseForceVersion(2), 2);
  assert.equal(parseForceVersion(2.9), 2);
  assert.equal(parseForceVersion(-1), 0);
});

test('force applies only when enabled and the stored version is older', () => {
  assert.equal(shouldForceGuest(0, true, 1), true);
  assert.equal(shouldForceGuest(null, true, 1), true);
  assert.equal(shouldForceGuest(undefined, true, 2), true);
  assert.equal(shouldForceGuest('1', true, 2), true);
  // A choice made after the force beats it until the next enable.
  assert.equal(shouldForceGuest(1, true, 1), false);
  assert.equal(shouldForceGuest(2, true, 1), false);
  // No force, no rewrite — whatever the versions say.
  assert.equal(shouldForceGuest(0, false, 1), false);
  assert.equal(shouldForceGuest(0, false, 0), false);
  // Enabling for the first time (version 0 -> 1) still forces old guests.
  assert.equal(shouldForceGuest(0, true, 0), false);
});

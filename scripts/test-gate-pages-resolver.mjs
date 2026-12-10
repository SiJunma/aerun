// Gate page config resolution (default layer + per-page overrides).
//
// Run: node --test scripts/test-gate-pages-resolver.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { resolveGatePageConfig } from '../src/utils/gatePages.js';

const SHARED_BG = '/api/files/col123/rec456/bg_shared.png';
const SHARED_SIDE = '/api/files/col123/rec456/side_shared.png';
const LOGIN_BG = '/api/files/col123/rec456/bg_login.png';

describe('resolveGatePageConfig', () => {
  it('empty config resolves to the built-in defaults', () => {
    const cfg = resolveGatePageConfig({}, 'login');
    assert.equal(cfg.imageUrl, '');
    assert.equal(cfg.backgroundUrl, '');
    assert.equal(cfg.layout, '');
    assert.equal(cfg.showProviders, true);
    assert.equal(resolveGatePageConfig(null, 'login').title, '');
  });

  it('inherits every unset field from the default page', () => {
    const cfg = resolveGatePageConfig({
      default: {
        backgroundUrl: SHARED_BG, imageUrl: SHARED_SIDE,
        layout: 'split', imagePosition: 'left',
        customCss: '.shared{}', title: 'Shared title',
      },
      login: {},
    }, 'login');
    assert.equal(cfg.backgroundUrl, SHARED_BG);
    assert.equal(cfg.imageUrl, SHARED_SIDE);
    assert.equal(cfg.layout, 'split');
    assert.equal(cfg.imagePosition, 'left');
    assert.equal(cfg.customCss, '.shared{}');
    assert.equal(cfg.title, 'Shared title');
  });

  it('page values override the default layer', () => {
    const cfg = resolveGatePageConfig({
      default: { backgroundUrl: SHARED_BG, customCss: '.shared{}' },
      login: { backgroundUrl: LOGIN_BG, customCss: '.login{}' },
    }, 'login');
    assert.equal(cfg.backgroundUrl, LOGIN_BG);
    assert.equal(cfg.customCss, '.login{}');
  });

  it('empty page strings inherit (they are "auto", not a value)', () => {
    const cfg = resolveGatePageConfig({
      default: { layout: 'split', imageUrl: SHARED_SIDE },
      login: { layout: '', imageUrl: '' },
    }, 'login');
    assert.equal(cfg.layout, 'split');
    assert.equal(cfg.imageUrl, SHARED_SIDE);
  });

  it('bool overrides: explicit false wins, absent inherits the default bool', () => {
    const all = {
      default: { showProviders: false, showRegisterLink: true },
      login: { showRegisterLink: false },
    };
    const login = resolveGatePageConfig(all, 'login');
    assert.equal(login.showProviders, false); // inherited false from default
    assert.equal(login.showRegisterLink, false); // own false wins over default true
    const pending = resolveGatePageConfig(all, 'pending');
    assert.equal(pending.showProviders, false);
    assert.equal(pending.showRegisterLink, true);
  });

  it('terms inherit only onto register (default layer terms never leak)', () => {
    const all = {
      default: { termsUrl: 'https://example.com/terms', termsHtml: '<p>T</p>' },
      register: {},
    };
    const register = resolveGatePageConfig(all, 'register');
    assert.equal(register.termsUrl, 'https://example.com/terms');
    assert.equal(register.termsHtml, '<p>T</p>');
    const login = resolveGatePageConfig(all, 'login');
    assert.equal(login.termsUrl, '');
    assert.equal(login.termsHtml, '');
  });

  it('register own terms beat default terms', () => {
    const cfg = resolveGatePageConfig({
      default: { termsUrl: 'https://example.com/shared' },
      register: { termsUrl: 'https://example.com/own' },
    }, 'register');
    assert.equal(cfg.termsUrl, 'https://example.com/own');
  });

  it('unknown page resolves to the default layer alone', () => {
    const cfg = resolveGatePageConfig({ default: { backgroundUrl: SHARED_BG } }, 'confirm');
    assert.equal(cfg.backgroundUrl, SHARED_BG);
  });
});

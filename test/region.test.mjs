/**
 * dsh-deveco-connect — regression tests.
 *
 * Runs without a DSH host: pure-logic checks on the host modules that carry the
 * region/real-name policy and the JWT import guard. Covers the P0 hints and
 * the P1 import-jwt validation so a future edit cannot silently regress them.
 *
 * Run: `node --test test/` or `npm test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MAINLAND_ONLY,
  REAL_NAME_REQUIRED,
  isEuropeanTimezone,
  buildRegion,
} from '../lib/region.mjs';

test('isEuropeanTimezone: IANA Europe/* ids are European', () => {
  assert.equal(isEuropeanTimezone('Europe/London'), true);
  assert.equal(isEuropeanTimezone('Europe/Paris'), true);
  assert.equal(isEuropeanTimezone('Europe/Berlin'), true);
});

test('isEuropeanTimezone: common abbreviations are European', () => {
  assert.equal(isEuropeanTimezone('CET'), true);
  assert.equal(isEuropeanTimezone('EET'), true);
  assert.equal(isEuropeanTimezone('WET'), true);
  assert.equal(isEuropeanTimezone('MSK'), true);
});

test('isEuropeanTimezone: non-European timezones are not', () => {
  assert.equal(isEuropeanTimezone('Asia/Shanghai'), false);
  assert.equal(isEuropeanTimezone('America/New_York'), false);
  assert.equal(isEuropeanTimezone('UTC'), false);
  assert.equal(isEuropeanTimezone(''), false);
  assert.equal(isEuropeanTimezone(null), false);
});

test('buildRegion: European timezone wins with the MAINLAND_ONLY hint', () => {
  const region = buildRegion({ timezone: 'Europe/London', realName: true });
  assert.equal(region.european, true);
  assert.equal(region.warning, MAINLAND_ONLY);
  assert.equal(region.realName, true);
});

test('buildRegion: unverified real name yields the REAL_NAME_REQUIRED hint', () => {
  const region = buildRegion({ timezone: 'Asia/Shanghai', realName: false });
  assert.equal(region.european, false);
  assert.equal(region.warning, REAL_NAME_REQUIRED);
  assert.equal(region.realName, false);
});

test('buildRegion: European timezone takes precedence over real-name hint', () => {
  const region = buildRegion({ timezone: 'Europe/Paris', realName: false });
  assert.equal(region.warning, MAINLAND_ONLY);
});

test('buildRegion: no warning when mainland timezone and real name verified', () => {
  const region = buildRegion({ timezone: 'Asia/Shanghai', realName: true });
  assert.equal(region.european, false);
  assert.equal(region.warning, null);
});

test('buildRegion: unknown realName (null) yields no hint', () => {
  const region = buildRegion({ timezone: 'Asia/Shanghai', realName: null });
  assert.equal(region.realName, null);
  assert.equal(region.warning, null);
});

test('buildRegion: defaults to the local timezone when none is supplied', () => {
  const region = buildRegion({ realName: true });
  assert.equal(typeof region.timezone, 'string');
  assert.equal(region.european, isEuropeanTimezone(region.timezone));
});

// ---------------------------------------------------------------------------
// JWT import guard (P1) — the /import-jwt route's body parsing
// ---------------------------------------------------------------------------
import { extractJwtToken } from '../lib/index.js';

test('extractJwtToken: a bare three-part JWT passes through', () => {
  assert.equal(extractJwtToken('aaa.bbb.ccc'), 'aaa.bbb.ccc');
});

test('extractJwtToken: JSON { jwt } object is unwrapped', () => {
  assert.equal(extractJwtToken('{"jwt":"aaa.bbb.ccc"}'), 'aaa.bbb.ccc');
});

test('extractJwtToken: surrounding whitespace is trimmed', () => {
  assert.equal(extractJwtToken('  aaa.bbb.ccc  \n'), 'aaa.bbb.ccc');
});

test('extractJwtToken: rejects a JWT without three parts', () => {
  assert.equal(extractJwtToken('only-one-part'), null);
  assert.equal(extractJwtToken('aaa.bbb'), null);
  assert.equal(extractJwtToken('aaa.bbb.ccc.ddd'), null);
});

test('extractJwtToken: rejects empty / missing input', () => {
  assert.equal(extractJwtToken(''), null);
  assert.equal(extractJwtToken(null), null);
  assert.equal(extractJwtToken(undefined), null);
});

test('extractJwtToken: a JSON object without a jwt field is not a token', () => {
  assert.equal(extractJwtToken('{"token":"aaa.bbb.ccc"}'), null);
});

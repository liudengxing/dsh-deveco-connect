/**
 * dsh-deveco-connect — host-side unit tests (no DSH host needed).
 *
 * Covers the pure helpers extracted from lib/proxy-manager.js and the
 * loopback gate in lib/index.js: auth state derivation, /v2/models
 * normalization, absolute-node resolution and the loopback check.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import {
  deriveAuthState,
  normalizeModelRows,
  resolveNodeExecutable,
} from '../lib/proxy-manager.js';
import { isLoopbackRequest } from '../lib/index.js';

// ---------------------------------------------------------------------------
// deriveAuthState
// ---------------------------------------------------------------------------

test('deriveAuthState: no jwt and proxy not logged in → logged_out', () => {
  assert.equal(deriveAuthState({ jwtFound: false, expMs: null, proxyLoggedIn: false }), 'logged_out');
});

test('deriveAuthState: jwt missing but proxy reports logged in → unknown', () => {
  assert.equal(deriveAuthState({ jwtFound: false, expMs: null, proxyLoggedIn: true }), 'unknown');
});

test('deriveAuthState: jwt expired → expired even if proxy still says logged in', () => {
  const now = 1_000_000;
  assert.equal(deriveAuthState({ jwtFound: true, expMs: now - 1, proxyLoggedIn: true, now }), 'expired');
});

test('deriveAuthState: jwt valid → valid regardless of proxy flag', () => {
  const now = 1_000_000;
  assert.equal(deriveAuthState({ jwtFound: true, expMs: now + 60_000, proxyLoggedIn: false, now }), 'valid');
  assert.equal(deriveAuthState({ jwtFound: true, expMs: now + 60_000, proxyLoggedIn: true, now }), 'valid');
});

test('deriveAuthState: jwt present without exp and proxy logged out → unknown', () => {
  assert.equal(deriveAuthState({ jwtFound: true, expMs: null, proxyLoggedIn: false }), 'unknown');
});

// ---------------------------------------------------------------------------
// normalizeModelRows
// ---------------------------------------------------------------------------

test('normalizeModelRows: old and new payload shapes both normalize', () => {
  const rows = normalizeModelRows({
    data: [
      { id: 'glm-old', object: 'model', context_length: 170000 },
      { id: 'glm-new', name: 'GLM New', context_length: 1048576, input_modalities: ['text', 'image'] },
    ],
  });
  assert.deepEqual(rows, [
    { id: 'glm-old', name: 'glm-old', contextWindow: 170000, inputModalities: ['text'] },
    { id: 'glm-new', name: 'GLM New', contextWindow: 1048576, inputModalities: ['text', 'image'] },
  ]);
});

test('normalizeModelRows: invalid rows are dropped and missing fields fall back', () => {
  const rows = normalizeModelRows({ data: [{ id: '' }, null, { name: 'no id' }, { id: 'ok', name: '' }] });
  assert.deepEqual(rows, [{ id: 'ok', name: 'ok', contextWindow: null, inputModalities: ['text'] }]);
});

test('normalizeModelRows: malformed payload yields an empty list', () => {
  assert.deepEqual(normalizeModelRows(null), []);
  assert.deepEqual(normalizeModelRows({}), []);
  assert.deepEqual(normalizeModelRows({ data: 'nope' }), []);
});

// ---------------------------------------------------------------------------
// resolveNodeExecutable
// ---------------------------------------------------------------------------

const WIN32 = path.win32;
const DSH_HOST = 'D:\\Apps\\DSH\\DeepSeek Harness.exe';
const BUNDLED = WIN32.join(
  'D:\\Apps\\DSH',
  'resources',
  'runtime',
  'primary-runtime',
  'dependencies',
  'node',
  'bin',
  'node.exe',
);

test('resolveNodeExecutable: explicit DEVECO_NODE_EXE wins', () => {
  const explicit = 'C:\\custom\\node.exe';
  const got = resolveNodeExecutable({
    env: { DEVECO_NODE_EXE: explicit, DSH_NODE_EXECUTABLE: DSH_HOST },
    execPath: DSH_HOST,
    exists: (p) => p === explicit || p === BUNDLED,
    pathImpl: WIN32,
  });
  assert.equal(got, explicit);
});

test('resolveNodeExecutable: finds the node bundled beside the DSH host exe', () => {
  const got = resolveNodeExecutable({
    env: { DSH_NODE_EXECUTABLE: DSH_HOST },
    execPath: DSH_HOST,
    exists: (p) => p === BUNDLED,
    pathImpl: WIN32,
  });
  assert.equal(got, BUNDLED);
});

test('resolveNodeExecutable: uses process.execPath when it is a node binary', () => {
  const nodeExe = 'C:\\nodejs\\node.exe';
  const got = resolveNodeExecutable({
    env: {},
    execPath: nodeExe,
    exists: (p) => p === nodeExe,
    pathImpl: WIN32,
  });
  assert.equal(got, nodeExe);
});

test('resolveNodeExecutable: falls back to the Electron host exe when no node.exe exists', () => {
  const got = resolveNodeExecutable({
    env: { DSH_NODE_EXECUTABLE: DSH_HOST },
    execPath: DSH_HOST,
    exists: (p) => p === DSH_HOST,
    pathImpl: WIN32,
  });
  assert.equal(got, DSH_HOST);
});

test('resolveNodeExecutable: returns null so the script can try PATH', () => {
  const got = resolveNodeExecutable({
    env: {},
    execPath: 'C:\\unknown\\tool.exe',
    exists: () => false,
    pathImpl: WIN32,
  });
  assert.equal(got, null);
});

// ---------------------------------------------------------------------------
// loopback gate
// ---------------------------------------------------------------------------

const req = (remoteAddress, host) => ({ socket: { remoteAddress }, headers: { host } });

test('isLoopbackRequest: loopback socket + loopback host passes', () => {
  assert.equal(isLoopbackRequest(req('127.0.0.1', '127.0.0.1:9383')), true);
  assert.equal(isLoopbackRequest(req('127.0.0.1', 'localhost:9383')), true);
  assert.equal(isLoopbackRequest(req('::1', '[::1]:9383')), true);
  assert.equal(isLoopbackRequest(req('::ffff:127.0.0.1', '127.0.0.1')), true);
});

test('isLoopbackRequest: non-loopback socket is rejected', () => {
  assert.equal(isLoopbackRequest(req('10.0.0.2', '127.0.0.1:9383')), false);
  assert.equal(isLoopbackRequest(req('', '127.0.0.1:9383')), false);
});

test('isLoopbackRequest: non-loopback Host header is rejected (DNS rebinding)', () => {
  assert.equal(isLoopbackRequest(req('127.0.0.1', 'evil.example')), false);
  assert.equal(isLoopbackRequest(req('127.0.0.1', '127.0.0.1.evil.example')), false);
  assert.equal(isLoopbackRequest(req('127.0.0.1', '')), false);
});

test('isLoopbackRequest: missing request is rejected', () => {
  assert.equal(isLoopbackRequest(null), false);
  assert.equal(isLoopbackRequest(undefined), false);
});

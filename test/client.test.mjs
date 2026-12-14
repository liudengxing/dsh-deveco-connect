/**
 * dsh-deveco-connect — client-side pure helper tests.
 *
 * Loads lib/client.js with a minimal window.__ModuleLoader__ stub and a
 * React stub, then exercises buildYmlSnippet through the module's __test hook.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

let captured = null;
globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      captured = definition;
    },
  },
};

await import('../lib/client.js');

const reactStub = { createElement: () => null };
const mod = captured.factory((id) => {
  if (id === 'react') return reactStub;
  throw new Error('unexpected require: ' + id);
});
const buildYmlSnippet = mod.__test.buildYmlSnippet;

test('client module exposes the settings page and test hook', () => {
  assert.equal(typeof mod.apply, 'function');
  assert.equal(typeof buildYmlSnippet, 'function');
});

test('buildYmlSnippet uses the provider id from status and the live models', () => {
  const snippet = buildYmlSnippet(
    [{ id: 'glm-5', name: 'GLM 5', contextWindow: 170000, inputModalities: ['text', 'image'] }],
    'http://127.0.0.1:17128/v2',
    'my-provider',
  );
  assert.match(snippet, /^      my-provider:$/m);
  assert.doesNotMatch(snippet, /^      deveco:$/m);
  assert.match(snippet, /authorization: Bearer deveco-local/);
  assert.match(snippet, /baseURL: http:\/\/127\.0\.0\.1:17128\/v2/);
  assert.match(snippet, /- id: glm-5/);
  assert.match(snippet, /name: "GLM 5"/);
  assert.match(snippet, /contextWindow: 170000/);
  assert.match(snippet, /input: \['text', 'image'\]/);
});

test('buildYmlSnippet filters out modalities DSH does not accept (e.g. video)', () => {
  const snippet = buildYmlSnippet(
    [{ id: 'm1', inputModalities: ['text', 'image', 'video'] }],
    null,
    'deveco',
  );
  assert.match(snippet, /input: \['text', 'image'\]/);
  assert.doesNotMatch(snippet, /video/);
});

test('buildYmlSnippet falls back to defaults when optional args are missing', () => {
  const snippet = buildYmlSnippet([{ id: 'm1' }], null, null);
  assert.match(snippet, /^      deveco:$/m);
  assert.match(snippet, /baseURL: http:\/\/127\.0\.0\.1:17128\/v2/);
  assert.match(snippet, /- id: m1/);
  assert.match(snippet, /input: \['text'\]/);
  assert.doesNotMatch(snippet, /contextWindow/);
});

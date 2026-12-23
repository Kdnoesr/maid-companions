// No-DOM contracts against the shipped client and host entry.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const client = fs.readFileSync(path.join(root, 'lib', 'client.js'), 'utf8');

function loadClient() {
  let registration;
  const browser = vm.createContext({ window: { __ModuleLoader__: { load(entry) { registration = entry; } } } });
  new vm.Script(client, { filename: 'lib/client.js' }).runInContext(browser);
  assert.equal(Object.getPrototypeOf(registration), vm.runInContext('Object.prototype', browser));
  return registration;
}

test('package declares the host and client entry points', () => {
  assert.equal(manifest.main, './lib/index.js');
  assert.equal(manifest.exports['.'], './lib/index.js');
  assert.equal(manifest.exports['./client'], './lib/client.js');
  assert.equal(manifest.dsh.client.platform, 'web');
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-runtime'));
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-slots'));
});

test('factory has no DOM/React requirement until invoked', () => {
  const entry = loadClient();
  assert.equal(entry.id, manifest.name);
  assert.equal(entry.id, '@kdnoesr/maid-companions');
  assert.equal(typeof entry.factory, 'function');
  const requested = [];
  const first = entry.factory(name => { requested.push(name); return null; });
  const second = entry.factory(name => { requested.push(name); return null; });
  assert.deepEqual(requested, ['react', 'react'], 'each factory call resolves React once');
  assert.notEqual(first, second);
  assert.deepEqual(Array.from(first.inject), ['slots']);
  assert.equal(typeof first.apply, 'function');
  assert.equal(first.apply.length, 1);
  assert.equal(typeof second.apply, 'function');
});

test('host entry loads and exports its active entry point', async () => {
  const host = await import(pathToFileURL(path.join(root, manifest.main)).href);
  assert.equal(host.name, manifest.name);
  assert.equal(typeof host.apply, 'function');
  assert.equal(host.apply.length, 0);
});

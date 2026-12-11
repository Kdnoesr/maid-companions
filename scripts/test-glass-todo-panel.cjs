const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../lib/client.js'), 'utf8');

test('expanded TodoPanel is classified as a floating surface, not a page dialog', () => {
  const start = source.indexOf('const surfaceKind =');
  const end = source.indexOf('const floatTint =', start);
  const classify = vm.runInNewContext(source.slice(start, end) + ' surfaceKind;');
  assert.equal(classify({
    hasAttribute: () => false,
    getAttribute: name => name === 'data-testid' ? 'todo-panel' : null,
    matches: selector => selector.includes("[data-testid='todo-panel']"),
    parentElement: null,
  }), 'float');
});

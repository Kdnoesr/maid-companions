const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// Installed DSH renders a HoverCard div inside a portal span. Only the card
// with the workspace session's hoverContent child should receive glass.
const selector = "div[style*=\"--dsh-hover-preview-fade\"]:has(> div[class$=\"_hoverContent\"])";
test('workspace session hover card is registered as a floating glass surface', () => {
  const source = fs.readFileSync(path.join(__dirname, '../lib/client.js'), 'utf8');
  const start = source.indexOf('const LIQUID_SELECTOR =');
  const end = source.indexOf('.join(",");', start) + '.join(",");'.length;
  assert.ok(start >= 0 && end > start);
  const selectors = vm.runInNewContext(source.slice(start, end) + ' LIQUID_SELECTOR;');
  assert.ok(selectors.includes(selector), 'session hover card shell is missing from glass targets');
  const kindStart = source.indexOf('const surfaceKind =');
  const kindEnd = source.indexOf('const floatTint =', kindStart);
  const classify = vm.runInNewContext(source.slice(kindStart, kindEnd) + ' surfaceKind;');
  assert.equal(classify({ hasAttribute: () => false, getAttribute: () => null, matches: s => s === selector }), 'float');
  assert.equal(classify({ hasAttribute: () => false, getAttribute: () => null, matches: () => false }), 'auto');
});

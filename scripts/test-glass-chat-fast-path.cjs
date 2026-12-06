const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// 长对话卡顿回归：聊天区内的结构变化必须走增量快路径，
// 不能每次流式输出都全量扫描 LIQUID_SELECTOR（7k 元素 2.3ms / 37k 元素 16ms）。
const source = fs.readFileSync(path.join(process.env.MC_COMPARE_ROOT || path.join(__dirname, '..'), 'lib/client.js'), 'utf8');
const start = source.indexOf('const insideChat =');
const end = source.indexOf('\t\t\treturn {', start);
assert.ok(start >= 0 && end > start, 'chat fast-path block found in runtime client.js');

const CHAT = "[data-chat-flow]";
const GLASS = "[role='menu'],[data-composer-card]";
const cmds = {mount: 0, bubbles: [], pruned: 0, unmounted: []};
const instances = new Map();
function run(records) {
  const refresh = vm.runInNewContext(source.slice(start, end) + '\nrefresh;', {
    ro: {}, CHAT_SELECTOR: CHAT, LIQUID_SELECTOR: GLASS, instances, liveBubbles: new Set(),
    mountNew() { cmds.mount++; },
    discoverBubbles(roots, changed) { cmds.bubbles.push(Array.from(roots)); cmds.changed = Array.from(changed); },
    pruneDeadInstances() { cmds.pruned++; },
    unmount(el) { cmds.unmounted.push(el); instances.delete(el); },
  });
  refresh(records);
  return refresh;
}
function reset() { cmds.mount = 0; cmds.bubbles = []; cmds.pruned = 0; cmds.unmounted = []; }
function el(tag = 'div', attrs = [], children = []) {
  return {
    nodeType: 1, tagName: tag, parentElement: null,
    attrs: new Set(attrs), children,
    isConnected: true,
    closest(sel) { return this.attrs.has('chat') && sel === CHAT ? {} : null; },
    matches(sel) { return this.attrs.has('glass') && sel === GLASS; },
    querySelector(sel) { return children.some(c => c.matches(sel) || c.querySelector(sel)) ? {} : null; },
  };
}
function chatNode() { const n = el(); n.attrs.add('chat'); return n; }
function record(target, added = [], type = 'childList') { return {type, target, addedNodes: added, removedNodes: []}; }

test('streaming element inserts inside chat skip the full glass scan', () => {
  reset();
  const paragraph = el();
  const dead = {isConnected: false};
  instances.set(dead, {});
  run([record(chatNode(), [paragraph])]);
  assert.equal(cmds.mount, 0, 'must not run collectTargets/mountNew for plain chat nodes');
  assert.equal(cmds.bubbles.length, 1);
  assert.equal(cmds.bubbles[0].length, 1);
  assert.equal(cmds.bubbles[0][0], paragraph);
  assert.deepEqual(cmds.unmounted, [dead], 'stale instances are still reaped');
});

test('attribute churn inside chat also takes the fast path', () => {
  reset();
  run([record(chatNode(), [], 'attributes')]);
  assert.equal(cmds.mount, 0);
  assert.equal(cmds.bubbles.length, 1);
  assert.equal(cmds.bubbles[0].length, 0);
});

test('bubble marker changes and removed subtrees are forwarded locally', () => {
  reset();
  const node = chatNode(), subtree = el();
  run([{...record(node, [], 'attributes'), attributeName: 'data-message-bubble'},
    {...record(node), removedNodes: [subtree]}]);
  assert.equal(cmds.mount, 0);
  assert.deepEqual(cmds.bubbles[0], [subtree]);
  assert.deepEqual(cmds.changed, [node]);
});

test('removing the chat-flow marker reconciles all targets', () => {
  reset();
  run([{...record(chatNode(), [], 'attributes'), attributeName: 'data-chat-flow'}]);
  assert.equal(cmds.mount, 1);
});

test('chat mutations that could introduce a glass surface fall back to full refresh', () => {
  reset();
  const menu = el('div', ['glass']);
  run([record(chatNode(), [menu])]);
  assert.equal(cmds.mount, 1, 'new [role=menu] inside chat must be mounted');
});

test('mounted surfaces losing a role or direct-child marker still reconcile', () => {
  const surface = chatNode();
  const marker = el();
  marker.parentElement = surface;
  for (const change of [
    {...record(surface, [], 'attributes'), attributeName: 'role'},
    {...record(surface), removedNodes: [marker]},
    {...record(Object.assign(marker, {closest: () => surface}), [], 'attributes'), attributeName: 'class'},
  ]) {
    reset();
    instances.set(surface, {});
    try { run([change]); assert.equal(cmds.mount, 1); }
    finally { instances.delete(surface); }
  }
});

test('non-chat mutations keep the original full refresh path', () => {
  reset();
  const outside = el();
  run([record(outside, [el()])]);
  assert.equal(cmds.mount, 1);
  assert.equal(cmds.bubbles.length, 0);
});

test('no records (legacy call) still rebuilds the target set', () => {
  reset();
  run();
  assert.equal(cmds.mount, 1);
});

test('incremental bubble discovery never scans the whole document', () => {
  const aStart = source.indexOf('const observeBubble =');
  const aEnd = source.indexOf('const onBubbleIntersection', aStart);
  assert.ok(aStart >= 0 && aEnd > aStart);
  let scanned = 0, observed = [];
  const observedBubbles = new Set();
  const liveBubbles = new Set();
  const bubbleSelector = CHAT + " [data-message-bubble]";
  const doc = {
    querySelectorAll() { scanned++; return []; },
  };
  const api = vm.runInNewContext(source.slice(aStart, aEnd) + '\n({discoverBubbles});', {
    document: doc, bubbleObserver: { observe(el) { observed.push(el); }, unobserve() {} },
    observedBubbles, liveBubbles, bubbleSelector, unmount() {},
  });
  const bubble = {
    nodeType: 1, isConnected: true,
    matches: sel => sel === bubbleSelector,
    querySelectorAll: () => [],
  };
  const wrapper = {
    nodeType: 1, isConnected: true,
    matches: () => false,
    querySelectorAll: () => [bubble],
  };
  api.discoverBubbles([wrapper]);
  assert.equal(scanned, 0, 'incremental path must not call document.querySelectorAll');
  assert.equal(observed.length, 1);
  assert.ok(observedBubbles.has(bubble));
  api.discoverBubbles();
  assert.equal(scanned, 1, 'full path keeps working for install/theme changes');
});

test('incremental discovery cleans detached descendants and preserves in-chat moves', () => {
  const start = source.indexOf('const observeBubble =');
  const end = source.indexOf('const onBubbleIntersection', start);
  const detached = {isConnected: false};
  const moved = {isConnected: true, matches: () => true};
  const addedMarker = {isConnected: true, matches: () => true};
  const oldMarker = {isConnected: true, matches: () => false};
  const observedBubbles = new Set([detached, moved, oldMarker]);
  const liveBubbles = new Set(observedBubbles);
  const unmounted = [];
  const discover = vm.runInNewContext(source.slice(start, end) + '\ndiscoverBubbles;', {
    observedBubbles, liveBubbles, bubbleSelector: '[data-message-bubble]',
    bubbleObserver: {observe() {}, unobserve() {}}, unmount: node => unmounted.push(node),
  });
  discover([{isConnected: false, querySelectorAll: () => [detached, moved]}], [addedMarker, oldMarker]);
  assert.deepEqual([...observedBubbles], [moved, addedMarker]);
  assert.deepEqual(unmounted, [detached, oldMarker]);
});

test('streaming inserts do not revisit previously observed bubbles', () => {
  const start = source.indexOf('const observeBubble =');
  const end = source.indexOf('const onBubbleIntersection', start);
  let checks = 0;
  const observedBubbles = new Set(Array.from({length: 10000}, () => ({
    isConnected: true, matches() { checks++; return true; },
  })));
  const discover = vm.runInNewContext(source.slice(start, end) + '\ndiscoverBubbles;', {
    observedBubbles, liveBubbles: new Set(), bubbleSelector: '[data-message-bubble]',
    bubbleObserver: {observe() {}, unobserve() {}},
  });
  for (let i = 0; i < 100; i++) {
    discover([{nodeType: 1, isConnected: true, matches() { return false; }, querySelectorAll() { return []; }}]);
  }
  assert.equal(checks, 0, 'unrelated historical bubbles must not be checked');
});

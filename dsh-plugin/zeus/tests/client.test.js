import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8');
const ids = ['metis-academic', 'ares-workbench', 'designcraft', 'dayan', 'mercury', 'hongdu-menxue'];

// Controlled service doubles isolate lifecycle failure cases. Actual DSH/React
// behavior is tested separately by npm run test:host; these are not business UIs.
function harness({ hidden = [], compatible = true, mainDeclared = true } = {}) {
  let plugin;
  const styles = new Set();
  const document = {
    createElement: () => ({ dataset: {}, remove() { styles.delete(this); } }),
    head: { append: value => styles.add(value) },
  };
  vm.runInNewContext(source, { document, window: { __ModuleLoader__: { load(definition) {
    assert.equal(definition.id, 'zeus');
    plugin = definition.factory(name => { assert.equal(name, 'react'); return { createElement() {} }; });
  } } } });
  let unpinned = [...hidden], activePanelId = null;
  const mutations = [];
  const binding = {
    hooks: { entryPins: { getSnapshot: () => unpinned } },
    setPinned(id, pinned) {
      mutations.push([id, pinned]);
      if (pinned) unpinned = unpinned.filter(value => value !== id);
      else if (!unpinned.includes(id)) unpinned = [...unpinned, id];
    },
  };
  const entries = new Map([
    ['sidebar', [{ options: {}, inject: () => compatible ? binding : {} }]],
    ['main', ids.map(key => ({ options: { key } }))],
    ['sidebar.panellist', [...ids, 'plugins', 'schedules'].map(id => ({ options: { id } }))],
  ]);
  const subscribers = new Map(), effects = [], injections = new Map();
  const emit = name => { for (const fn of [...(subscribers.get(name) || [])]) fn(); };
  const slots = {
    entriesOfSlot: name => entries.get(name) || [],
    getVersion: () => 0,
    subscribe(name, fn) {
      if (!subscribers.has(name)) subscribers.set(name, new Set());
      subscribers.get(name).add(fn);
      return () => subscribers.get(name).delete(fn);
    },
    register(options, component) {
      const entry = { options, component };
      entries.get(options.name).push(entry);
      emit(options.name);
      return () => { entries.set(options.name, entries.get(options.name).filter(value => value !== entry)); emit(options.name); };
    },
    inject(name, fn) {
      const injection = { start: fn, off: name === 'main' && !mainDeclared ? undefined : fn() };
      injections.set(name, injection);
      effects.push(() => injection.off?.());
    },
  };
  const ctx = {
    slots,
    locale: { register: () => () => {} },
    effect(fn) { const off = fn(); effects.push(off); },
    layout: { selectPanel: id => { activePanelId = id; }, panelInfo: { getSnapshot: () => ({ activePanelId }) } },
  };
  plugin.apply(ctx);
  return {
    slots, ctx, styles, mutations, entries, emit, injections, binding,
    get unpinned() { return unpinned; },
    dispose() { for (const off of effects.reverse()) off?.(); },
  };
}

test('collects exactly the six entries without unregistering business panels; restores original pins', () => {
  const host = harness({ hidden: ['mercury', 'other-private'] });
  assert.deepEqual(new Set(host.unpinned), new Set([...ids, 'other-private']));
  assert.equal(host.slots.entriesOfSlot('main').length, 7);
  assert.equal(host.slots.entriesOfSlot('sidebar.panellist').length, 9);
  assert.equal(host.styles.size, 1);
  host.dispose();
  assert.deepEqual(new Set(host.unpinned), new Set(['mercury', 'other-private']));
  assert.equal(host.slots.entriesOfSlot('main').length, 6);
  assert.equal(host.slots.entriesOfSlot('sidebar.panellist').length, 8);
  assert.equal(host.styles.size, 0);
  assert(host.mutations.every(([id]) => ids.includes(id)));
});

test('unloading Zeus keeps an active business panel; clears selection only if Zeus itself is active', () => {
  for (const selected of ['zeus', 'metis-academic']) {
    const host = harness();
    host.ctx.layout.selectPanel(selected);
    host.dispose();
    assert.equal(host.ctx.layout.panelInfo.getSnapshot().activePanelId, selected === 'zeus' ? null : selected);
  }
});

test('unsupported sidebar keeps all original entries reachable', () => {
  const host = harness({ compatible: false, hidden: ['schedules'] });
  assert.deepEqual(host.unpinned, ['schedules']);
  assert.equal(host.mutations.length, 0);
  assert(host.slots.entriesOfSlot('main').some(entry => entry.options.key === 'zeus'));
  host.dispose();
});

test('does not hide original entries until the Zeus main panel is registered', () => {
  const host = harness({ mainDeclared: false });
  assert.deepEqual(host.unpinned, []);
  const main = host.injections.get('main');
  main.off = main.start();
  assert.deepEqual(new Set(host.unpinned), new Set(ids));
  host.dispose();
  assert.deepEqual(host.unpinned, []);
});

test('Zeus panel crash or removal immediately restores original navigation', () => {
  const host = harness();
  const original = host.entries.get('main');
  host.entries.set('main', original.filter(entry => entry.options.key !== 'zeus'));
  host.emit('main');
  assert.deepEqual(host.unpinned, []);
  host.entries.set('main', original);
  host.emit('main');
  assert.deepEqual(new Set(host.unpinned), new Set(ids));
  host.dispose();
});

test('lost Zeus sidebar entry restores originals even while its main panel remains registered', () => {
  const host = harness();
  host.entries.set('sidebar.panellist', host.entries.get('sidebar.panellist').filter(entry => entry.options.id !== 'zeus'));
  host.emit('sidebar.panellist');
  assert.deepEqual(host.unpinned, []);
  host.dispose();
});

test('sidebar declaration reload releases old pins and collects with the new pin store', () => {
  const host = harness({ hidden: ['mercury'] });
  const injection = host.injections.get('sidebar.panellist');
  injection.off();
  assert.deepEqual(host.unpinned, ['mercury']);
  let nextPins = ['schedules'];
  host.entries.set('sidebar', [{ options: {}, inject: () => ({
    hooks: { entryPins: { getSnapshot: () => nextPins } },
    setPinned(id, pinned) { nextPins = pinned ? nextPins.filter(value => value !== id) : [...new Set([...nextPins, id])]; },
  }) }]);
  injection.off = injection.start();
  assert.deepEqual(new Set(nextPins), new Set(['schedules', ...ids]));
  host.dispose();
  assert.deepEqual(nextPins, ['schedules']);
});

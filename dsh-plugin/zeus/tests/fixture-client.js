/* TEST ONLY. These deliberately labelled panels exercise native navigation;
   they do not implement or impersonate the six plugins' business features. */
window.__ModuleLoader__.load({ id: 'zeus-navigation-fixture', factory(require) {
  const React = require('react'), zeus = require('zeus');
  const tools = [
    ['metis-academic', 'METIS'], ['ares-workbench', 'ARES'], ['designcraft', 'URANIA'],
    ['dayan', '大衍'], ['mercury', 'Mercury'], ['hongdu-menxue', 'Coeus'], ['unrelated', '独立插件'],
  ];
  return { inject: ['slots', 'layout'], apply(ctx) {
    const main = new Map(), nav = new Map();
    function add(id) {
      const label = tools.find(row => row[0] === id)?.[1];
      if (!label) throw new Error('Unknown test target');
      if (!main.has(id)) main.set(id, ctx.slots.register({ name: 'main', key: id }, () => React.createElement('h1', { 'data-test-target': id }, '[测试入口] ' + label)));
      if (!nav.has(id)) nav.set(id, ctx.slots.register({ name: 'sidebar.panellist', id, label, order: 8 }, () => React.createElement('span', null, label[0])));
    }
    function remove(id) { main.get(id)?.(); main.delete(id); nav.get(id)?.(); nav.delete(id); }
    ctx.slots.inject('main', () => ctx.slots.inject('sidebar.panellist', () => {
      for (const [id] of tools) add(id);
      const original = ctx.slots.entriesOfSlot('main').filter(entry => tools.some(([id]) => entry.options.key === id));
      window.__zeusHostTest = {
        add, remove,
        read() {
          const binding = ctx.slots.entriesOfSlot('sidebar')[0].inject();
          return {
            unpinned: binding.hooks.entryPins.getSnapshot(),
            active: ctx.layout.panelInfo.getSnapshot().activePanelId,
            originalPanelsIntact: original.every(entry => ctx.slots.entriesOfSlot('main').includes(entry)),
            mainKeys: ctx.slots.entriesOfSlot('main').map(entry => entry.options.key),
          };
        },
        pin(id, pinned) { ctx.slots.entriesOfSlot('sidebar')[0].inject().setPinned(id, pinned); },
        toggleSidebar() { ctx.layout.toggleSidebar(); },
        setTheme(id) { ctx.get('theme').setTheme(id); },
        async disableZeus() {
          const runtime = ctx.registry.get(zeus);
          if (!runtime) throw new Error('Real Zeus runtime is not registered');
          await Promise.all([...runtime.fibers].map(fiber => fiber.dispose()));
        },
        async enableZeus() { await ctx.plugin(zeus); },
      };
      return () => { delete window.__zeusHostTest; for (const [id] of tools) remove(id); };
    }));
  } };
} });

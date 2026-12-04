/* Zeus only collects navigation. All six business panels remain owned by their plugins. */
window.__ModuleLoader__.load({
  id: 'zeus',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const ID = 'zeus';
    const TOOLS = [
      { id: 'metis-academic', name: 'METIS', subtitle: '科研与论文', icon: 'research', color: '#a3cbff' },
      { id: 'ares-workbench', name: 'ARES', subtitle: '竞赛作品工坊', icon: 'create', color: '#f2b5ca' },
      { id: 'designcraft', name: 'URANIA', subtitle: '视觉设计与创作', icon: 'design', color: '#c2b4ff' },
      { id: 'dayan', name: '大衍', subtitle: '社会模拟与仿真', icon: 'simulate', color: '#94e8da' },
      { id: 'mercury', name: 'Mercury', subtitle: '新闻与知识信息流', icon: 'discover', color: '#a5deff' },
      { id: 'hongdu-menxue', name: 'Coeus', subtitle: '研究与数学建模', icon: 'model', color: '#e8d2a3' },
    ];

    const CSS = `
.zeus-page{position:relative;isolation:isolate;container:zeus / inline-size;height:100%;box-sizing:border-box;overflow:auto;color:#f1f5ff;background:#080e20;font-family:var(--dsw-font-family,system-ui,-apple-system,'Segoe UI','Microsoft YaHei',sans-serif);color-scheme:dark}
.zeus-page *{box-sizing:border-box}
.zeus-ambience{position:absolute;inset:0;min-height:100%;overflow:hidden;pointer-events:none;z-index:-1;background:radial-gradient(ellipse at 82% 10%,#3e4a8a36,transparent 54%),radial-gradient(ellipse at 8% 90%,#124a696b,transparent 56%),linear-gradient(145deg,#101a30,#0b1026 54%,#12192f)}
.zeus-ambience:before{content:'';position:absolute;width:900px;height:650px;max-width:110%;top:3%;left:18%;border-radius:50%;background:radial-gradient(ellipse,#7395e31a,transparent 68%);transform:rotate(-25deg)}
.zeus-ambience:after{content:'';position:absolute;width:130%;height:500px;left:-10%;top:42%;border-radius:50%;border-top:1px solid #9ee0ff13;box-shadow:0 -35px 100px #70cfff06,0 -1px 30px #b7d8ff08;transform:rotate(-15deg)}
.zeus-inner{position:relative;width:100%;max-width:1320px;min-height:100%;margin:auto;padding:28px clamp(24px,4.4cqw,64px) 28px;display:flex;flex-direction:column}
.zeus-topbar{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:44px}
.zeus-brand{display:flex;align-items:center;gap:11px}
.zeus-brand-icon{display:grid;place-items:center;width:34px;height:34px;border:1px solid #d9eaff30;border-radius:11px;background:linear-gradient(145deg,#e7efff25,#cbd7ff06);box-shadow:inset 0 1px 0 #ffffff28,0 4px 16px #0002;color:#e0edff}
.zeus-wordmark{font-size:13px;font-weight:650;letter-spacing:.22em}
.zeus-brand-caption{font-size:9px;font-weight:400;color:#8799b8;letter-spacing:.18em;display:block;margin-top:4px}
.zeus-status{display:flex;align-items:center;gap:8px;padding:8px 13px;border:1px solid #d5e4ff18;border-radius:20px;font-size:11px;letter-spacing:.02em;color:#c0cde2;background:#c0d8ff06;white-space:nowrap}
.zeus-status-dot{width:5px;height:5px;border-radius:50%;background:#a9e3db;box-shadow:0 0 9px #8de7dc55;flex:none}
.zeus-status[data-ready='false'] .zeus-status-dot{background:#97a3ba;box-shadow:none}
.zeus-hero{position:relative;display:grid;grid-template-columns:1fr 340px;align-items:center;min-height:330px;padding:28px 18px 22px}
.zeus-eyebrow{margin:0 0 15px;font-size:10px;font-weight:500;letter-spacing:.28em;color:#9cadcd}
.zeus-heading{margin:0 0 18px;font-size:clamp(58px,7cqw,88px);font-weight:500;letter-spacing:-.045em;line-height:1.05;background:linear-gradient(135deg,#fff 8%,#e0ebff 48%,#a4b7e2 100%);background-clip:text;-webkit-text-fill-color:transparent}
.zeus-subtitle{margin:0;color:#c2cce2;font-size:16px;letter-spacing:.1em;line-height:1.8}
.zeus-hero-note{display:flex;align-items:center;gap:12px;color:#91a3c1;font-size:11px;letter-spacing:.12em;margin:19px 0 0}
.zeus-hero-note i{width:3px;height:3px;background:#8ba7cb;border-radius:50%}
.zeus-orbit{position:relative;width:320px;height:280px;display:grid;place-items:center;pointer-events:none}
.zeus-orbit:before{content:'';position:absolute;inset:12px;background:radial-gradient(ellipse,#bad4ff20,transparent 64%);filter:blur(8px)}
.zeus-orbit-halo{position:absolute;width:275px;height:125px;border:1px solid #badcff38;border-radius:50%;transform:rotate(-26deg);box-shadow:0 0 22px #a3c4ff0a,inset 0 0 22px #a3c4ff0a}
.zeus-orbit-halo:before{content:'';position:absolute;right:20px;top:12px;width:5px;height:5px;border-radius:50%;background:#d6eaff;box-shadow:0 0 16px #c5ddffcc}
.zeus-orbit-halo.second{width:255px;height:113px;transform:rotate(35deg);border-color:#a7b7ff21}
.zeus-orbit-halo.second:before{right:auto;left:22px;top:82px;width:3px;height:3px;box-shadow:0 0 10px #dbddff99}
.zeus-core{position:relative;width:126px;height:146px;display:grid;place-items:center;animation:zeus-levitate 9s ease-in-out infinite}
.zeus-core-pane{position:absolute;inset:10px 0;border:1px solid #d6e9ff70;border-radius:32px;background:linear-gradient(135deg,#e2f1ff40,#99baf81a 47%,#899bf415);box-shadow:inset 0 1px 2px #fff5,inset 0 -8px 20px #b4c6ff0b,0 20px 45px #02091566;backdrop-filter:blur(12px);transform:rotate(-12deg) skewY(3deg)}
.zeus-core-pane.back{inset:0 6px 22px -6px;transform:translate(-12px,-6px) rotate(13deg);background:linear-gradient(155deg,#d0ddff17,#88c8ff03);border-color:#b3cfff2e;box-shadow:none}
.zeus-core-mark{position:relative;display:grid;place-items:center;color:#eef7ff;filter:drop-shadow(0 0 16px #c4deff88);transform:rotate(-8deg)}
.zeus-orbit-shadow{position:absolute;bottom:21px;width:140px;height:15px;border-radius:50%;background:#91b7f513;filter:blur(12px)}
.zeus-launchpad{position:relative;border:1px solid #d0dfff30;border-radius:30px;background:linear-gradient(135deg,#d8e8ff12,#d8e5ff08 45%,#8eabeb12);box-shadow:inset 0 1px 0 #ffffff20,inset 0 -1px 0 #fff08,0 24px 70px #02071344;backdrop-filter:blur(28px);-webkit-backdrop-filter:blur(28px);animation:zeus-arrive .65s cubic-bezier(.2,.7,.2,1) both}
.zeus-launchpad:before{content:'';position:absolute;pointer-events:none;inset:-1px 17% auto;height:1px;background:linear-gradient(90deg,transparent,#e2eeff80,transparent)}
.zeus-panelbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:23px 28px 20px;border-bottom:1px solid #dce7ff0d}
.zeus-panel-title{display:flex;align-items:center;gap:9px;font-size:13px;font-weight:500;letter-spacing:.05em;color:#e9effe}
.zeus-panel-title svg{color:#a8b9d4}
.zeus-panel-caption{font-size:10px;letter-spacing:.15em;color:#91a5c5}
.zeus-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;padding:27px 18px 22px}
.zeus-card{position:relative;display:flex;flex-direction:column;align-items:center;min-width:0;min-height:198px;padding:15px 3px 12px;border:1px solid transparent;border-radius:22px;text-align:center;color:#edf3ff;background:transparent;font:inherit;cursor:pointer;transition:background .24s,border-color .24s,box-shadow .24s}
.zeus-card:not(:disabled):hover,.zeus-card:focus-visible{background:#d9e8ff09;border-color:#e3edff20;box-shadow:inset 0 1px 0 #ffffff12}
.zeus-card:focus-visible{outline:2px solid #c7e4ff;outline-offset:3px}
.zeus-icon-stage{position:relative;display:grid;place-items:center;width:94px;height:94px;perspective:600px}
.zeus-icon-stage:before{content:'';position:absolute;width:64px;height:20px;bottom:-1px;background:var(--zeus-accent);opacity:.12;border-radius:50%;filter:blur(12px);transition:opacity .24s}
.zeus-app-icon{position:relative;display:grid;place-items:center;width:76px;height:76px;border-radius:23px;border:1px solid color-mix(in srgb,var(--zeus-accent) 65%,transparent);color:#f5f8ff;background:linear-gradient(145deg,color-mix(in srgb,var(--zeus-accent) 48%,#18253b),color-mix(in srgb,var(--zeus-accent) 19%,#152039) 55%,color-mix(in srgb,var(--zeus-accent) 25%,#18253b));box-shadow:inset 0 1.5px 1px #fff7,inset 0 -1px 2px #fff2,0 10px 18px #03081755,0 0 24px color-mix(in srgb,var(--zeus-accent) 8%,transparent);transform:rotateX(8deg) rotateY(-8deg);transition:transform .3s cubic-bezier(.2,.7,.2,1),box-shadow .3s}
.zeus-app-icon:after{content:'';position:absolute;inset:0;border-radius:inherit;background:linear-gradient(130deg,#fff3,transparent 43%,transparent 70%,#fff08);pointer-events:none}
.zeus-app-icon svg{width:45px;height:45px;filter:drop-shadow(0 2px 5px #06112c55)}
.zeus-card:not(:disabled):hover .zeus-app-icon,.zeus-card:focus-visible .zeus-app-icon{transform:translateY(-7px) rotateX(0) rotateY(0);box-shadow:inset 0 1.5px 1px #fff7,0 17px 25px #03081766,0 0 32px color-mix(in srgb,var(--zeus-accent) 18%,transparent)}
.zeus-card:not(:disabled):hover .zeus-icon-stage:before{opacity:.24}
.zeus-name{font-size:15px;font-weight:550;letter-spacing:.025em;margin-top:13px;line-height:1.5}
.zeus-description{font-size:11px;line-height:1.7;color:#a5b3cd;margin-top:5px;white-space:nowrap}
.zeus-entry{display:flex;align-items:center;gap:4px;min-height:17px;margin-top:7px;font-size:10px;color:#bcd5fa;opacity:0;transition:opacity .2s}
.zeus-card:hover .zeus-entry,.zeus-card:focus-visible .zeus-entry,.zeus-card:disabled .zeus-entry{opacity:1}
.zeus-card:disabled{cursor:default;color:#9aa8bf}
.zeus-card:disabled .zeus-app-icon{filter:grayscale(.8);opacity:.42;box-shadow:inset 0 1px 0 #fff2}
.zeus-card:disabled .zeus-icon-stage:before{display:none}
.zeus-card:disabled .zeus-entry{color:#a5b3cd}
.zeus-panel-footer{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:0 28px;padding:15px 0 19px;border-top:1px solid #dce7ff10;font-size:10px;color:#9aabc7;line-height:1.7}
.zeus-keyboard{display:flex;align-items:center;gap:5px}
.zeus-keyboard kbd{font-family:inherit;display:inline-block;border:1px solid #bed4ff26;border-radius:5px;padding:0 5px;min-width:20px;text-align:center;font-size:9px;color:#c0cde2;background:#bcd4ff06}
.zeus-note{display:flex;align-items:center;justify-content:center;gap:9px;margin:27px 0 0;font-size:10px;color:#8ea0bf;letter-spacing:.06em;line-height:1.8}
.zeus-note:before{content:'';width:24px;height:1px;background:linear-gradient(90deg,transparent,#9fbbdf55)}
.zeus-note:after{content:'';width:24px;height:1px;background:linear-gradient(90deg,#9fbbdf55,transparent)}
.zeus-warning{margin:0 0 18px;padding:12px 16px;color:#f1d9a6;background:#302c34cc;border:1px solid #d1b77e55;border-radius:14px;font-size:13px;line-height:1.6}
@keyframes zeus-levitate{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
@keyframes zeus-arrive{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
@container zeus (max-width:960px){.zeus-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 16px;padding:18px}.zeus-hero{grid-template-columns:1fr 280px;min-height:275px}.zeus-orbit{width:280px;transform:scale(.85);transform-origin:center}.zeus-card{min-height:184px}.zeus-inner{padding-top:22px}}
@container zeus (max-width:580px){.zeus-inner{padding:19px 18px 24px}.zeus-topbar{gap:10px}.zeus-brand-caption{font-size:8px}.zeus-status{font-size:10px;padding:7px 10px}.zeus-hero{grid-template-columns:1fr;min-height:236px;padding:27px 8px 27px;overflow:hidden}.zeus-hero-copy{position:relative;z-index:1;max-width:75%}.zeus-heading{font-size:60px}.zeus-eyebrow{font-size:8px;letter-spacing:.18em}.zeus-subtitle{font-size:13px}.zeus-hero-note{font-size:9px;gap:8px}.zeus-orbit{position:absolute;right:-90px;top:5px;transform:scale(.64);opacity:.48;z-index:0}.zeus-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 8px;padding:15px 10px}.zeus-launchpad{border-radius:24px}.zeus-panelbar{padding:18px 20px}.zeus-panel-caption{font-size:9px;letter-spacing:.08em}.zeus-card{min-height:180px;padding:10px 2px}.zeus-description{font-size:10px}.zeus-panel-footer{margin:0 20px;padding:13px 0 16px}.zeus-keyboard{display:none}.zeus-note{font-size:9px;margin-top:21px;letter-spacing:0}}
@supports not (backdrop-filter:blur(1px)){.zeus-launchpad{background:#18233c}.zeus-core-pane{background:#41516e}}
@media(prefers-reduced-motion:reduce){.zeus-page *, .zeus-page *:before,.zeus-page *:after{animation:none!important;transition:none!important}}
`;

    function Bolt({ size = 20 } = {}) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'm14 2-9 12h6l-1 8 9-12h-6l1-8Z', stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round' }));
    }

    function AppIcon({ type }) {
      const stroke = { stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round', strokeLinecap: 'round' };
      const path = (d, props = {}) => h('path', { d, ...stroke, ...props });
      const circle = (cx, cy, r, props = {}) => h('circle', { cx, cy, r, ...stroke, ...props });
      let artwork;
      if (type === 'research') artwork = [
        path('M10 15 30 22v29L10 42Z', { fill: '#fff', fillOpacity: .18 }),
        path('m30 22 24-10v29L30 51Z', { fill: '#fff', fillOpacity: .38 }),
        path('M17 12 36 7l18 5-24 10Z', { fill: '#fff', fillOpacity: .55 }),
        path('m36 7 1 23 5-6 5 2V10', { strokeOpacity: .65 }),
      ];
      else if (type === 'create') artwork = [
        path('m31 8 22 43H39l-8-19-9 19H9Z', { fill: '#fff', fillOpacity: .3 }),
        path('m31 8 7 4 23 43-8-4Z', { fill: '#fff', fillOpacity: .15 }),
        path('M24 42h16', { strokeWidth: 3, strokeOpacity: .85 }),
        path('m31 8 0 24', { strokeOpacity: .5 }),
      ];
      else if (type === 'design') artwork = [
        path('M12 19 38 9l14 12-11 31-29-9Z', { fill: '#fff', fillOpacity: .2 }),
        path('m12 19 24 8 16-6M36 27l5 25', { strokeOpacity: .6 }),
        path('m34 15 3 9 9 3-9 3-3 9-3-9-9-3 9-3Z', { fill: '#fff', fillOpacity: .8, strokeWidth: .8 }),
      ];
      else if (type === 'simulate') artwork = [
        h('ellipse', { cx: 32, cy: 32, rx: 23, ry: 11, transform: 'rotate(-35 32 32)', ...stroke, strokeOpacity: .8 }),
        h('ellipse', { cx: 32, cy: 32, rx: 23, ry: 11, transform: 'rotate(45 32 32)', ...stroke, strokeOpacity: .45 }),
        circle(32, 32, 8, { fill: '#fff', fillOpacity: .6 }),
        circle(13, 44, 3, { fill: '#fff' }), circle(47, 45, 3, { fill: '#fff', fillOpacity: .75 }),
        circle(42, 13, 2, { fill: '#fff', fillOpacity: .8 }),
      ];
      else if (type === 'discover') artwork = [
        circle(32, 30, 16, { fill: '#fff', fillOpacity: .25 }),
        path('M26 18c-7 5-7 13-4 19', { strokeOpacity: .75, strokeWidth: 2.5 }),
        path('M16 28C-2 43 15 52 37 40S67 15 48 19', { strokeWidth: 3 }),
        circle(51, 10, 2, { fill: '#fff', stroke: 'none' }),
      ];
      else artwork = [
        path('m10 39 22-11 22 11-22 13Z', { fill: '#fff', fillOpacity: .13 }),
        path('m10 29 22-11 22 11-22 13Z', { fill: '#fff', fillOpacity: .25 }),
        path('m10 19 22-11 22 11-22 13Z', { fill: '#fff', fillOpacity: .55 }),
        path('M32 32v20M10 19v20M54 19v20', { strokeOpacity: .45 }),
      ];
      return h('svg', { viewBox: '0 0 64 64', fill: 'none', 'aria-hidden': true }, ...artwork);
    }

    function Orbit() {
      return h('div', { className: 'zeus-orbit', 'aria-hidden': true },
        h('div', { className: 'zeus-orbit-halo second' }),
        h('div', { className: 'zeus-orbit-shadow' }),
        h('div', { className: 'zeus-core' },
          h('span', { className: 'zeus-core-pane back' }),
          h('span', { className: 'zeus-core-pane' }),
          h('span', { className: 'zeus-core-mark' }, h(Bolt, { size: 62 }))),
        h('div', { className: 'zeus-orbit-halo' }));
    }

    /* The current DSH sidebar exposes its native pin source in its registration's
       inject result. Keep this compatibility boundary small and fail open: an
       unsupported host retains every original entry. Never patch a host method. */
    function collectSidebar(slots) {
      const sidebar = slots.entriesOfSlot('sidebar')[0];
      const binding = sidebar?.inject?.();
      const pins = binding?.hooks?.entryPins;
      if (typeof binding?.setPinned !== 'function' || typeof pins?.getSnapshot !== 'function') {
        throw new Error('当前宿主暂不支持自动收纳，原来的侧栏入口已保留。');
      }
      const previous = new Set(pins.getSnapshot());
      const changed = [];
      let restored = false;
      const restore = () => {
        if (restored) return;
        restored = true;
        for (const id of changed) binding.setPinned(id, !previous.has(id));
      };
      try {
        for (const { id } of TOOLS) {
          changed.push(id);
          binding.setPinned(id, false);
        }
      } catch (error) {
        restore();
        throw error;
      }
      return restore;
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        let warning = '';
        const listeners = new Set();
        const updateWarning = value => {
          if (warning === value) return;
          warning = value;
          for (const listener of listeners) listener();
        };
        const subscribeWarning = listener => { listeners.add(listener); return () => listeners.delete(listener); };
        const subscribePanels = listener => ctx.slots.subscribe('main', listener);
        const panelVersion = () => ctx.slots.getVersion('main');
        const mainKeys = () => new Set(ctx.slots.entriesOfSlot('main').map(entry => entry.options.key));

        function Panel() {
          React.useSyncExternalStore(subscribePanels, panelVersion);
          const notice = React.useSyncExternalStore(subscribeWarning, () => warning);
          const [error, setError] = React.useState('');
          const available = mainKeys();
          const readyCount = TOOLS.filter(tool => available.has(tool.id)).length;
          const open = tool => {
            try {
              if (!mainKeys().has(tool.id)) throw new Error(`${tool.name} 的入口尚未就绪，请在插件管理中确认已启用。`);
              ctx.layout.selectPanel(tool.id);
              setError('');
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : String(cause));
            }
          };
          return h('section', { className: 'zeus-page', 'aria-label': 'Zeus 工作空间' },
            h('div', { className: 'zeus-ambience', 'aria-hidden': true }),
            h('div', { className: 'zeus-inner' },
              h('header', { className: 'zeus-topbar' },
                h('div', { className: 'zeus-brand' },
                  h('span', { className: 'zeus-brand-icon', 'aria-hidden': true }, h(Bolt, { size: 19 })),
                  h('span', { className: 'zeus-wordmark' }, 'ZEUS', h('span', { className: 'zeus-brand-caption' }, 'PERSONAL WORKSPACE'))),
                h('div', { className: 'zeus-status', role: 'status', 'data-ready': readyCount > 0 },
                  h('span', { className: 'zeus-status-dot', 'aria-hidden': true }), `${readyCount} / ${TOOLS.length} 入口就绪`)),
              h('div', { className: 'zeus-hero' },
                h('div', { className: 'zeus-hero-copy' },
                  h('p', { className: 'zeus-eyebrow' }, 'A SPACE FOR YOUR IDEAS'),
                  h('h1', { className: 'zeus-heading' }, 'Zeus'),
                  h('p', { className: 'zeus-subtitle' }, '你的研究与创作空间'),
                  h('p', { className: 'zeus-hero-note' }, '研究', h('i', { 'aria-hidden': true }), '创作', h('i', { 'aria-hidden': true }), '推演')),
                h(Orbit)),
              notice && h('p', { className: 'zeus-warning', role: 'status' }, notice),
              error && h('p', { className: 'zeus-warning', role: 'alert' }, error),
              h('section', { className: 'zeus-launchpad', 'aria-label': '全部应用' },
                h('div', { className: 'zeus-panelbar' },
                  h('span', { className: 'zeus-panel-title' },
                    h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
                      h('rect', { x: 2, y: 2, width: 4, height: 4, rx: 1, stroke: 'currentColor' }),
                      h('rect', { x: 10, y: 2, width: 4, height: 4, rx: 1, stroke: 'currentColor' }),
                      h('rect', { x: 2, y: 10, width: 4, height: 4, rx: 1, stroke: 'currentColor' }),
                      h('rect', { x: 10, y: 10, width: 4, height: 4, rx: 1, stroke: 'currentColor' })), '应用'),
                  h('span', { className: 'zeus-panel-caption' }, 'ALL APPLICATIONS')),
                h('div', { className: 'zeus-grid' }, TOOLS.map(tool => {
                const ready = available.has(tool.id);
                return h('button', {
                  key: tool.id, type: 'button', className: 'zeus-card', disabled: !ready,
                  'data-zeus-panel': tool.id, 'aria-label': ready ? `打开 ${tool.name}` : `${tool.name} 未启用或入口未就绪`,
                  style: { '--zeus-accent': tool.color }, onClick: () => open(tool),
                },
                h('span', { className: 'zeus-icon-stage', 'aria-hidden': true },
                  h('span', { className: 'zeus-app-icon' }, h(AppIcon, { type: tool.icon }))),
                h('span', { className: 'zeus-name' }, tool.name),
                h('span', { className: 'zeus-description' }, tool.subtitle),
                h('span', { className: 'zeus-entry', 'aria-hidden': true }, ready ? '打开 ↗' : '未就绪'));
              })),
                h('div', { className: 'zeus-panel-footer' },
                  h('span', null, readyCount === TOOLS.length ? '选择一个应用，开始工作。' : '灰色入口的插件尚未启用或加载完成。'),
                  h('span', { className: 'zeus-keyboard', 'aria-hidden': true }, h('kbd', null, 'Tab'), '选择', h('kbd', null, '↵'), '打开'))),
              h('p', { className: 'zeus-note' }, '从左侧 Zeus，随时回到这片空间')));
        }

        ctx.effect(() => ctx.locale.register(ID, { zh: { nav: 'Zeus' }, en: { nav: 'Zeus' } }), 'zeus: locale');
        ctx.effect(() => {
          const style = document.createElement('style');
          style.dataset.plugin = ID;
          style.textContent = CSS;
          document.head.append(style);
          return () => style.remove();
        }, 'zeus: styles');

        ctx.slots.inject('main', () => {
          const off = ctx.slots.register({ name: 'main', key: ID, locale: ID }, Panel);
          return () => {
            if (ctx.layout.panelInfo.getSnapshot().activePanelId === ID) ctx.layout.selectPanel(null);
            off();
          };
        });

        ctx.slots.inject('sidebar.panellist', () => {
          const off = ctx.slots.register({ name: 'sidebar.panellist', id: ID, order: 5, label: () => 'Zeus', locale: ID }, Bolt);
          let restore;
          const reconcile = () => {
            const accessible = mainKeys().has(ID) && ctx.slots.entriesOfSlot('sidebar.panellist').some(entry => entry.options.id === ID);
            if (!accessible) { restore?.(); restore = undefined; return; }
            if (restore) return;
            try {
              restore = collectSidebar(ctx.slots);
              updateWarning('');
            } catch (cause) {
              updateWarning(cause instanceof Error ? cause.message : String(cause));
            }
          };
          const offMain = ctx.slots.subscribe('main', reconcile);
          const offNav = ctx.slots.subscribe('sidebar.panellist', reconcile);
          reconcile();
          return () => {
            offMain(); offNav();
            restore?.();
            off();
          };
        });
      },
    };
  },
});

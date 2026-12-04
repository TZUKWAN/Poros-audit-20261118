/* 第七模式客户端：独立专业面板（标准 DSH bundle main 槽注册），
   用于验收「安装注册后免改外壳进入模式目录」（T06）。 */
window.__ModuleLoader__.load({
  id: 'zeus-seventh-mode',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const ID = 'zeus-seventh-mode';

    function LogEntry({ entry }) {
      const meta = (entry.time || '') + (entry.tag ? ' · ' + entry.tag : '');
      const body = entry.error ? '错误：' + entry.error : entry.text;
      return h('div', { style: { padding: '10px 12px', marginBottom: 8, borderRadius: 10, background: '#182540', border: '1px solid #2c3f61', fontSize: 13 } },
        h('div', { style: { color: '#9fb2cf', fontSize: 11 } }, meta),
        h('div', null, body));
    }

    function Panel() {
      const [log, setLog] = React.useState([]);
      const [busy, setBusy] = React.useState(false);
      const [text, setText] = React.useState('第七模式工作内容');
      const call = async () => {
        setBusy(true);
        try {
          const response = await fetch('/zeus-seventh-mode/api/echo', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text }),
          });
          const body = await response.json();
          setLog(entries => [{ time: new Date().toLocaleTimeString(), text: body.text, tag: body.tag }, ...entries].slice(0, 20));
        } catch (error) {
          setLog(entries => [{ time: new Date().toLocaleTimeString(), error: String(error) }, ...entries]);
        } finally {
          setBusy(false);
        }
      };
      const input = h('input', {
        value: text,
        onChange: e => setText(e.target.value),
        placeholder: '输入交给本模式处理的内容',
        style: { flex: 1, height: 38, borderRadius: 10, border: '1px solid #37507a', background: '#0c1425', color: '#e8f0ff', padding: '0 12px' },
      });
      const button = h('button', {
        onClick: call,
        disabled: busy,
        style: { height: 38, padding: '0 18px', borderRadius: 10, border: 'none', background: '#2f6b52', color: '#fff', cursor: 'pointer' },
      }, busy ? '执行中…' : '执行真实调用');
      const empty = h('p', { style: { color: '#71839f', fontSize: 13 } }, '尚无执行记录。上方按钮调用本插件注册的真实宿主路由。');
      const entries = h('div', null, log.map((entry, index) => h(LogEntry, { key: index, entry })));
      const logArea = h('div', { style: { marginTop: 18 } }, log.length === 0 ? empty : entries);
      return h('div', { style: { height: '100%', boxSizing: 'border-box', padding: '28px', background: '#101a30', color: '#e8f0ff', overflow: 'auto', fontFamily: 'system-ui, "Microsoft YaHei", sans-serif' } },
        h('h1', { style: { margin: '0 0 6px', fontSize: 22, fontWeight: 600 } }, '第七模式 · 验收样例'),
        h('p', { style: { margin: '0 0 20px', color: '#9fb2cf', fontSize: 13 } }, '标准 DSH 插件注册的独立工作界面；工具与真实执行由本插件提供。'),
        h('div', { style: { display: 'flex', gap: 8 } }, input, button),
        logArea);
    }

    function SidebarIcon() {
      return h('span', { style: { fontSize: 12, fontWeight: 600 }, 'aria-hidden': true }, '7');
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(ID, { zh: { nav: '第七模式' }, en: { nav: 'Seventh Mode' } }), 'seventh: locale');
        ctx.slots.inject('main', () => {
          const off = ctx.slots.register({ name: 'main', key: ID, locale: ID }, Panel);
          return () => {
            off();
          };
        });
        ctx.slots.inject('sidebar.panellist', () => {
          const off = ctx.slots.register({ name: 'sidebar.panellist', id: ID, order: 12, label: () => '第七模式', locale: ID }, SidebarIcon);
          return () => {
            off();
          };
        });
      },
    };
  },
});

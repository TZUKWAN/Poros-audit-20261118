/* Zeus bridge client half: reports the real runtime panel registry to the host
   route, and honors ?zeusPanel=<key> by selecting that panel once it appears.
   Pure observation and navigation; panels stay owned by their plugins. */
window.__ModuleLoader__.load({
  id: 'zeus-bridge',
  factory(_require) {
    const REPORT_DEBOUNCE_MS = 400;
    // 面板等待上限：宿主冷启动后首次页面加载要装载全部 bundle，实测可超 20s；
    // 嵌入态宁多等也不停在默认会话页
    const OPEN_TIMEOUT_MS = 120000;

    function labelOf(value) {
      if (typeof value === 'string') return value;
      if (typeof value === 'function') {
        try {
          const out = value();
          return typeof out === 'string' ? out : null;
        } catch {
          return null;
        }
      }
      return null;
    }

    function collectPanels(ctx) {
      const labels = new Map();
      const orders = new Map();
      try {
        for (const entry of ctx.slots.entriesOfSlot('sidebar.panellist')) {
          const id = entry?.options?.id;
          if (typeof id !== 'string') continue;
          const label = labelOf(entry?.options?.label);
          if (label) labels.set(id, label);
          if (Number.isFinite(entry?.options?.order)) orders.set(id, entry.options.order);
        }
      } catch {
        // 侧栏枚举失败不影响主清单上报。
      }
      const seen = new Set();
      const panels = [];
      for (const entry of ctx.slots.entriesOfSlot('main')) {
        const key = entry?.options?.key;
        if (typeof key !== 'string' || seen.has(key)) continue;
        seen.add(key);
        panels.push({
          key,
          label: labels.get(key) ?? null,
          order: orders.get(key) ?? null,
          source: 'runtime',
        });
      }
      return panels;
    }

    async function report(ctx, panels) {
      try {
        await fetch('/zeus-bridge/api/panels', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ panels, href: location.href }),
        });
      } catch {
        // 上报失败不打扰宿主；ZEUS 侧会回落到静态清单扫描。
      }
      void ctx;
    }

    function tryOpenRequestedPanel(ctx) {
      // 参数经 URL hash 传递：DSH 的 token 握手重定向会剥掉查询串，hash 保留。
      let requested = null;
      let embedded = false;
      try {
        const url = new URL(location.href);
        requested = url.searchParams.get('zeusPanel');
        const hash = location.hash.replace(/^#/, '');
        for (const part of hash.split('&')) {
          const [key, value] = part.split('=');
          if (key === 'zeusPanel' && value) requested = decodeURIComponent(value);
          // zeusWork 存在 = ZEUS 工作视图嵌入态：宿主全局壳（侧栏/引导）不出现
          if (key === 'zeusWork' && value) embedded = true;
        }
      } catch {
        requested = null;
      }
      if (!requested) return () => {};

      // 新工作视图的首次加载会弹宿主首启说明（Preview Notice / Continue），
      // 在等待面板期间自动放行，保证模式界面直接呈现。
      const dismissFirstRunNotice = () => {
        try {
          // 1) 文字型确认钮（Preview Notice / Continue）
          const button = [...document.querySelectorAll('button')].find(button =>
            /^(continue|继续|got it|知道了|确定)$/i.test((button.textContent || '').trim()),
          );
          if (button) {
            button.click();
            return true;
          }
          // 2) 引导弹窗（Get started 等）的无文字关闭钮：仅当其与引导文案同容器时点击
          const marker = [...document.querySelectorAll('*')].find(
            el => el.children.length === 0 && (el.textContent || '').trim() === 'Get started',
          );
          if (marker) {
            let node = marker;
            for (let up = 0; up < 12 && node; up += 1) {
              node = node.parentElement;
              if (!node) break;
              const close = [...node.querySelectorAll('button')].find(
                b => /^(close|关闭)$/i.test(b.getAttribute('aria-label') || ''),
              );
              if (close) {
                close.click();
                return true;
              }
            }
          }
        } catch {
          /* DOM 未就绪则下一轮再试 */
        }
        return false;
      };

      const startedAt = Date.now();
      let sawNotice = false;
      let opened = false;
      const attempt = () => {
        try {
          // 面板键两种注册形态都要认（实测）：main 槽的 options.key（ares/mercury/dayan）
          // 与 sidebar.panellist 槽的 options.id（designcraft/hongdu/…）——只查 main 会让
          // 侧栏型插件永远停在默认会话页
          const keys = new Set(
            [
              ...ctx.slots.entriesOfSlot('main').map(entry => entry?.options?.key),
              ...ctx.slots.entriesOfSlot('sidebar.panellist').map(entry => entry?.options?.id),
            ].filter(Boolean),
          );
          if (!keys.has(requested)) return false;
          ctx.layout.selectPanel(requested);
          return true;
        } catch {
          return false;
        }
      };

      // ===== 嵌入态：宿主全局壳不出现（ZEUS 用自己的外壳；面板自带专业界面） =====
      // 标记双语（宿主 locale 随环境）：中英至少命中 3 个才判定为宿主侧栏
      const HOST_NAV_MARKERS = ['新会话', '插件', '自动化任务', 'New Session', 'Plugins', 'Automation tasks'];
      let navHidden = false;
      const hideHostSidebar = () => {
        const marker = document.querySelector('[data-zeus-hidden="host-nav"]');
        if (navHidden && marker && marker.isConnected) return true;
        // DSH 产物为压缩 class，无稳定选择器：以宿主导航标记文字定位最小公共容器
        const anchors = HOST_NAV_MARKERS.map((markerText) =>
          [...document.querySelectorAll('button, a, span, div')].find(
            (el) => el.children.length === 0 && (el.textContent || '').trim() === markerText,
          ),
        ).filter(Boolean);
        if (anchors.length < 3) return false;
        let common = anchors[0];
        for (const el of anchors.slice(1)) {
          while (common && !common.contains(el)) common = common.parentElement;
          if (!common) return false;
        }
        // 上溯到窄高栏形（侧栏本体），绝不藏整页根节点
        let target = common;
        for (let up = 0; up < 10 && target.parentElement; up += 1) {
          const parent = target.parentElement;
          const rect = parent.getBoundingClientRect();
          if (rect.width > 480 || rect.height < window.innerHeight * 0.55) break;
          target = parent;
        }
        const rect = target.getBoundingClientRect();
        if (rect.width > 460 || rect.width < 40 || rect.height < 200) return false;
        // grid item 本体：跳过 display:contents 的透明包装
        let colItem = target.parentElement;
        while (colItem && getComputedStyle(colItem).display === 'contents') colItem = colItem.parentElement;
        // 显式 grid 轨道宽不随 display:none 收缩：把侧栏所在列宽置 0
        let node = (colItem ?? target).parentElement;
        for (let up = 0; up < 6 && node; up += 1) {
          const st = getComputedStyle(node);
          if (st.display === 'grid' && st.gridTemplateColumns && st.gridTemplateColumns !== 'none') {
            const cols = st.gridTemplateColumns.split(/\s+/);
            const index = [...node.children].indexOf(colItem ?? target);
            if (index >= 0 && index < cols.length && cols[index] !== '0px') {
              const next = [...cols];
              next[index] = '0px';
              // 主内容列改为 1fr，吃掉侧栏腾出的宽度（DSH 主列为固定 px）
              const mainIndex = next.findIndex((width) => width !== '0px');
              if (mainIndex >= 0) next[mainIndex] = '1fr';
              node.style.gridTemplateColumns = next.join(' ');
              node.dataset.zeusGridFix = '1';
            }
            break;
          }
          node = node.parentElement;
        }
        if (colItem) colItem.style.setProperty('display', 'none', 'important');
        target.style.setProperty('display', 'none', 'important');
        target.dataset.zeusHidden = 'host-nav';
        navHidden = true;
        return true;
      };
      // 未配置凭据时的「开始使用 / 登录 DeepSeek / 添加 API Key」引导：仅关闭，
      // 绝不点「登录」或「添加 API Key」（会跳转外部账号流程）
      const dismissSignInNotice = () => {
        const text = document.body.textContent || '';
        if (!text.includes('登录 DeepSeek') && !text.includes('添加 API Key')) return false;
        const candidates = [...document.querySelectorAll('[role="dialog"], div')].filter((el) => {
          const own = (el.textContent || '').slice(0, 400);
          return own.includes('开始使用') && (own.includes('登录 DeepSeek') || own.includes('添加 API Key'));
        });
        // 取最小容器（弹窗本体），避免命中整页 wrapper
        const card = candidates.sort((a, b) => (a.textContent || '').length - (b.textContent || '').length)[0];
        if (!card) return false;
        const close = [...card.querySelectorAll('button')].find(
          (b) =>
            /^(close|关闭|close dialog)$/i.test(b.getAttribute('aria-label') || '') ||
            (b.textContent || '').trim() === '×' ||
            (b.textContent || '').trim() === 'X',
        );
        if (close) {
          close.click();
          return true;
        }
        // 无可点关闭钮：直接隐藏弹窗本体（绝不点「登录 / 添加 API Key」）
        card.style.setProperty('display', 'none', 'important');
        return true;
      };
      // 模式面板内的工作台后端（如 dayan）：嵌入态自动启动，不让用户手动点
      let backendStarted = false;
      const autoStartWorkbenchBackend = () => {
        if (backendStarted) return false;
        const button = [...document.querySelectorAll('button')].find(
          (el) => !el.disabled && (el.textContent || '').trim() === '启动工作台后端',
        );
        if (!button) return false;
        backendStarted = true;
        button.click();
        return true;
      };

      const startedAutomationAt = Date.now();
      const automation = setInterval(() => {
        if (!embedded) {
          clearInterval(automation);
          return;
        }
        const sidebarGone = hideHostSidebar();
        dismissSignInNotice();
        autoStartWorkbenchBackend();
        // 侧栏已收起、无登录引导残留、无待启动的后端按钮 → 嵌入态就绪
        const settled =
          sidebarGone &&
          !(document.body.textContent || '').includes('登录 DeepSeek') &&
          ![...document.querySelectorAll('button')].some(
            (el) => (el.textContent || '').trim() === '启动工作台后端',
          );
        if (settled || Date.now() - startedAutomationAt > 60000) clearInterval(automation);
      }, 700);
      const observer = embedded
        ? new MutationObserver(() => {
            // SPA 重渲染可能重建侧栏 DOM 或清掉行内样式：维持隐藏态
            if (
              navHidden &&
              (!document.querySelector('[data-zeus-hidden="host-nav"]') ||
                !document.querySelector('[data-zeus-grid-fix="1"]'))
            )
              navHidden = false;
            hideHostSidebar();
          })
        : null;
      if (observer) observer.observe(document.documentElement, { childList: true, subtree: true });

      const timer = setInterval(() => {
        const expired = Date.now() - startedAt > OPEN_TIMEOUT_MS;
        if (dismissFirstRunNotice()) sawNotice = true;
        if (attempt()) opened = true;
        // 停止条件：面板已选中，且（从没见过弹窗 且 已超过弹窗通常出现的时间）或 已见过并放行弹窗
        const noticePhaseDone = sawNotice || Date.now() - startedAt > 12000;
        if ((opened && noticePhaseDone) || expired) clearInterval(timer);
      }, 700);
      return () => {
        clearInterval(timer);
        clearInterval(automation);
        observer?.disconnect();
      };
    }

    return {
      inject: ['slots', 'layout'],
      apply(ctx) {
        let timer = null;
        const scheduleReport = () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            timer = null;
            void report(ctx, collectPanels(ctx));
          }, REPORT_DEBOUNCE_MS);
        };

        ctx.effect(() => {
          const offMain = ctx.slots.subscribe('main', scheduleReport);
          const offSide = ctx.slots.subscribe('sidebar.panellist', scheduleReport);
          scheduleReport();
          const stopOpen = tryOpenRequestedPanel(ctx);
          return () => {
            offMain();
            offSide();
            stopOpen();
            if (timer) clearTimeout(timer);
          };
        }, 'zeus-bridge: observe panels');
      },
    };
  },
});

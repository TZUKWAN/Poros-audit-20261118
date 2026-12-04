const { app, BrowserWindow, WebContentsView, ipcMain, Menu, dialog, session, Tray, nativeImage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { parseEnv } = require("node:util");

const profile = process.env.POROS_IDE_PROFILE || "ide";
if (!/^(ide|ide-test-[a-f0-9]{12})$/.test(profile)) throw new Error("Invalid IDE profile");
const data = path.join(process.env.LOCALAPPDATA || app.getPath("appData"), "Poros", profile);
const workspace = app.isPackaged
  ? path.join(process.resourcesPath, "workspace")
  : path.resolve(__dirname, "../..");
const headless = process.argv.includes("--poros-headless");
fs.mkdirSync(path.join(data, "desktop-browser"), { recursive: true });
app.setName("ZEUS");
app.setPath("userData", path.join(data, "desktop-browser"));
app.setAppUserModelId("com.poros.ide");
let window,
  tray,
  backend,
  closeDatabase,
  token,
  origin,
  setupChild,
  closing = false;
const log = (message) =>
  fs.appendFileSync(
    path.join(data, "desktop.log"),
    new Date().toISOString() + " " + message + "\n",
  );
const trusted = (url) => {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
};

// ===== ZEUS 工作视图层（P3）：每窗口独立管理，工作视图为独立 WebContentsView =====
// 隔离依据（规范 §9.2）：每个工作一个 session partition（persist:work-<workId>），
// 第三方插件前端的 localStorage/存储互不可见，避免并行工作串用前端全局状态。
const chromeByWindow = new Map(); // windowId -> { workViews: Map<workId, WorkView>, activeWorkId, chromeHeight }
function chromeState(win) {
  let state = chromeByWindow.get(win.id);
  if (!state) {
    state = { win, workViews: new Map(), activeWorkId: null, chromeHeight: 0 };
    chromeByWindow.set(win.id, state);
  }
  return state;
}
function contentAreaHeight(win) {
  return win.getContentSize()[1];
}
function layoutActive(state) {
  const active = state.activeWorkId ? state.workViews.get(state.activeWorkId) : null;
  for (const [workId, entry] of state.workViews) {
    const shown = workId === state.activeWorkId;
    entry.view.setVisible(shown);
    if (shown) {
      const height = Math.max(0, contentAreaHeight(state.win) - state.chromeHeight);
      entry.view.setBounds({ x: 0, y: state.chromeHeight, width: state.win.getContentSize()[0], height });
    }
  }
  return active ?? null;
}
function notifyTabs(state) {
  // 广播给所有窗口：首页的最近列表、其他窗口的标签区都依赖此信号刷新
  for (const entry of chromeByWindow.values()) {
    if (entry.win && !entry.win.isDestroyed())
      entry.win.webContents.send("zeus:tabs-changed");
  }
  void state;
}
function destroyWorkView(state, workId) {
  const entry = state.workViews.get(workId);
  if (!entry) return;
  state.workViews.delete(workId);
  try {
    state.win.contentView.removeChildView(entry.view);
  } catch {}
  try {
    entry.view.webContents.close();
  } catch {}
  if (state.activeWorkId === workId) {
    state.activeWorkId = null;
    const first = state.workViews.keys().next();
    if (!first.done) state.activeWorkId = first.value;
  }
  layoutActive(state);
  notifyTabs(state);
}
function createWorkView(state, spec) {
  const view = new WebContentsView({
    webPreferences: {
      partition: `persist:work-${spec.workId}`,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  session.fromPartition(`persist:work-${spec.workId}`).setPermissionRequestHandler((_c, _p, cb) => cb(false));
  session.fromPartition(`persist:work-${spec.workId}`).setPermissionCheckHandler(() => false);
  view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  state.win.contentView.addChildView(view);
  const entry = { view, spec };
  state.workViews.set(spec.workId, entry);
  view.webContents.on("render-process-gone", (_event, details) => {
    log(`work view crashed (${spec.workId}): ${details.reason}`);
    // 视图可能已被拆窗迁移到其他窗口：按视图反查当前持有者再销毁
    for (const candidate of chromeByWindow.values()) {
      if (candidate.workViews.has(spec.workId)) {
        destroyWorkView(candidate, spec.workId);
        break;
      }
    }
  });
  return entry;
}

async function prepare() {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1", POROS_IDE_PROFILE: profile };
  if (app.isPackaged) delete env.POROS_NODE_BINARY;
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        path.join(workspace, "scripts/start-local.mjs"),
        "--prepare-only",
        ...(app.isPackaged || process.env.POROS_IDE_PREBUILT === "1" ? ["--prebuilt"] : []),
      ],
      { cwd: workspace, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    setupChild = child;
    let output = "";
    const collect = (chunk) => {
      const text = chunk.toString();
      output = (output + text).slice(-50000);
      log(text.trimEnd());
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.once("error", reject);
    child.once("close", (code) => {
      if (setupChild === child) setupChild = null;
      if (code !== 0) {
        reject(new Error("本机运行环境准备失败，详情已保存在启动日志。"));
        return;
      }
      try {
        const line = output
          .split(/\r?\n/)
          .findLast((value) => value.startsWith('{"URL":') || value.startsWith('{"Prepared":'));
        if (!line) throw new Error("启动器未返回实际准备结果。");
        resolve(JSON.parse(line));
      } catch (error) {
        reject(error);
      }
    });
  });
}
async function start() {
  await window.loadFile(path.join(__dirname, "loading.html"));
  const ready = await prepare();
  const expectedSettings = path.join(data, "deployment.env"),
    expectedLogin = path.join(data, "owner-login.txt");
  if (
    path.resolve(ready.SettingsFile) !== expectedSettings ||
    path.resolve(ready.OwnerSignIn) !== expectedLogin
  )
    throw new Error("本机配置归属不匹配。");
  const url = new URL(ready.URL);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error("无效的本机服务地址。");
  if (!ready.Reused) {
    Object.assign(process.env, parseEnv(fs.readFileSync(expectedSettings, "utf8")), {
      NODE_ENV: "production",
      POROS_DESKTOP_MANAGED: "1",
    });
    process.chdir(workspace);
    const server = await import(pathToFileURL(path.join(workspace, "dist/src/server/app.js")).href);
    const database = await import(
      pathToFileURL(path.join(workspace, "dist/src/server/db.js")).href
    );
    closeDatabase = database.closeDb;
    backend = await server.buildApp();
    await backend.listen({ port: Number(url.port), host: "127.0.0.1" });
    log("Owned IDE API ready");
  } else log("Reused the existing owned local API");
  const fields = Object.fromEntries(
    fs
      .readFileSync(expectedLogin, "utf8")
      .trim()
      .split(/\r?\n/)
      .map((line) => {
        const index = line.indexOf(":");
        return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
      }),
  );
  const response = await fetch(url.origin + "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      organizationId: fields.Organization || fields["组织 ID"],
      email: fields.Email || fields["邮箱"],
      password: fields.Password || fields["密码"],
    }),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (response.ok && typeof result.token === "string") token = result.token;
  // A user may have changed their password after the first installation.
  // Keep the regular sign-in page usable instead of resetting credentials.
  else log("Local automatic sign-in unavailable; using the regular sign-in page");
  origin = url.origin;
  await window.loadURL(url.href);
  log("IDE window loaded");
}
function createMainWindow() {
  const win = new BrowserWindow({
    title: "ZEUS",
    width: 1366,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#faf9f6",
    icon: path.join(workspace, "src/server/public/icons/poros-192.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // Runs and event updates continue when the native window is minimized.
      backgroundThrottling: false,
    },
  });
  chromeState(win);
  // 所有窗口的顶层页面都限制在本机应用源内：DSH 面板视图经 contentView 承载，
  // iframe 内的客户端尝试 top 跳转时必须拦截（否则 chrome 页会被换成 DSH 页面）。
  win.webContents.on("will-navigate", (event, url) => {
    if (!trusted(url)) event.preventDefault();
  });
  win.on("resize", () => {
    const state = chromeByWindow.get(win.id);
    if (state) layoutActive(state);
  });
  win.on("closed", () => chromeByWindow.delete(win.id));
  return win;
}
function newWorkWindow(workId, opts = {}) {
  if (!origin) {
    log("newWorkWindow: origin 尚未就绪，放弃");
    return;
  }
  const win = createMainWindow();
  // 拆窗迁移：把既有 WebContentsView 原样挂到新窗口（不销毁重建，
  // 未保存草稿、选区、滚动等内存态全部保留）；chrome 高度由页面就绪后回填。
  if (opts.view) {
    const state = chromeState(win);
    state.workViews.set(workId, { view: opts.view, spec: opts.spec ?? {} });
    state.activeWorkId = workId;
    win.contentView.addChildView(opts.view);
    win.webContents.once("did-finish-load", () => {
      const live = chromeByWindow.get(win.id);
      if (live) {
        layoutActive(live);
        notifyTabs(live);
      }
    });
  }
  const target = new URL(origin + "/#/work/" + encodeURIComponent(workId));
  win.once("ready-to-show", () => win.show());
  win.webContents.on("render-process-gone", (_event, details) => {
    log(`work window renderer gone: ${details.reason}`);
  });
  win.loadURL(target.href).then(
    () => log(`work window ${win.id} loaded ${target.href}`),
    (error) => log("work window load failed: " + error.message),
  );
}
/** 首页窗口（新建或聚焦）：托盘与 second-instance 共用的返回入口（§6.2/T13）。 */
function openHomeWindow() {
  const existing = BrowserWindow.getAllWindows();
  if (existing.length > 0) {
    const win = existing[0];
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return win;
  }
  const win = createMainWindow();
  window = win;
  const target = new URL(origin + "/#/home");
  win.once("ready-to-show", () => {
    if (!headless) win.show();
  });
  win.loadURL(target.href).then(
    () => log(`home window ${win.id} loaded`),
    (error) => log("home window load failed: " + error.message),
  );
  return win;
}
/** 关闭全部窗口但本地任务仍在执行时：常驻托盘，保留返回入口（规范 §6.2/T13）。 */
function ensureTray() {
  if (tray) return;
  const iconPath = path.join(workspace, "src/server/public/icons/poros-192.png");
  const image = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(image.isEmpty() ? iconPath : image);
  tray.setToolTip("ZEUS 仍在运行：本地任务继续执行中");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: "打开 ZEUS",
        click: () => {
          const win = openHomeWindow();
          win.show();
        },
      },
      {
        label: "退出（停止本地任务）",
        click: () => {
          // 不置 closing：走 before-quit 的完整清理链（视图/后端/DSH 宿主）
          app.quit();
        },
      },
    ]),
  );
  tray.on("click", () => openHomeWindow());
  // 供验收读取（主进程运行时属性；不含敏感信息）
  app.zeusTrayActive = true;
  log("tray created: 后台运行入口已就绪");
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      // 后台运行期间再次启动：打开首页窗口（托盘返回入口之外的第二个入口）
      if (origin) openHomeWindow();
      return;
    }
    if (window && !headless) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
  });
  app
    .whenReady()
    .then(async () => {
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: "编辑",
            submenu: [
              { role: "undo" },
              { role: "redo" },
              { type: "separator" },
              { role: "cut" },
              { role: "copy" },
              { role: "paste" },
              { role: "selectAll" },
            ],
          },
        ]),
      );
      window = createMainWindow();
      session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
        callback(false),
      );
      session.defaultSession.setPermissionCheckHandler(() => false);
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      window.webContents.on("will-navigate", (event, url) => {
        if (!trusted(url)) event.preventDefault();
      });
      ipcMain.on("poros-ide:bootstrap", (event) => {
        if (
          token &&
          event.sender === window.webContents &&
          event.senderFrame === window.webContents.mainFrame &&
          trusted(event.senderFrame.url)
        ) {
          event.returnValue = token;
          token = null;
        } else event.returnValue = null;
      });

      // ===== ZEUS 工作视图 IPC（仅可信顶层页面；工作视图无 preload，无法调用） =====
      const senderState = (event) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (!win) return null;
        const state = chromeByWindow.get(win.id);
        return state ?? null;
      };
      const senderTrusted = (event) => trusted(event.senderFrame?.url ?? "");
      const loopbackHttp = (value) => {
        try {
          const url = new URL(value);
          return url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
        } catch {
          return false;
        }
      };
      ipcMain.handle("zeus:open-work", (event, spec) => {
        log(
          `zeus:open-work target=${spec?.target} workId=${spec?.workId} trusted=${senderTrusted(event)} loopback=${(() => {
            try {
              return new URL(spec?.dshUrl ?? "x").hostname;
            } catch {
              return "bad-url";
            }
          })()}`,
        );
        if (!senderTrusted(event) || !spec || typeof spec.workId !== "string") return false;
        if (!loopbackHttp(spec.dshUrl)) return false;
        const state = senderState(event);
        if (!state) {
          log("zeus:open-work: 发起窗口未注册工作层状态，拒绝");
          return false;
        }
        if (spec.target === "window") {
          newWorkWindow(spec.workId);
          return true;
        }
        let entry = state.workViews.get(spec.workId);
        if (!entry) {
          const panelUrl = new URL(spec.dshUrl);
          // hash 传参：token 握手重定向剥查询串
          panelUrl.hash = `zeusPanel=${encodeURIComponent(String(spec.panelKey ?? "conversation"))}&zeusWork=${encodeURIComponent(spec.workId)}`;
          entry = createWorkView(state, { ...spec, url: panelUrl.href });
          void entry.view.webContents.loadURL(panelUrl.href).catch((error) => {
            log(`work view load failed (${spec.workId}): ` + error.message);
          });
        }
        state.activeWorkId = spec.workId;
        entry.spec = { ...spec };
        layoutActive(state);
        notifyTabs(state);
        return true;
      });
      ipcMain.handle("zeus:close-work", (event, { workId }) => {
        if (!senderTrusted(event) || typeof workId !== "string") return false;
        const state = senderState(event);
        if (!state) return false;
        destroyWorkView(state, workId);
        return true;
      });
      ipcMain.handle("zeus:show-work", (event, { workId }) => {
        if (!senderTrusted(event) || typeof workId !== "string") return false;
        const mine = senderState(event);
        for (const state of chromeByWindow.values()) {
          if (state.workViews.has(workId)) {
            if (state === mine) {
              state.activeWorkId = workId;
              layoutActive(state);
              notifyTabs(state);
              // 同窗口切标签：通知 chrome 页把工作路由更新到激活工作，
              // 顶栏名称/模式操作与下方视图始终指向同一项工作
              state.win.webContents.send("zeus:focus-work", { workId });
            } else {
              if (state.win.isMinimized()) state.win.restore();
              state.win.show();
              state.win.focus();
              state.win.webContents.send("zeus:focus-work", { workId });
            }
            return true;
          }
        }
        return false;
      });
      ipcMain.handle("zeus:detach-work", (event, { workId }) => {
        if (!senderTrusted(event) || typeof workId !== "string") return false;
        const state = senderState(event);
        if (!state || !state.workViews.has(workId)) return false;
        // 拆分为独立窗口：迁移既有视图（保草稿/选区/滚动），不销毁重建
        const entry = state.workViews.get(workId);
        state.workViews.delete(workId);
        if (state.activeWorkId === workId) {
          state.activeWorkId = null;
          const first = state.workViews.keys().next();
          if (!first.done) state.activeWorkId = first.value;
        }
        layoutActive(state);
        notifyTabs(state);
        newWorkWindow(workId, { view: entry.view, spec: entry.spec });
        return true;
      });
      ipcMain.handle("zeus:list-tabs", (event) => {
        if (!senderTrusted(event)) return [];
        const mine = senderState(event);
        const tabs = [];
        for (const state of chromeByWindow.values()) {
          for (const [workId, entry] of state.workViews) {
            tabs.push({
              workId,
              title: entry.spec.title ?? workId,
              modeName: entry.spec.modeName ?? "",
              windowId: state.win.id,
              active: state === mine && state.activeWorkId === workId,
            });
          }
        }
        return tabs;
      });
      ipcMain.handle("zeus:set-chrome-height", (event, { height }) => {
        if (!senderTrusted(event) || !Number.isFinite(height)) return false;
        const state = senderState(event);
        if (!state) return false;
        state.chromeHeight = Math.max(0, Math.round(height));
        layoutActive(state);
        return true;
      });
      ipcMain.handle("zeus:get-window-id", (event) => {
        const state = senderState(event);
        return state ? state.win.id : null;
      });

      window.once("ready-to-show", () => {
        if (!headless) window.show();
      });
      await start();
    })
    .catch(async (error) => {
      if (closing) return;
      log("Startup error: " + (error instanceof Error ? error.stack : String(error)));
      if (!headless)
        await dialog.showMessageBox(window, {
          type: "error",
          title: "ZEUS 启动失败",
          message: error instanceof Error ? error.message : "启动失败",
          detail: "启动记录：" + path.join(data, "desktop.log"),
          buttons: ["关闭"],
        });
      app.quit();
    });
  app.on("window-all-closed", () => {
    // 本地任务（后端与 DSH 宿主）仍在执行：常驻托盘而非退出（规范 §6.2/T13）；
    // 托盘「退出」置 closing 后走 before-quit 清理链。
    if (backend && !closing) {
      ensureTray();
      log("all windows closed: 保留后台运行（托盘）");
      return;
    }
    app.quit();
  });
  app.on("before-quit", (event) => {
    if (!closing && (backend || setupChild)) {
      event.preventDefault();
      closing = true;
      void (async () => {
        for (const state of chromeByWindow.values()) {
          for (const workId of [...state.workViews.keys()]) destroyWorkView(state, workId);
        }
        chromeByWindow.clear();
        try {
          tray?.destroy();
        } catch {}
        tray = null;
        app.zeusTrayActive = false;
        if (setupChild?.pid)
          await new Promise((resolve) => {
            const stop = spawn(
              path.join(process.env.SystemRoot, "System32/taskkill.exe"),
              ["/PID", String(setupChild.pid), "/T", "/F"],
              { windowsHide: true, stdio: "ignore" },
            );
            stop.once("error", resolve);
            stop.once("close", resolve);
          });
        await backend?.close();
        await closeDatabase?.();
      })()
        .catch((error) => log("Shutdown error: " + error.message))
        .finally(() => app.quit());
    } else closing = true;
  });
}

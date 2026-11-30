const { app, BrowserWindow, ipcMain, Menu, dialog, session } = require("electron");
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
app.setName("Poros");
app.setPath("userData", path.join(data, "desktop-browser"));
app.setAppUserModelId("com.poros.ide");
let window,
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
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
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
      window = new BrowserWindow({
        title: "Poros",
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
          title: "Poros 启动失败",
          message: error instanceof Error ? error.message : "启动失败",
          detail: "启动记录：" + path.join(data, "desktop.log"),
          buttons: ["关闭"],
        });
      app.quit();
    });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (!closing && (backend || setupChild)) {
      event.preventDefault();
      closing = true;
      void (async () => {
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

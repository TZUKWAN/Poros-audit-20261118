/**
 * T13 托盘常驻与后台任务验收：关闭全部窗口 → 进程存活 + 托盘就绪 + 后端健康；
 * 再次启动（second-instance）→ 首页恢复 + 工作保留；退出 → 清理链完整（无孤儿宿主）。
 * 前置：与 zeus-desktop.mjs 相同的隐藏 Electron 环境。
 */
import { randomBytes, randomInt } from "node:crypto";
import { createServer } from "node:net";
import { mkdir, writeFile } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

if (process.platform !== "win32") throw new Error("Windows only");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const profile = "ide-test-" + randomBytes(6).toString("hex");
const state = path.join(process.env.LOCALAPPDATA, "Poros", profile);
await mkdir(state, { recursive: true });
const evidence = path.join(root, ".zeus-evidence", "tray-" + profile);
await mkdir(evidence, { recursive: true });

const env = { ...process.env, POROS_IDE_PROFILE: profile, POROS_IDE_PREBUILT: "1" };
for (const key of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_PATH"]) delete env[key];
const ports = new Set();
for (const name of ["POROS_IDE_PORT", "POROS_IDE_DB_PORT", "POROS_IDE_S3_PORT"]) {
  let port, available;
  do {
    const server = createServer();
    port = randomInt(20000, 45000);
    available = await new Promise((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => resolve(true));
    });
    if (available) await new Promise((resolve) => server.close(resolve));
  } while (!available || ports.has(port));
  ports.add(port);
  env[name] = String(port);
}
env.ZEUS_DSH_PROFILE = "zeus";
const backendPort = Number(env.POROS_IDE_PORT);

const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};
const dshHostAlive = () => {
  try {
    const out = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command",
        `(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*--profile zeus*' } | Measure-Object).Count`],
      { encoding: "utf8", timeout: 20000 },
    ).trim();
    return Number(out) > 0;
  } catch {
    return null;
  }
};

let app;
try {
  app = await electron.launch({
    executablePath: path.resolve(root, "desktop/node_modules/electron/dist/electron.exe"),
    args: [path.join(root, "desktop/ide/main.cjs"), "--poros-headless"],
    cwd: root,
    env,
    timeout: 180000,
  });
  const homePage = await app.firstWindow();
  homePage.setDefaultTimeout(60000);
  await homePage.getByRole("heading", { name: "选择模式，直接工作" }).waitFor({ timeout: 300000 });

  // 开一项工作（触发 DSH 宿主 = 真实本地任务）
  await homePage.getByRole("tab", { name: /全部模式/ }).click();
  const pptCard = homePage.locator("ul.grid > li", { hasText: "PPT" }).first();
  await pptCard.getByRole("button", { name: "开始工作" }).click();
  let attached = false;
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 3000));
    attached = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((win) => win.contentView.children.length > 0),
    );
    if (attached) break;
  }
  record("工作视图附着（本地任务运行中）", attached);
  const hostBeforeClose = dshHostAlive();
  record("DSH 宿主已启动", hostBeforeClose === true, `alive=${hostBeforeClose}`);

  // 关闭全部窗口（模拟用户关闭最后一个窗口）
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().forEach((win) => win.close());
  });
  await new Promise((resolve) => setTimeout(resolve, 5000));

  // 进程仍存活（evaluate 响应即证明）+ 托盘激活 + 后端健康 + 宿主存活
  const alive = await app.evaluate(({ app: electronApp, BrowserWindow }) => ({
    trayActive: electronApp.zeusTrayActive === true,
    windows: BrowserWindow.getAllWindows().length,
  }));
  record("关闭后进程存活且托盘激活", alive.trayActive && alive.windows === 0, JSON.stringify(alive));
  let health = false;
  try {
    const response = await fetch(`http://127.0.0.1:${backendPort}/api/health`, { signal: AbortSignal.timeout(5000) });
    health = (await response.json()).ok === true;
  } catch {}
  record("后端在后台继续响应", health);
  const hostAfterClose = dshHostAlive();
  record("本地任务（DSH 宿主）后台继续", hostAfterClose === true, `alive=${hostAfterClose}`);

  // second-instance（再次启动 ZEUS）→ 首页恢复
  await app.evaluate(({ app: electronApp }) => electronApp.emit("second-instance"));
  // 关闭全部窗口后 Playwright 页面追踪失效；用主进程侧权威验证（URL+截图）
  let reopenedInfo = null;
  for (let i = 0; i < 45 && !reopenedInfo; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    reopenedInfo = await app
      .evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().map((win) => ({
          url: win.webContents.getURL(),
          views: win.contentView.children.length,
        })),
      )
      .then((windows) =>
          // 恢复上次工作属默认行为（设置可关）：#/#home 或恢复到的 #/work 都算恢复成功
          windows.find((win) => win.url.includes("#/home") || win.url.includes("#/work/")) ?? null,
        );
  }
  const allWindowsDump = await app
    .evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((win) => win.webContents.getURL().slice(0, 110)),
    )
    .catch((e) => ["evaluate-failed: " + String(e).slice(0, 120)]);
  record("再次启动恢复首页", Boolean(reopenedInfo), `reopened=${JSON.stringify(reopenedInfo)} all=${JSON.stringify(allWindowsDump)}`);
  if (reopenedInfo) {
    const png = await app.evaluate(
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((win) => win.webContents.getURL().includes("#/home"))
          ?.capturePage(undefined, { stayHidden: true, stayAwake: true })
          .then((image) => image.toPNG().toString("base64")) ?? "",
    );
    if (png)
      await writeFile(path.join(evidence, "reopened-home.png"), Buffer.from(png, "base64"));
    record("重开首页截图", Boolean(png), "reopened-home.png");
  }

  // 退出：走完整清理链
  await app.close();
  await new Promise((resolve) => setTimeout(resolve, 6000));
  const hostAfterQuit = dshHostAlive();
  record("退出后清理完整（无孤儿宿主）", hostAfterQuit === false, `alive=${hostAfterQuit}`);
} catch (error) {
  record("执行完成", false, String(error).slice(0, 300));
} finally {
  await app?.close().catch(() => {});
}
await writeFile(path.join(evidence, "zeus-tray-e2e.json"), JSON.stringify(results, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(failed > 0 ? 1 : 0);

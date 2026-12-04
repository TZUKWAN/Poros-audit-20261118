/**
 * 壳路径面板诊断：真实 Electron 壳 → 开 PPT 工作 → 读取 WebContentsView 的
 * 实际 URL（hash 是否带 zeusPanel）与页面内容（聊天空态? 侧栏隐藏?）+
 * 抓视图 console 错误。定位 probe（直连成功）与壳（失败）的差异。
 * 用法：node tests/e2e/zeus-shellpanel-debug.mjs
 */
import { randomBytes, randomInt } from "node:crypto";
import { createServer } from "node:net";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

if (process.platform !== "win32") throw new Error("Windows only");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const profile = "ide-test-" + randomBytes(6).toString("hex");
const state = path.join(process.env.LOCALAPPDATA, "Poros", profile);
const evidence = path.join(root, ".zeus-evidence", "shellpanel-" + profile);
await mkdir(evidence, { recursive: true });
await mkdir(state, { recursive: true });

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

let app;
const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitUntil = async (probe, timeoutMs, stepMs = 3000) => {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await probe();
    if (last) return last;
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
  return last;
};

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

  // 开 PPT 工作（默认独立窗口）
  // 决定性数据：点卡片前 dump 目录里 ppt 卡的 panelKey（前端 startWork 就用它）
  const catalogDump = await homePage.evaluate(async () => {
    const token = localStorage.getItem("poros-token");
    const response = await fetch("/api/zeus/modes", { headers: { authorization: "Bearer " + token } });
    const body = await response.json();
    return body.modes
      .filter((m) => !m.external)
      .map((m) => m.modeId + "→" + m.panelKey)
      .join(" | ");
  }).catch((e) => "fetch-failed: " + String(e).slice(0, 80));
  console.log("CATALOG_PANELKEYS:", catalogDump);
  results.push({ name: "目录 panelKey 数据", detail: catalogDump });

  const pptCard = homePage.locator("ul.grid > li", { hasText: "PPT" }).first();
  await pptCard.getByRole("button", { name: "开始工作" }).click();
  const attached = await waitUntil(
    () => app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((win) => win.contentView.children.length > 0)),
    180000,
  );
  record("工作视图附着", attached === true);

  // 视图不在 app.windows()（Electron 45）：经主进程 executeJavaScript 直接进视图上下文取状态
  const readView = () =>
    app.evaluate(async ({ BrowserWindow }) => {
      const views = BrowserWindow.getAllWindows().flatMap((win) => [...win.contentView.children]);
      const view = views[views.length - 1];
      if (!view) return null;
      const url = view.webContents.getURL();
      let inner = null;
      try {
        inner = await view.webContents.executeJavaScript(
          "(() => { const text = document.body?.textContent || ''; return { hash: location.hash, chatEmpty: text.includes('探索未至之境') || text.includes('Into the Unknown'), urania: text.includes('设计工作区') || text.includes('你想创作什么') || text.includes('Urania'), sidebarHidden: Boolean(document.querySelector('[data-zeus-hidden=\"host-nav\"]')), moduleLoader: typeof window.__ModuleLoader__ !== 'undefined', snippet: text.replace(/\s+/g, ' ').slice(0, 80) }; })()",
          true,
        );
      } catch (error) {
        inner = { execError: String(error).slice(0, 90) };
      }
      return { url: url.slice(0, 120), inner };
    }).catch((e) => ({ evalError: String(e).slice(0, 120) }));

  let last = null;
  for (let i = 0; i < 35; i += 1) {
    await sleep(2000);
    last = await readView();
    const inner = last?.inner;
    if (inner && (inner.urania || inner.chatEmpty) && i > 10) break;
  }
  console.log("VIEW_STATE:", JSON.stringify(last));
  const inner = last?.inner ?? {};
  record(
    "视图 URL 携带 zeusPanel hash",
    (last?.url ?? "").includes("zeusPanel=designcraft") || (inner.hash ?? "").includes("zeusPanel=designcraft"),
    `url=${last?.url ?? "?"} hash=${inner.hash ?? "?"}`,
  );
  record(
    "面板切中专业界面（非聊天空态）",
    inner.urania === true && inner.chatEmpty !== true,
    `urania=${inner.urania} chatEmpty=${inner.chatEmpty} snippet=${inner.snippet ?? ""}`,
  );
  record("嵌入态侧栏隐藏生效", inner.sidebarHidden === true, `=${inner.sidebarHidden}`);
  record("ModuleLoader 注入", inner.moduleLoader === true, `=${inner.moduleLoader}`);
} catch (error) {
  record("执行完成", false, String(error).slice(0, 300));
} finally {
  await app?.close().catch(() => {});
}
await writeFile(path.join(evidence, "shellpanel-debug.json"), JSON.stringify(results, null, 1));
const failed = results.filter((r) => r.ok === false).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(0);

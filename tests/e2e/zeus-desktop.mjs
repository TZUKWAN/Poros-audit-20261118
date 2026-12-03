/**
 * ZEUS 桌面壳端到端（真实 Electron，隐藏窗口）：
 * D06 默认独立窗口 / T08 新建 / T10 并行分区隔离 / T11 拆窗 / T12 关闭视图。
 * 用法：node tests/e2e/zeus-desktop.mjs
 */
import assert from "node:assert/strict";
import { randomBytes, randomInt } from "node:crypto";
import { createServer } from "node:net";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

if (process.platform !== "win32") throw new Error("The native ZEUS desktop targets Windows");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const profile = "ide-test-" + randomBytes(6).toString("hex");
const state = path.join(process.env.LOCALAPPDATA, "Poros", profile);
const evidence = path.join(root, ".zeus-evidence", "desktop-" + profile);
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
env.ZEUS_DSH_PROFILE = process.env.ZEUS_DSH_PROFILE || "zeus";

let app;
let workPage = null; // 第二个窗口（工作窗口）的页面
const errors = [];
const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};
const windowCount = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
/** 全窗口视图摘要（按 id 定位，避免依赖窗口顺序） */
const viewsSummary = () =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((win) => ({
      id: win.id,
      title: win.webContents.getURL().split("#")[1] ?? "/",
      views: win.contentView.children.length,
    })),
  );
/** 某窗口内视图数：按当前 URL 含 #/work 的窗口优先 */
const workViewCount = async () => {
  const summary = await viewsSummary();
  const workWin = summary.find((entry) => entry.title.startsWith("/work/"));
  return workWin ? workWin.views : summary[summary.length - 1]?.views ?? 0;
};
const partitionPathsOfWorkWindow = async () => {
  const summary = await viewsSummary();
  const workWin = summary.find((entry) => entry.title.startsWith("/work/"));
  const index = summary.indexOf(workWin);
  if (index < 0) return [];
  return app.evaluate(({ BrowserWindow }, i) => {
    const win = BrowserWindow.getAllWindows()[i];
    if (!win) return [];
    return win.contentView.children.map((view) => view.webContents.session.storagePath || "in-memory");
  }, index);
};
const capture = async (windowIndex, name) => {
  const png = await app.evaluate(
    ({ BrowserWindow }, i) =>
      BrowserWindow.getAllWindows()[i]
        ?.capturePage(undefined, { stayHidden: true, stayAwake: true })
        .then((image) => image.toPNG().toString("base64")) ?? "",
    windowIndex,
  );
  if (png) await writeFile(path.join(evidence, name), Buffer.from(png, "base64"));
};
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
  homePage.on("pageerror", (error) => errors.push("home: " + error.message.slice(0, 160)));

  // 1) ZEUS 首页为默认入口
  await homePage.getByRole("heading", { name: "选择模式，直接工作" }).waitFor({ timeout: 300000 });
  record("桌面默认进入 ZEUS 首页", true);
  await homePage.getByRole("tab", { name: /全部模式/ }).click();
  await homePage.waitForTimeout(600);
  const cards = await homePage.locator("ul.grid > li").count();
  record("目录卡片渲染", cards >= 6, `cards=${cards}`);
  await capture(0, "01-home.png");

  // 2) D06 默认独立窗口：开始工作 → 新窗口 + 其内附着 WebContentsView
  const pptCard = homePage.locator("ul.grid > li", { hasText: "PPT" }).first();
  await pptCard.getByRole("button", { name: "开始工作" }).click();
  const twoWindows = await waitUntil(async () => (await windowCount()) >= 2, 60000);
  if (!twoWindows) {
    // 失败诊断：桥存在性 + 错误横幅 + 宿主状态
    const bridge = await homePage.evaluate(() => ({
      hasDesktopBridge: typeof window.zeusDesktop === "object" && window.zeusDesktop?.isDesktop === true,
      hash: window.location.hash,
    }));
    const alerts = await homePage.locator("[role='alert']").allTextContents();
    const dshState = await homePage.evaluate(async () => {
      const token = localStorage.getItem("poros-token");
      const response = await fetch("/api/zeus/dsh", { headers: { authorization: `Bearer ${token}` } });
      const body = await response.json();
      return `${body.host?.state} url=${body.host?.url ? "yes" : "no"} err=${body.host?.lastError ?? "-"}`;
    }).catch((e) => "probe-failed: " + String(e).slice(0, 120));
    record(
      "新工作默认开独立窗口",
      false,
      `windows=1 bridge=${JSON.stringify(bridge)} alerts=${JSON.stringify(alerts)} dsh=${dshState}`,
    );
    throw new Error("工作窗口未创建，诊断信息见上一条");
  }
  record("新工作默认开独立窗口", true, `windows=${await windowCount()}`);
  // 等待新窗口的 chrome 页面就绪：按 URL 含 #/work/ 识别（windows() 会把
  // WebContentsView 的页面一并返回，last 不一定是 chrome 页）
  let workPageResolved = null;
  for (let i = 0; i < 30 && !workPageResolved; i += 1) {
    const windows = app.windows();
    workPageResolved =
      windows.find((w) => w.url().includes("#/work/")) ?? null;
    if (!workPageResolved) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (!workPageResolved) throw new Error("未能获取新窗口页面");
  workPage = workPageResolved;
  workPage.setDefaultTimeout(60000);
  workPage.on("pageerror", (error) => errors.push("work: " + error.message.slice(0, 160)));
  const attached = await waitUntil(async () => (await workViewCount()) >= 1, 180000);
  record("工作视图附着到新窗口", attached === true, `views=${JSON.stringify(await viewsSummary())}`);
  await capture(1, "02-work-window.png");

  // 3) T10 并行：＋新开 → 当前窗口新标签页（社会仿真）
  await workPage.getByRole("button", { name: "＋新开" }).click();
  const picker = workPage.getByRole("dialog", { name: "新开工作" });
  await picker.getByRole("button", { name: "当前窗口新标签页" }).click();
  await picker.locator("button", { hasText: "社会仿真" }).first().click();
  const twoViews = await waitUntil(async () => (await workViewCount()) >= 2, 120000);
  record("同窗口第二工作并行", twoViews === true, `views=${JSON.stringify(await viewsSummary())}`);
  const tabStrip = await workPage.getByRole("tablist", { name: "窗口内工作标签" }).count();
  record("多工作时显示标签区", tabStrip === 1);
  await capture(1, "03-two-works-one-window.png");

  // 4) 分区隔离
  const partitions = await partitionPathsOfWorkWindow();
  const distinct = partitions.length >= 2 && new Set(partitions).size === partitions.length;
  record("工作间存储分区隔离", distinct, partitions.join(" | "));

  // 5) T11 拆分为独立窗口
  const beforeWindows = await windowCount();
  await workPage.getByRole("button", { name: "更多" }).click();
  await workPage.getByRole("button", { name: "拆分为独立窗口" }).click();
  const afterWindows = await waitUntil(async () => (await windowCount()) > beforeWindows, 60000);
  record("拆分为独立窗口", afterWindows === true, `${beforeWindows}→${await windowCount()}`);
  await new Promise((resolve) => setTimeout(resolve, 8000));
  await capture(1, "04-after-detach.png");

  // 6) T12 关闭工作视图：数据保留可恢复
  await workPage.getByRole("button", { name: "更多" }).click();
  await workPage.getByRole("button", { name: "关闭工作视图" }).click();
  const closed = await waitUntil(async () => (await workViewCount()) <= 1, 30000);
  record("关闭工作视图", closed === true, `views=${JSON.stringify(await viewsSummary())}`);
  // 首页最近工作仍列出新工作
  await homePage.getByRole("heading", { name: "最近工作" }).waitFor({ timeout: 30000 });
  const recent = await homePage.locator("ul.divide-y > li").count();
  record("关闭后最近工作保留", recent >= 2, `最近 ${recent} 条`);

  const ownErrors = errors.filter((e) => !e.includes("invariant=130"));
  record("桌面壳页面错误", ownErrors.length === 0, ownErrors.slice(0, 3).join(" | ") || "0 条");
} catch (error) {
  let diag = String(error).slice(0, 400);
  if (workPage) {
    try {
      const url = workPage.url();
      const headings = await workPage.locator("h1,h2").allTextContents();
      diag += ` | url=${url} headings=${JSON.stringify(headings.slice(0, 5))}`;
    } catch {}
  }
  record("执行完成", false, diag);
} finally {
  await app?.close().catch(() => {});
}
await writeFile(path.join(evidence, "zeus-desktop-e2e.json"), JSON.stringify(results, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(failed > 0 ? 1 : 0);

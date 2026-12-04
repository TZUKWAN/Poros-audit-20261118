/**
 * 规范重点专项：「两份 PPT + 一项仿真」并行不串用（真实 Electron，隐藏窗口）。
 * PPT-A 默认独立窗口 → 同窗口新标签开 PPT-B（同模式不同工作）→ 独立窗口开社会仿真-C。
 * 断言：三工作同时存活、zeusWork 各不相同、session partition 互不相通、
 *       两份 PPT 的面板 key 同为 designcraft 但指向不同工作、关闭其一其余存活。
 * 用法：node tests/e2e/zeus-parallel.mjs
 */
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
const evidence = path.join(root, ".zeus-evidence", "parallel-" + profile);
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
const errors = [];
const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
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
/** 所有窗口内工作视图的（zeusWork, zeusPanel, partition）清单 */
const workViews = () =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().flatMap((win) =>
      win.contentView.children.map((view) => {
        const url = view.webContents.getURL();
        const hash = new URL(url).hash;
        const params = new URLSearchParams(hash.replace(/^#/, ""));
        return {
          zeusWork: params.get("zeusWork") ?? "",
          zeusPanel: params.get("zeusPanel") ?? "",
          partition: view.webContents.session.storagePath || "in-memory",
        };
      }),
    ),
  );
const chromePages = () => app.windows().filter((w) => w.url().includes("#/work/"));
/** 在指定 chrome 页上通过 ＋新开 打开一个模式 */
const openAdditionalWork = async (page, placement, cardText) => {
  await page.getByRole("button", { name: "＋新开" }).click();
  const picker = page.getByRole("dialog", { name: "新开工作" });
  await picker.getByRole("button", { name: placement }).click();
  await picker.locator("button", { hasText: cardText }).first().click();
};
const capture = async (name) => {
  const png = await app.evaluate(
    ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().includes("#/work/"))
        ?.capturePage(undefined, { stayHidden: true, stayAwake: true })
        .then((image) => image.toPNG().toString("base64")) ?? "",
  );
  if (png) await writeFile(path.join(evidence, name), Buffer.from(png, "base64"));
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
  await homePage.getByRole("heading", { name: "选择模式，直接工作" }).waitFor({ timeout: 300000 });

  // 1) PPT 工作A：默认独立窗口
  const pptCard = homePage.locator("ul.grid > li", { hasText: "PPT" }).first();
  await pptCard.getByRole("button", { name: "开始工作" }).click();
  const aAttached = await waitUntil(async () => (await workViews()).length >= 1, 180000);
  record("PPT-A 独立窗口附着", aAttached === true, JSON.stringify(await workViews()));

  // 2) 同窗口新标签开 PPT-B（同模式、不同工作实例）
  const workA = chromePages()[0];
  workA.setDefaultTimeout(60000);
  workA.on("pageerror", (error) => errors.push("workA: " + error.message.slice(0, 160)));
  await openAdditionalWork(workA, "当前窗口新标签页", "PPT");
  const bAttached = await waitUntil(async () => (await workViews()).length >= 2, 120000);
  record("PPT-B 同窗口新标签附着", bAttached === true, `views=${(await workViews()).length}`);

  // 3) 独立窗口开社会仿真-C
  await openAdditionalWork(workA, "独立窗口", "社会仿真");
  const threeViews = await waitUntil(async () => (await workViews()).length >= 3, 120000);
  record("仿真-C 独立窗口附着（三工作并存）", threeViews === true, `views=${(await workViews()).length}`);
  await capture("01-three-parallel-works.png");

  // 4) 并行不串用核心断言
  const views = await workViews();
  const workIds = views.map((v) => v.zeusWork);
  const partitions = views.map((v) => v.partition);
  record("三工作 zeusWork 互不相同", new Set(workIds).size === 3 && workIds.every(Boolean), workIds.join(" | "));
  record("三工作 session partition 互不相通", new Set(partitions).size === 3, partitions.join(" | "));
  const pptViews = views.filter((v) => v.zeusPanel === "designcraft");
  record(
    "两份 PPT 同面板键、各属不同工作",
    pptViews.length === 2 && new Set(pptViews.map((v) => v.zeusWork)).size === 2,
    JSON.stringify(pptViews),
  );
  const simView = views.find((v) => v.zeusWork && v.zeusPanel !== "designcraft");
  record("仿真工作面板键与 PPT 不同", Boolean(simView), `panel=${simView?.zeusPanel ?? "-"}`);

  // 5) 关闭其中一份 PPT（在 A 窗口：更多 → 关闭工作视图，作用于激活标签）
  const beforeClose = new Set(workIds);
  await workA.getByRole("button", { name: "更多" }).click();
  await workA.getByRole("button", { name: "关闭工作视图" }).click();
  const afterClose = await waitUntil(async () => (await workViews()).length <= 2, 30000);
  const remaining = await workViews();
  const closedOne = remaining.length === 2 && remaining.every((v) => beforeClose.has(v.zeusWork));
  record("关闭一个工作，其余两个存活", afterClose === true && closedOne, JSON.stringify(remaining.map((v) => v.zeusWork)));
  const remainingPartitions = remaining.map((v) => v.partition);
  record("剩余工作分区仍互不相通", new Set(remainingPartitions).size === 2, remainingPartitions.join(" | "));
  await capture("02-after-close-one.png");

  const ownErrors = errors.filter((e) => !e.includes("invariant=130"));
  record("桌面壳页面错误", ownErrors.length === 0, ownErrors.slice(0, 3).join(" | ") || "0 条");
} catch (error) {
  let diag = String(error).slice(0, 400);
  try {
    diag += ` | views=${JSON.stringify(await workViews())}`;
  } catch {}
  record("执行完成", false, diag);
} finally {
  await app?.close().catch(() => {});
}
await writeFile(path.join(evidence, "zeus-parallel-e2e.json"), JSON.stringify(results, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(failed > 0 ? 1 : 0);

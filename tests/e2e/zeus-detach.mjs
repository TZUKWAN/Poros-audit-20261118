/**
 * 工作身份一致性专项（真实 Electron，隐藏窗口）：
 * 1) 同窗口切换标签 → chrome 页路由（#/work/<id>）与激活视图指向同一工作；
 * 2) 拆分为独立窗口 → WebContentsView 原样迁移（URL 保持、不重建），草稿/选区不丢；
 * 3) 迁移后分区仍按工作隔离。
 * 用法：node tests/e2e/zeus-detach.mjs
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
const evidence = path.join(root, ".zeus-evidence", "detach-" + profile);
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
/** 每窗口：chrome URL hash + 各视图（zeusWork, url, partition） */
const windowsDump = () =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((win) => ({
      id: win.id,
      hash: (() => {
        try {
          return new URL(win.webContents.getURL()).hash;
        } catch {
          return "";
        }
      })(),
      views: win.contentView.children.map((view) => {
        const raw = view.webContents.getURL();
        let zeusWork = "";
        try {
          const params = new URLSearchParams(new URL(raw).hash.replace(/^#/, ""));
          zeusWork = params.get("zeusWork") ?? "";
        } catch {
          zeusWork = "";
        }
        return {
          zeusWork,
          url: raw,
          partition: view.webContents.session.storagePath || "in-memory",
        };
      }),
    })),
  );
const chromePages = () => app.windows().filter((w) => w.url().includes("#/work/"));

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

  // 1) PPT-A 独立窗口
  const pptCard = homePage.locator("ul.grid > li", { hasText: "PPT" }).first();
  await pptCard.getByRole("button", { name: "开始工作" }).click();
  await waitUntil(async () => (await windowsDump()).some((w) => w.views.length >= 1), 180000);

  // 2) 同窗口新标签开仿真-B
  const workA = chromePages()[0];
  workA.setDefaultTimeout(60000);
  await workA.getByRole("button", { name: "＋新开" }).click();
  const picker = workA.getByRole("dialog", { name: "新开工作" });
  await picker.getByRole("button", { name: "当前窗口新标签页" }).click();
  await picker.locator("button", { hasText: "社会仿真" }).first().click();
  const twoViews = await waitUntil(async () => {
    const dump = await windowsDump();
    return dump.find((w) => w.views.length >= 2) ?? null;
  }, 120000);
  const hostWindow = twoViews;
  record("同窗口两工作并存", Boolean(hostWindow), JSON.stringify(hostWindow?.views.map((v) => v.zeusWork)));

  // 后开的工作（仿真-B）是激活标签：迁移前记录其视图 URL
  const bEntry = hostWindow.views.find((v) => v.zeusWork && v.zeusWork !== hostWindow.views[0]?.zeusWork)
    ?? hostWindow.views[hostWindow.views.length - 1];
  const bUrlBefore = bEntry?.url ?? "";
  const bWorkId = bEntry?.zeusWork ?? "";
  const aWorkId = hostWindow.views.find((v) => v.zeusWork !== bWorkId)?.zeusWork ?? "";

  // 3) 同窗口切到第一个标签（PPT-A）→ chrome hash 应指向 A（顶栏=视图同一工作）
  await workA.getByRole("tablist", { name: "窗口内工作标签" }).getByRole("tab").first().click();
  const hashSwitched = await waitUntil(async () => {
    const dump = await windowsDump();
    const win = dump.find((w) => w.id === hostWindow.id);
    return win?.hash.includes(encodeURIComponent(aWorkId)) ?? false;
  }, 20000, 1000);
  record("同窗口切标签：顶栏路由跟随激活工作", hashSwitched, `期望=${aWorkId.slice(-6)} hash=${(await windowsDump()).find((w) => w.id === hostWindow.id)?.hash}`);
  // 4) 切回 B 标签 → 拆分为独立窗口（视图迁移）
  await workA.getByRole("tablist", { name: "窗口内工作标签" }).getByRole("tab").nth(1).click();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const beforeWindows = (await windowsDump()).length;
  await workA.getByRole("button", { name: "更多" }).click();
  await workA.getByRole("button", { name: "拆分为独立窗口" }).click();
  const afterWindows = await waitUntil(async () => (await windowsDump()).length > beforeWindows, 60000);
  record("拆分为独立窗口", afterWindows === true, `${beforeWindows}→${(await windowsDump()).length}`);
  await new Promise((resolve) => setTimeout(resolve, 4000));

  const afterDump = await windowsDump();
  const migrated = afterDump.find((w) => w.views.some((v) => v.url === bUrlBefore));
  record(
    "视图原样迁移（URL 保持、未重建）",
    Boolean(migrated),
    `迁移窗口 views=${JSON.stringify(migrated?.views.map((v) => ({ w: v.zeusWork.slice(-6), url: v.url.slice(-46) })))}`,
  );
  const remaining = afterDump.filter((w) => w.id !== migrated?.id);
  const bGoneFromOrigin = remaining.every((w) => w.views.every((v) => v.zeusWork !== bWorkId));
  record("原窗口不再持有该视图", bGoneFromOrigin, JSON.stringify(remaining.map((w) => w.views.map((v) => v.zeusWork.slice(-6)))));
  const partitions = afterDump.flatMap((w) => w.views.map((v) => v.partition));
  record("迁移后分区仍按工作隔离", new Set(partitions).size === partitions.length, partitions.join(" | "));
} catch (error) {
  let diag = String(error).slice(0, 400);
  try {
    diag += ` | ${JSON.stringify(await windowsDump()).slice(0, 300)}`;
  } catch {}
  record("执行完成", false, diag);
} finally {
  await app?.close().catch(() => {});
}
await writeFile(path.join(evidence, "zeus-detach-e2e.json"), JSON.stringify(results, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(failed > 0 ? 1 : 0);

/** 安装版 ZEUS 冒烟验收：对已安装的 ZEUS.exe 做隐藏启动 → 首页 → 开工作。 */
import { randomBytes, randomInt } from "node:crypto";
import { createServer } from "node:net";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright-core";

const installedExe = process.env.ZEUS_INSTALLED_EXE || path.join(process.env.LOCALAPPDATA, "Programs", "ZEUS", "ZEUS.exe");
const root = process.cwd();
const profile = "ide-test-" + randomBytes(6).toString("hex");
const state = path.join(process.env.LOCALAPPDATA, "Poros", profile);
await mkdir(state, { recursive: true });
const evidence = path.join(root, ".zeus-evidence", "installed-" + profile);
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

const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};
let app;
try {
  app = await electron.launch({
    executablePath: installedExe,
    args: ["--poros-headless"],
    cwd: path.dirname(installedExe),
    env,
    timeout: 240000,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(60000);
  await page.getByRole("heading", { name: "选择模式，直接工作" }).waitFor({ timeout: 300000 });
  record("安装版启动进入 ZEUS 首页", true);
  await page.getByRole("tab", { name: /全部模式/ }).click();
  await page.waitForTimeout(800);
  const cards = await page.locator("ul.grid > li").count();
  record("安装版目录渲染", cards >= 6, `cards=${cards}`);
  const png = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString("base64"),
  );
  await writeFile(path.join(evidence, "installed-home.png"), Buffer.from(png, "base64"));
  record("截图证据", true, path.join(evidence, "installed-home.png"));
} catch (error) {
  record("安装版验收", false, String(error).slice(0, 300));
} finally {
  await app?.close().catch(() => {});
}
await writeFile(path.join(evidence, "installed-smoke.json"), JSON.stringify(results, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(failed > 0 ? 1 : 0);

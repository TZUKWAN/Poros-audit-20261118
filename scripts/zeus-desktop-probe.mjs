/** 桌面端开始工作失败诊断探针：点击卡片后抓错误横幅/宿主状态/日志尾部。 */
import { randomBytes, randomInt } from "node:crypto";
import { createServer } from "node:net";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const profile = "ide-test-" + randomBytes(6).toString("hex");
const state = path.join(process.env.LOCALAPPDATA, "Poros", profile);
await import("node:fs/promises").then((fs) => fs.mkdir(state, { recursive: true }));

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

const app = await electron.launch({
  executablePath: path.resolve(root, "desktop/node_modules/electron/dist/electron.exe"),
  args: [path.join(root, "desktop/ide/main.cjs"), "--poros-headless"],
  cwd: root,
  env,
  timeout: 180000,
});
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(60000);
  await page.getByRole("heading", { name: "选择模式，直接工作" }).waitFor({ timeout: 300000 });
  const pptCard = page.locator("ul.grid > li", { hasText: "PPT" }).first();
  await pptCard.getByRole("button", { name: "开始工作" }).click();
  await page.waitForTimeout(45000);
  const alert = await page.locator("[role='alert']").allTextContents();
  console.log("ALERT:", JSON.stringify(alert));
  // 从页面侧直接打 API 看宿主状态（页面同源，带 localStorage token）
  const dsh = await page.evaluate(async () => {
    const token = localStorage.getItem("poros-token");
    const response = await fetch("/api/zeus/dsh", { headers: { authorization: `Bearer ${token}` } });
    return response.json();
  });
  console.log("DSH:", JSON.stringify(dsh.host));
  const start = await page.evaluate(async () => {
    const token = localStorage.getItem("poros-token");
    const response = await fetch("/api/zeus/dsh/start", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    return { status: response.status, body: await response.text() };
  });
  console.log("START:", JSON.stringify(start).slice(0, 600));
  const log = await readFile(path.join(state, "desktop.log"), "utf8");
  console.log("LOG_TAIL:", log.slice(-1200));
} finally {
  await app.close().catch(() => {});
}

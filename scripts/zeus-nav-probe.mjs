/** 导航来源探针：监听窗口2 主框架导航事件，定位谁把 chrome 页面导到 DSH。 */
import { randomBytes, randomInt } from "node:crypto";
import { createServer } from "node:net";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright-core";

const root = process.cwd();
const profile = "ide-test-" + randomBytes(6).toString("hex");
const state = path.join(process.env.LOCALAPPDATA, "Poros", profile);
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

const app = await electron.launch({
  executablePath: path.resolve(root, "desktop/node_modules/electron/dist/electron.exe"),
  args: [path.join(root, "desktop/ide/main.cjs"), "--poros-headless"],
  cwd: root,
  env,
  timeout: 180000,
});
const navLog = [];
await app.evaluate(({ app: electronApp, WebContents }) => {
  electronApp.on("web-contents-created", (_event, contents) => {
    const tag = () => (contents.getType() === "webContentsView" ? "VIEW" : "WINDOW-PAGE");
    contents.on("did-navigate", (event, url) =>
      navLog.push(`did-navigate ${tag()} -> ${url.slice(0, 110)}`),
    );
    contents.on("did-navigate-in-page", (event, url, isMain) =>
      navLog.push(`in-page ${tag()} main=${isMain} -> ${url.slice(0, 110)}`),
    );
    contents.on("will-navigate", (event, url) =>
      navLog.push(`will-navigate ${tag()} -> ${url.slice(0, 110)} prevented=${event.defaultPrevented}`,
      ),
    );
  });
});
try {
  const homePage = await app.firstWindow();
  homePage.setDefaultTimeout(60000);
  await homePage.getByRole("heading", { name: "选择模式，直接工作" }).waitFor({ timeout: 300000 });
  await homePage.getByRole("tab", { name: /全部模式/ }).click();
  const pptCard = homePage.locator("ul.grid > li", { hasText: "PPT" }).first();
  await pptCard.getByRole("button", { name: "开始工作" }).click();
  await new Promise((r) => setTimeout(r, 60000));
  const summary = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((win) => ({
      id: win.id,
      url: win.webContents.getURL().slice(0, 110),
      views: win.contentView.children.length,
    })),
  );
  console.log("WINDOWS:", JSON.stringify(summary, null, 1));
  console.log("NAV LOG:");
  for (const line of navLog) console.log(" ", line);
} catch (error) {
  console.log("ERR:", String(error).slice(0, 200));
  console.log("NAV LOG:");
  for (const line of navLog) console.log(" ", line);
} finally {
  await app.close().catch(() => {});
}

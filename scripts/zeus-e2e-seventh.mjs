/**
 * T06 第七外部模式完整验收：免改外壳进入目录 → 作为工作打开原生面板 →
 * 面板内真实调用本插件注册的宿主路由。
 * 前置：dev server 运行中；zeus 档案已装 zeus-seventh-mode。
 * 用法：node scripts/zeus-e2e-seventh.mjs http://127.0.0.1:8790
 */
import { chromium } from "playwright-core";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const baseUrl = process.argv[2] || "http://127.0.0.1:8790";
const evidenceDir = path.join(process.cwd(), ".zeus-evidence");
mkdirSync(evidenceDir, { recursive: true });
const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};

const loginFile = path.join(process.env.LOCALAPPDATA || "", "Poros", "ide", "owner-login.txt");
const fields = Object.fromEntries(
  readFileSync(loginFile, "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const index = line.indexOf(":");
      return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
    }),
);
const login = await fetch(baseUrl + "/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    organizationId: fields.Organization || fields["组织 ID"],
    email: fields.Email || fields["邮箱"],
    password: fields.Password || fields["密码"],
  }),
});
const token = (await login.json()).token;
if (!token) {
  record("登录", false);
  process.exit(1);
}

// 1) 目录 API：第七模式作为外部模式存在，且不是写死六项的产物
const catalog = await (await fetch(`${baseUrl}/api/zeus/modes`, { headers: { authorization: `Bearer ${token}` } })).json();
const seventh = catalog.modes?.find((m) => m.modeId === "ext-zeus-seventh-mode");
record(
  "目录含第七外部模式",
  Boolean(seventh) && seventh.external === true && seventh.availability === "ready",
  seventh ? `source=${seventh.sourcePluginId} v${seventh.sourceVersion}` : "未找到",
);

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 150)));
  await page.addInitScript((v) => localStorage.setItem("poros-token", v), token);
  await page.goto(`${baseUrl}/#/home`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=选择模式，直接工作", { timeout: 30000 });
  await page.getByRole("tab", { name: /全部模式/ }).click();
  await page.waitForTimeout(500);

  // 2) 首页卡片 → 开始工作（无需任何外壳改动；工作走通用路径）
  const seventhCard = page.locator("ul.grid > li", { hasText: "第七模式" }).first();
  await seventhCard.getByRole("button", { name: "打开" }).click();
  let iframeOk = false;
  try {
    await page.waitForSelector("iframe[title='模式专业界面']", { timeout: 180000 });
    iframeOk = true;
  } catch {}
  record("第七模式工作打开", iframeOk, iframeOk ? "iframe 已装载" : "180s 未装载");
  if (!iframeOk) throw new Error("面板未装载");
  await page.waitForTimeout(15000); // DSH 客户端 + 面板注册 + zeusPanel 打开
  // 兜底：若首启说明仍在，点击 Continue（桥接插件通常已自动处理）
  try {
    const cont = frame.getByRole("button", { name: /^Continue$/i });
    if ((await cont.count()) > 0) await cont.click({ timeout: 3000 });
  } catch {}

  // 3) 面板内容 = 第七模式专业界面（跨源不可读 DOM → 用其宿主路由验证真实执行）
  const frameSrc = await page.locator("iframe[title='模式专业界面']").getAttribute("src");
  record("面板指向 DSH 宿主", /127\.0\.0\.1:\d+/.test(frameSrc ?? ""), frameSrc?.split("?")[0]);
  await page.screenshot({ path: path.join(evidenceDir, "work-seventh.png") });

  // 4) 面板内执行真实调用：在 iframe 内点「执行真实调用」
  const frame = page.frameLocator("iframe[title='模式专业界面']");
  const echoButton = frame.getByRole("button", { name: /执行真实调用/ });
  const buttonVisible = (await echoButton.count()) > 0;
  record("第七模式专业界面渲染", buttonVisible, buttonVisible ? "按钮可见" : "按钮未出现（面板尚未选中）");
  if (buttonVisible) {
    await echoButton.click();
    await frame.getByText(/第七模式-\d+/).first().waitFor({ timeout: 15000 });
    const entryText = await frame.getByText(/第七模式-\d+/).first().textContent();
    record("面板真实执行回显", /第七模式-\d+/.test(entryText ?? ""), entryText ?? "");
    await page.screenshot({ path: path.join(evidenceDir, "work-seventh-exec.png") });
  }
  record("页面控制台错误", errors.length === 0, errors.slice(0, 3).join(" | ") || "0 条");
} finally {
  await browser.close();
}
writeFileSync(path.join(evidenceDir, "zeus-seventh-e2e.json"), JSON.stringify(results, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(failed > 0 ? 1 : 0);

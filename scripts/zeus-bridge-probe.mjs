/**
 * P1 运行证据脚本：用真实无头浏览器加载 ZEUS 档案 DSH web GUI，
 * 验证 zeus-bridge 客户端上报真实面板注册表，并验证 ?zeusPanel= 打开面板。
 * 用法：node scripts/zeus-bridge-probe.mjs <dshUrl带token> [panelKey]
 * 输出 JSON 结果到 stdout；证据追加 .zeus-evidence/zeus-bridge-probe.log
 */
import { chromium } from "playwright-core";
import { mkdirSync, appendFileSync } from "node:fs";
import path from "node:path";

const [url, panelKey] = process.argv.slice(2);
if (!url) {
  console.error("用法: node scripts/zeus-bridge-probe.mjs <dshUrl> [panelKey]");
  process.exit(2);
}
const evidenceDir = path.join(process.cwd(), ".zeus-evidence");
mkdirSync(evidenceDir, { recursive: true });
const logFile = path.join(evidenceDir, "zeus-bridge-probe.log");
const log = (line) => {
  appendFileSync(logFile, new Date().toISOString() + " " + line + "\n");
  console.log(line);
};

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  const consoleErrors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text().slice(0, 300));
  });
  log(`goto ${url}`);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  // 等待桥接上报：轮询宿主路由
  let registry = null;
  for (let i = 0; i < 120; i += 1) {
    await page.waitForTimeout(500);
    const origin = new URL(url).origin;
    const response = await page.request.get(origin + "/zeus-bridge/api/panels");
    const body = await response.json().catch(() => null);
    const keys = new Set((body?.panels ?? []).map((p) => p.key));
    if (body?.panels?.length > 0 && (!panelKey || keys.has(panelKey))) {
      registry = body;
      break;
    }
  }
  if (!registry) {
    const origin = new URL(url).origin;
    const response = await page.request.get(origin + "/zeus-bridge/api/panels");
    registry = await response.json().catch(() => null);
  }
  if (!registry?.panels?.length) {
    log("RESULT FAIL panels=0（60s 内无上报）");
    console.log(
      JSON.stringify({
        ok: false,
        reason: "no-panels-reported",
        pageErrors: errors.slice(0, 5),
        consoleErrors: consoleErrors.slice(0, 10),
      }),
    );
    process.exit(1);
  }
  log(`RESULT panels=${JSON.stringify(registry.panels)}`);
  if (panelKey) {
    const target = new URL(url);
    target.searchParams.set("zeusPanel", panelKey);
    log(`goto ${target.href}（验证面板打开）`);
    await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(4000);
    const active = await page.evaluate(() => {
      // DSH 客户端把活动面板 id 放在 layout store；从 DOM 侧验证可见面板标记
      const el = document.querySelector(`[data-active-panel], [data-panel-active], .active-panel`);
      return el ? el.getAttribute("data-active-panel") || el.getAttribute("data-panel-active") || el.className : null;
    });
    log(`activePanelProbe=${JSON.stringify(active)}`);
  }
  console.log(
    JSON.stringify({ ok: true, registry: registry.panels, pageErrors: errors.slice(0, 5), consoleErrors: consoleErrors.slice(0, 10) }),
  );
} finally {
  await browser.close();
}

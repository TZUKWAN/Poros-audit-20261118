/**
 * 嵌入态验证：真实宿主 + zeusWork hash → zeus-bridge 应
 * 1) 隐藏 DSH 全局侧栏；2) 不出现「登录 DeepSeek」引导；
 * 3) dayan 面板的「启动工作台后端」自动点击（无需手动）。
 * 用法：node scripts/zeus-embed-probe.mjs [panelKey]
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const panelKey = process.argv[2] || "dayan";
const root = process.cwd();
const home = path.join(process.env.LOCALAPPDATA, "Zeus", "dsh-home");
mkdirSync(home, { recursive: true });
const bin = path.join(root, "vendor", "dsh-cli", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");

const child = spawn(process.env.ZEUS_DSH_NODE || "node", [bin, "--profile", "zeus", "--no-open"], {
  env: {
    ...process.env,
    DSH_HOME: home,
    ELECTRON_RUN_AS_NODE: "1",
    ZEUS_MAGPIE_API_KEY: process.env.ZEUS_MAGPIE_API_KEY || "local-gateway-no-auth",
  },
  windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"],
});
const url = await new Promise((resolve) => {
  let text = "";
  const onData = (chunk) => {
    text += chunk.toString();
    const match = text.match(/dsh web: (\S+)/);
    if (match) {
      child.stdout.off("data", onData);
      resolve(match[1]);
    }
  };
  child.stdout.on("data", onData);
  setTimeout(() => resolve(null), 90000);
});
if (!url) {
  console.log("FAIL: 宿主未启动");
  process.exit(1);
}
console.log("HOST:", url);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(url + `#zeusPanel=${panelKey}&zeusWork=probe-work-1`, { waitUntil: "domcontentloaded" });
// 轮询等应用渲染（token 握手 + bundle 装载 + 面板注册最多需数十秒）
for (let i = 0; i < 60; i += 1) {
  const ready = await page.evaluate(
    () =>
      Boolean(document.querySelector('[data-zeus-hidden="host-nav"]')) ||
      document.querySelectorAll("aside, [class*='sidebar' i]").length > 0 ||
      (document.body.textContent || "").includes("新会话"),
  );
  if (ready) break;
  await page.waitForTimeout(2000);
}
await page.waitForTimeout(12000);

const state = await page.evaluate(() => ({
  asideCount: document.querySelectorAll("aside").length,
  sidebarHidden: Boolean(document.querySelector('[data-zeus-hidden="host-nav"]')),
  signInText: (document.body.textContent || "").includes("登录 DeepSeek"),
  backendButton: [...document.querySelectorAll("button")].some(
    (el) => (el.textContent || "").trim() === "启动工作台后端",
  ),
  bodySnippet: (document.body.textContent || "").replace(/\s+/g, " ").slice(0, 260),
}));
const layout = await page.evaluate(() => {
  const t = document.querySelector('[data-zeus-hidden="host-nav"]');
  if (!t) return null;
  const parent = t.parentElement;
  const cs = parent ? getComputedStyle(parent) : null;
  const siblings = parent
    ? [...parent.children].map((el) => ({
        tag: el.tagName.toLowerCase(),
        cls: typeof el.className === "string" ? el.className.slice(0, 60) : "",
        w: Math.round(el.getBoundingClientRect().width),
        display: getComputedStyle(el).display,
      }))
    : [];
  const chain = [];
  let node = t;
  for (let up = 0; up < 7 && node && node !== document.body; up += 1) {
    const st = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    chain.push({
      up,
      tag: node.tagName.toLowerCase(),
      cls: typeof node.className === "string" ? node.className.slice(0, 50) : "",
      display: st.display,
      gridCols: st.gridTemplateColumns === "none" ? null : st.gridTemplateColumns?.slice(0, 60),
      padLeft: st.paddingLeft,
      w: Math.round(rect.width),
      x: Math.round(rect.x),
      children: node.children.length,
    });
    node = node.parentElement;
  }
  return {
    chain,
    parentDisplay: cs?.display,
    parentGridCols: cs?.gridTemplateColumns?.slice(0, 80),
    parentCls: typeof parent?.className === "string" ? parent.className.slice(0, 80) : "",
    hiddenW: Math.round(t.getBoundingClientRect().width),
    siblings,
  };
});
console.log("LAYOUT:", JSON.stringify(layout, null, 1));
const png = await page.screenshot({ fullPage: false });
writeFileSync("embed-probe.png", png);
console.log(JSON.stringify(state, null, 1));
const ok =
  state.sidebarHidden === true && !state.signInText && (panelKey !== "dayan" || !state.backendButton);
console.log("asideCount:", state.asideCount);
console.log(ok ? "PASS 嵌入态净化" : "FAIL 嵌入态未净化");
await browser.close();
child.kill();
process.exit(ok ? 0 : 1);

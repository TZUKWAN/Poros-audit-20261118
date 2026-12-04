/**
 * 侧栏 DOM 探测：起真实 DSH 宿主 → chromium 打开嵌入态（zeusWork hash）
 * → dump 侧栏容器特征（aside/class/固定左栏），为嵌入态导航收起提供准确选择器。
 * 用法：node scripts/zeus-sidebar-probe.mjs
 */
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const root = process.cwd();
const home = process.env.LOCALAPPDATA + "\\Zeus\\dsh-home";
mkdirSync(home, { recursive: true });

const nodeCandidates = [
  process.env.ZEUS_DSH_NODE,
  "node",
].filter(Boolean);
const bin = path.join(root, "vendor", "dsh-cli", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");

let child = null;
let url = null;
for (const nodeBin of nodeCandidates) {
  child = spawn(nodeBin, [bin, "--profile", "zeus", "--no-open"], {
    env: { ...process.env, DSH_HOME: home, ELECTRON_RUN_AS_NODE: "1" },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const started = Date.now();
  const line = await new Promise((resolve) => {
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
    child.stderr.on("data", (chunk) => {
      text += chunk.toString();
    });
    setTimeout(() => resolve(null), 90000);
    void started;
  });
  if (line) {
    url = line;
    break;
  }
  child.kill();
}
if (!url) {
  console.log("FAIL: 未能启动宿主");
  process.exit(1);
}
console.log("HOST:", url);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto(url + "#zeusPanel=designcraft&zeusWork=probe-work-1", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(15000);

const dump = await page.evaluate(() => {
  const describe = (el) => {
    if (!el || el === document.body) return null;
    const rect = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      cls: typeof el.className === "string" ? el.className.slice(0, 90) : "",
      aria: el.getAttribute("aria-label") || null,
      role: el.getAttribute("role") || null,
      rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
    };
  };
  const out = { asides: [], sidebarClasses: [], leftRail: [], topbars: [] };
  document.querySelectorAll("aside").forEach((el) => out.asides.push(describe(el)));
  document.querySelectorAll('[class*="sidebar" i], [class*="side-nav" i], [class*="sidenav" i]').forEach((el) =>
    out.sidebarClasses.push(describe(el)),
  );
  // 左侧竖栏：宽 < 340、高 > 60% 视口的元素
  document.querySelectorAll("body *").forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width > 60 && rect.width < 340 && rect.height > window.innerHeight * 0.6 && rect.x < 30)
      out.leftRail.push(describe(el));
  });
  document.querySelectorAll('[class*="topbar" i], header').forEach((el) => out.topbars.push(describe(el)));
  // 顶层直接子元素布局（找两栏结构）
  out.bodyChildren = [...document.body.children].map(describe);
  return out;
});
writeFileSync("sidebar-probe.json", JSON.stringify(dump, null, 1));
console.log("asides:", JSON.stringify(dump.asides));
console.log("sidebarClasses:", JSON.stringify(dump.sidebarClasses.slice(0, 4)));
console.log("leftRail:", JSON.stringify(dump.leftRail.slice(0, 4)));
console.log("topbars:", JSON.stringify(dump.topbars.slice(0, 4)));
console.log("bodyChildren:", JSON.stringify(dump.bodyChildren, null, 0).slice(0, 1200));
await browser.close();
child.kill();
rmSync("sidebar-probe.json", { force: true });

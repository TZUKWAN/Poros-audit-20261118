/**
 * PPT 工作闭环验收（真实 DSH + 真实模型）：创建工作 → 面板发指令 →
 * 模型经 designcraft 产出 PPTX（文件系统取证+zip 结构校验）→ 关闭后重开同一工作。
 * 手工画布编辑（拖拽/选区）属人工走查项，本脚本不覆盖。
 * 前置：dev server 运行中；Magpie 网关 127.0.0.1:3425 在线。
 * 用法：node scripts/zeus-e2e-ppt-loop.mjs http://127.0.0.1:8790
 */
import { chromium } from "playwright-core";
import { readFileSync, mkdirSync, writeFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const baseUrl = process.argv[2] || "http://127.0.0.1:8790";
const evidenceDir = path.join(process.cwd(), ".zeus-evidence");
mkdirSync(evidenceDir, { recursive: true });
const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
const authed = (path_, init) =>
  fetch(baseUrl + path_, { ...init, headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}) } });

/** 档案目录下最近 maxAgeMs 内新增的 .pptx（模型产物取证） */
function newestPptx(maxAgeMs) {
  const roots = [
    path.join(process.env.LOCALAPPDATA || "", "Zeus", "dsh-home"),
    process.cwd(),
  ];
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 6) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (["node_modules", ".git", "Partitions"].includes(entry.name)) continue;
        walk(full, depth + 1);
      } else if (entry.name.toLowerCase().endsWith(".pptx")) {
        try {
          const mtime = statSync(full).mtimeMs;
          if (Date.now() - mtime < maxAgeMs) found.push({ file: full, mtime });
        } catch {}
      }
    }
  };
  for (const root of roots) walk(root, 0);
  found.sort((a, b) => b.mtime - a.mtime);
  return found[0]?.file ?? null;
}

function validatePptx(file, expectedSlides) {
  // PPTX = zip；不引依赖：slide 条目名在本地存储头中可按字节检索
  const buffer = readFileSync(file);
  const text = buffer.toString("latin1");
  const slides = new Set();
  for (const match of text.matchAll(/ppt\/slides\/slide(\d+)\.xml/g)) slides.add(match[1]);
  return { size: buffer.length, slides: slides.size, ok: slides.size >= expectedSlides && buffer.length > 10000 };
}

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.addInitScript((v) => localStorage.setItem("poros-token", v), token);
  await page.goto(`${baseUrl}/#/home`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=选择模式，直接工作", { timeout: 60000 });

  // 1) 创建 PPT 工作
  await page.getByRole("tab", { name: /全部模式/ }).click();
  const pptCard = page.locator("ul.grid > li", { hasText: "PPT" }).first();
  await pptCard.getByRole("button", { name: "开始工作" }).click();
  let frame = null;
  for (let i = 0; i < 90 && !frame; i += 1) {
    try {
      frame = page.frameLocator("iframe[title='模式专业界面']");
      await frame.locator("body").waitFor({ timeout: 2000 });
    } catch {
      frame = null;
    }
  }
  record("PPT 工作面板装载", Boolean(frame));
  if (!frame) throw new Error("面板未装载");
  // 等待 zeus-bridge 把面板定位到 designcraft（zeusPanel hash → selectPanel）：
  // 默认会话空态（Into the Unknown）= 未选中，此时发指令会进普通会话（假链路）
  let panelLocated = false;
  let diagText = "";
  for (let i = 0; i < 45 && !panelLocated; i += 1) {
    await sleep(2000);
    const probe = await page
      .evaluate(() => {
        const f = document.querySelector("iframe[title='模式专业界面']");
        const text = f?.contentDocument?.body?.textContent || "";
        return { unknown: text.includes("Into the Unknown"), snippet: text.replace(/\s+/g, " ").slice(0, 120), hash: f?.src ?? "" };
      })
      .catch(() => null);
    if (probe && !probe.unknown) {
      panelLocated = true;
    } else if (probe) {
      diagText = `hash=${probe.hash.slice(-60)} body="${probe.snippet}"`;
    }
  }
  record("designcraft 面板定位（非默认会话空态）", panelLocated, diagText || "已定位");
  if (!panelLocated) throw new Error("面板未定位到 designcraft——bundle/技能装载诊断见上一条 detail");

  // 2) 发真实指令（复用 DSH 对话输入区；中英 locale 都试）
  const prompt =
    "请创建一份 2 页的演示稿：第 1 页标题《ZEUS 验收测试》，第 2 页列出三行：创建工作、面板编辑、导出 PPTX。完成后把文件保存为 PPTX。";
  let typed = false;
  for (const selector of ["textarea", "[contenteditable='true']", "[role='textbox']"]) {
    const box = frame.locator(selector).first();
    try {
      await box.waitFor({ timeout: 4000 });
      await box.click();
      try {
        await box.fill(prompt);
      } catch {
        await box.type(prompt);
      }
      await page.keyboard.press("Enter");
      typed = true;
      break;
    } catch {}
  }
  record("面板发真实生成指令", typed);
  if (!typed) throw new Error("输入区未找到");

  // 3) 轮询等待 PPTX 产物（最长 6 分钟）
  let artifact = null;
  for (let i = 0; i < 200 && !artifact; i += 1) {
    await sleep(3000);
    artifact = newestPptx(20 * 60 * 1000);
  }
  record("模型产出 PPTX 文件", Boolean(artifact), artifact ?? "6 分钟内未出现");
  if (artifact) {
    const verdict = validatePptx(artifact, 2);
    record("PPTX 结构有效（含≥2页）", verdict.ok, `${(verdict.size / 1024).toFixed(0)}KB slides=${verdict.slides}`);
    // 留档证据
    writeFileSync(path.join(evidenceDir, "ppt-loop-artifact.txt"), `${artifact}\nsize=${verdict.size} slides=${verdict.slides}\n`, "utf8");
  }

  // 4) 关闭工作 → 最近工作重开同一工作
  const works = await (await authed("/api/zeus/works")).json();
  const pptWork = works.works?.[0];
  record("工作已落库", Boolean(pptWork && pptWork.modeId === "ppt"), `id=${pptWork?.id ?? "-"}`);
  if (pptWork) {
    await page.goto(`${baseUrl}/#/home`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("text=最近工作", { timeout: 30000 });
    const recent = page.locator("ul.divide-y > li", { hasText: pptWork.title.slice(0, 8) }).first();
    await recent.getByRole("button").first().click();
    let reopened = false;
    for (let i = 0; i < 60 && !reopened; i += 1) {
      try {
        await page.frameLocator("iframe[title='模式专业界面']").locator("body").waitFor({ timeout: 2000 });
        reopened = true;
      } catch {}
    }
    record("关闭后从最近工作重开同一工作", reopened, `url=${page.url().slice(0, 80)}`);
  }
  await page.screenshot({ path: path.join(evidenceDir, "ppt-loop-final.png") });
} catch (error) {
  record("执行完成", false, String(error).slice(0, 300));
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(failed > 0 ? 1 : 0);

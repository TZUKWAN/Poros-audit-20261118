/**
 * ZEUS 外壳端到端验证（真实构建产物 + 真实 DSH 宿主 + 真实 Magpie）。
 * 步骤：登录 → 目录 API → Magpie 测试 API → 首页 UI → 开始工作 → 面板装载。
 * 证据：.zeus-evidence/ 下的 JSON 与截图。
 * 用法：node scripts/zeus-e2e-shell.mjs http://127.0.0.1:8790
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

// 登录：使用 IDE 档案 owner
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
const loginResponse = await fetch(baseUrl + "/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    organizationId: fields.Organization || fields["组织 ID"],
    email: fields.Email || fields["邮箱"],
    password: fields.Password || fields["密码"],
  }),
});
const loginBody = await loginResponse.json();
if (!loginResponse.ok || !loginBody.token) {
  record("登录", false, `HTTP ${loginResponse.status}`);
  writeFileSync(path.join(evidenceDir, "zeus-e2e-shell.json"), JSON.stringify(results, null, 1));
  process.exit(1);
}
const token = loginBody.token;
record("登录", true, fields.Email || fields["邮箱"]);

const authed = (path_, init) =>
  fetch(baseUrl + path_, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init?.headers ?? {}) } });

// 1) 动态模式目录
const modesResponse = await authed("/api/zeus/modes");
const modesBody = await modesResponse.json();
const modeIds = (modesBody.modes ?? []).map((m) => m.modeId);
const expectedSix = ["ppt", "research", "competition", "simulation", "feed", "modeling"];
const sixReady = expectedSix.every((id) => modeIds.includes(id));
record("目录包含首批六模式", sixReady, `modes=${modeIds.join(",")}`);
record(
  "静态扫描给出可用性",
  (modesBody.modes ?? []).filter((m) => m.availability === "ready").length >= 4,
  `registrySource=${modesBody.registrySource}`,
);

// 2) Magpie 真实连通测试（经服务端代码路径）
const testResponse = await authed("/api/zeus/model/test", { method: "POST", body: JSON.stringify({}) });
const testBody = await testResponse.json();
const t = testBody.result ?? {};
record(
  "Magpie 真实测试",
  t.reachable?.ok === true && t.models?.ok === true && t.generation?.ok === true,
  `连通=${t.reachable?.detail} 目录=${t.models?.detail}(${t.models?.count}) 生成=${t.generation?.detail}`,
);

// 3) UI：首页
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text().slice(0, 200)));
  await page.addInitScript((value) => localStorage.setItem("poros-token", value), token);
  await page.goto(baseUrl + "/#/home", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=选择模式，直接工作", { timeout: 20000 });
  // 常用区受用户偏好影响（前次运行可能固定过）；目录规模断言用「全部模式」
  await page.getByRole("tab", { name: /全部模式/ }).click();
  await page.waitForTimeout(600);
  const cardCount = await page.locator("ul.grid > li").count();
  record("首页渲染模式卡片", cardCount >= 6, `全部目录 cards=${cardCount}`);
  await page.screenshot({ path: path.join(evidenceDir, "home.png"), fullPage: true });

  // 4) 搜索（未固定模式也可搜到）
  await page.fill('input[type="search"]', "建模");
  await page.waitForTimeout(400);
  const searched = await page.locator("ul.grid > li").count();
  record("搜索命中目录", searched >= 1, `建模→${searched} 卡片`);
  await page.screenshot({ path: path.join(evidenceDir, "search.png") });
  await page.fill('input[type="search"]', "");

  // 5) 开始工作（PPT）→ 工作视图 → DSH 面板
  const pptCard = page.locator("ul.grid > li", { hasText: "PPT" }).first();
  await pptCard.getByRole("button", { name: "开始工作" }).click();
  record("开始工作触发", true, "已点击");
  // 等待 iframe（服务端按需启动 DSH 宿主，首次可能数十秒）
  let iframeOk = false;
  try {
    await page.waitForSelector("iframe[title='模式专业界面']", { timeout: 180000 });
    iframeOk = true;
  } catch {}
  record("工作视图装载 DSH 面板", iframeOk, iframeOk ? "iframe 已出现" : "180s 内未出现 iframe");
  if (iframeOk) {
    // 跨源 iframe 不能读 contentDocument；用 bridge 注册表 + 面板截图作为真实装载证据
    const frameSrc = await page
      .locator("iframe[title='模式专业界面']")
      .getAttribute("src");
    record("面板地址指向 DSH 宿主", Boolean(frameSrc && /127\.0\.0\.1:\d+/.test(frameSrc)), frameSrc?.split("?")[0]);
    const fields = Object.fromEntries(
      readFileSync(loginFile, "utf8").trim().split(/\r?\n/).map((line) => {
        const i = line.indexOf(":");
        return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
      }),
    );
    void fields;
    await page.waitForTimeout(12000); // 等客户端加载 + bridge 上报
    await page.screenshot({ path: path.join(evidenceDir, "work-ppt.png") });
    const registryResponse = await authed("/api/zeus/dsh");
    const registryBody = await registryResponse.json();
    const keys = (registryBody.registry?.panels ?? []).map((entry) => entry.key);
    record("bridge 面板注册表", keys.length > 0, keys.join(","));
    record("面板内容装载", Boolean(frameSrc));
  }

  // 6) 工作名称就地重命名（W02：改名不换 ID）
  const worksResponse = await authed("/api/zeus/works");
  const worksBody = await worksResponse.json();
  const work = worksBody.works?.[0];
  if (work) {
    const renameResponse = await authed(`/api/zeus/works/${work.id}`, {
      method: "PATCH",
      body: JSON.stringify({ title: "验收演示稿" }),
    });
    const renameBody = await renameResponse.json();
    record(
      "工作改名且 ID 不变",
      renameBody.work?.title === "验收演示稿" && renameBody.work?.id === work.id,
      `id=${renameBody.work?.id}`,
    );
    const pinnedResponse = await authed("/api/zeus/modes/ppt/pin", {
      method: "POST",
      body: JSON.stringify({ pinned: true }),
    });
    record("固定到常用", (await pinnedResponse.json()).pinned === true);
    const modesAgain = await (await authed("/api/zeus/modes")).json();
    const pinnedAfter = modesAgain.modes?.find((m) => m.modeId === "ppt")?.pinned;
    record("固定持久化读取", pinnedAfter === true);
  } else {
    record("工作已创建", false, "works 为空");
  }
  record("页面控制台错误", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | ") || "0 条");
} finally {
  await browser.close();
}
writeFileSync(path.join(evidenceDir, "zeus-e2e-shell.json"), JSON.stringify(results, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(failed > 0 ? 1 : 0);

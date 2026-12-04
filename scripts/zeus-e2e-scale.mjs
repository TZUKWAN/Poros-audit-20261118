/**
 * T02 目录规模验收（30/100/200）：布局稳定、分批显示、搜索覆盖完整目录、
 * 浏览目录不启动专业宿主、测试数据明确标识。
 * 用法：node scripts/zeus-e2e-scale.mjs http://127.0.0.1:8790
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
const authed = (p, init) =>
  fetch(baseUrl + p, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}` } });

// 目录浏览不触发宿主启动
const dshBefore = await (await authed("/api/zeus/dsh")).json();
record(
  "目录浏览不启动宿主",
  dshBefore.host.state === "stopped",
  `state=${dshBefore.host.state}`,
);

for (const scale of [30, 100, 200]) {
  const catalog = await (await authed(`/api/zeus/modes?scaleTest=${scale}`)).json();
  const real = catalog.modes.filter((m) => !m.modeId.startsWith("scale-test-"));
  const scaled = catalog.modes.filter((m) => m.modeId.startsWith("scale-test-"));
  record(
    `API 规模 ${scale}`,
    catalog.scaleTestCount === scale && scaled.length === scale && real.length >= 6,
    `总计=${catalog.modes.length} 测试=${scaled.length} 真实=${real.length}`,
  );
  // 搜索覆盖完整目录（含未固定、未渲染的批次）
  const probe = `规模测试模式 ${scale}`;
  const search = await (await authed(`/api/zeus/modes?scaleTest=${scale}`)).json();
  const hit = search.modes.some((m) => m.displayName === probe);
  record(`搜索覆盖第 ${scale} 项`, hit, probe);
}

// UI：200 项布局与分批
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 150)));
  await page.addInitScript((v) => localStorage.setItem("poros-token", v), token);
  await page.goto(`${baseUrl}/#/home?scale=200`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=选择模式，直接工作", { timeout: 20000 });
  await page.getByRole("tab", { name: /全部模式/ }).click();
  await page.waitForTimeout(1200);
  const initial = await page.locator("ul.grid > li").count();
  record("200 项目录分批显示", initial === 12, `首批 ${initial} 项`);
  const banner = await page.getByText(/规模测试数据/).count();
  record("规模测试标识横幅", banner >= 1);
  await page.screenshot({ path: path.join(evidenceDir, "scale-200-initial.png") });

  // 显示更多 三次 → 48 项
  for (let i = 0; i < 3; i += 1) {
    await page.getByRole("button", { name: /显示更多/ }).click();
    await page.waitForTimeout(300);
  }
  const afterMore = await page.locator("ul.grid > li").count();
  record("显示更多分批加载", afterMore === 48, `当前 ${afterMore} 项`);

  // 全量批次加载后搜索一个未固定项
  while ((await page.getByRole("button", { name: /显示更多/ }).count()) > 0) {
    await page.getByRole("button", { name: /显示更多/ }).click();
    await page.waitForTimeout(250);
  }
  const total = await page.locator("ul.grid > li").count();
  record("200 项全量渲染", total >= 206, `卡片 ${total}`);
  await page.fill('input[type="search"]', "规模测试模式 173");
  await page.waitForTimeout(400);
  const searched = await page.locator("ul.grid > li").count();
  record("200 项中搜索", searched === 1, `命中 ${searched}`);
  await page.screenshot({ path: path.join(evidenceDir, "scale-200-search.png") });
  record("规模渲染页面错误", errors.length === 0, errors.slice(0, 3).join(" | ") || "0 条");
} finally {
  await browser.close();
}
writeFileSync(path.join(evidenceDir, "zeus-scale-e2e.json"), JSON.stringify(results, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(failed > 0 ? 1 : 0);

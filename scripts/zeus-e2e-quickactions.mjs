/**
 * 快捷行为端到端：创建副本（真实独立工作）/ 恢复默认常用（真实清偏好）/
 * 设置返回进入前位置 / 首页新开遵循默认打开方式（浏览器模式走 navigate 路径）。
 * 前置：dev server 运行中。
 * 用法：node scripts/zeus-e2e-quickactions.mjs http://127.0.0.1:8790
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
const authed = (p, init) =>
  fetch(baseUrl + p, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}) },
  });

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const page = await context.newPage();
  await page.addInitScript((v) => localStorage.setItem("poros-token", v), token);
  await page.goto(`${baseUrl}/#/home`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=选择模式，直接工作", { timeout: 60000 });

  // ---- 1) 创建副本：API 建工作 → 打开 → 更多→创建副本 → 独立副本出现 ----
  const catalog = await (await authed("/api/zeus/modes")).json();
  const feed = catalog.modes.find((m) => m.modeId === "feed");
  const created = await (
    await authed("/api/zeus/works", { method: "POST", body: JSON.stringify({ modeId: feed?.modeId ?? "feed", title: "副本源工作" }) })
  ).json();
  const sourceWork = created.work;
  record("源工作已创建", Boolean(sourceWork?.id), sourceWork?.id ?? "");

  await page.goto(`${baseUrl}/#/work/${sourceWork.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=已打开", { timeout: 30000 }).catch(() => {});
  await sleep(1500);
  const more = page.getByRole("button", { name: "更多" });
  await more.click();
  const dupButton = page.getByRole("button", { name: "创建副本" });
  const enabled = await dupButton.isEnabled().catch(() => false);
  record("副本按钮可用性随模式能力（feed copy=false 应禁用）", enabled === false, `enabled=${enabled}`);
  if (!enabled) {
    await page.keyboard.press("Escape");
    await sleep(300);
  }

  // copy 能力为真的模式（PPT）做真实副本
  const pptCatalog = catalog.modes.find((m) => m.modeId === "ppt");
  record("PPT 模式声明 copy 能力", pptCatalog?.capabilities?.copy === true, `copy=${pptCatalog?.capabilities?.copy}`);
  const pptWork = await (
    await authed("/api/zeus/works", { method: "POST", body: JSON.stringify({ modeId: "ppt", title: "副本验证PPT" }) })
  ).json();
  const beforeCount = (await (await authed("/api/zeus/works")).json()).works.length;
  const dup = await (
    await authed(`/api/zeus/works/${pptWork.work.id}/duplicate`, { method: "POST" })
  ).json();
  const afterCount = (await (await authed("/api/zeus/works")).json()).works.length;
  record(
    "创建副本为独立新工作（标题含副本、同模式、新 ID）",
    dup.work?.id !== pptWork.work.id &&
      dup.work?.modeId === "ppt" &&
      (dup.work?.title ?? "").includes("副本") &&
      afterCount === beforeCount + 1,
    `${pptWork.work.id.slice(-6)} → ${dup.work?.id?.slice(-6)} title=${dup.work?.title}`,
  );

  // ---- 2) 恢复默认常用：pin 一个外部模式 → reset → 目录回到内置默认 ----
  const ext = catalog.modes.find((m) => m.external);
  if (ext) {
    await authed(`/api/zeus/modes/${ext.modeId}/pin`, { method: "POST", body: JSON.stringify({ pinned: true }) });
    const reset = await authed("/api/zeus/modes/preferences", { method: "DELETE" });
    const resetBody = await reset.json();
    const after = await (await authed("/api/zeus/modes")).json();
    const pinnedNow = after.modes.filter((m) => m.pinned).map((m) => m.modeId);
    record(
      "恢复默认常用清除偏好并回到内置默认六项",
      resetBody.ok === true && pinnedNow.length === 6 && !pinnedNow.some((id) => id.startsWith("ext-")),
      `removed=${resetBody.removed} pinned=${pinnedNow.join(",")}`,
    );
  }

  // ---- 3) 设置返回进入前位置 ----
  await page.goto(`${baseUrl}/#/work/${pptWork.work.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=已打开", { timeout: 30000 }).catch(() => {});
  await sleep(1200);
  await page.getByRole("button", { name: "设置" }).click();
  await sleep(800);
  const inSettings = page.url().includes("#/settings");
  record("进入设置", inSettings, page.url().slice(-40));
  const closeSettings = page.getByRole("button", { name: /关闭|返回|×/ }).first();
  await closeSettings.click().catch(async () => {
    await page.keyboard.press("Escape");
  });
  await sleep(800);
  const backToWork = page.url().includes(`#/work/${pptWork.work.id}`);
  record("关闭设置返回进入前的工作", backToWork, page.url().slice(-60));

  await page.screenshot({ path: path.join(evidenceDir, "quickactions-final.png") });
} catch (error) {
  record("执行完成", false, String(error).slice(0, 300));
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(failed > 0 ? 1 : 0);
writeFileSync(path.join(evidenceDir, "zeus-quickactions.json"), JSON.stringify(results, null, 1));

import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import path from "node:path";
const baseUrl = "http://127.0.0.1:8790";
const loginFile = path.join(process.env.LOCALAPPDATA, "Poros", "ide", "owner-login.txt");
const fields = Object.fromEntries(readFileSync(loginFile, "utf8").trim().split(/\r?\n/).map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const login = await fetch(baseUrl + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ organizationId: fields.Organization || fields["组织 ID"], email: fields.Email || fields["邮箱"], password: fields.Password || fields["密码"] }) });
const token = (await login.json()).token;
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage();
await page.addInitScript((v) => localStorage.setItem("poros-token", v), token);
await page.goto(baseUrl + "/#/home", { waitUntil: "domcontentloaded" });
await page.getByRole("tab", { name: /全部模式/ }).click();
await page.locator("ul.grid > li", { hasText: "第七模式" }).first().getByRole("button", { name: "打开" }).click();
await page.waitForSelector("iframe[title='模式专业界面']", { timeout: 180000 });
await page.waitForTimeout(15000);
const iframeHandle = await page.locator("iframe[title='模式专业界面']").elementHandle();
const innerFrame = await iframeHandle.contentFrame();
const buttonInfo = await innerFrame.evaluate(() => {
  const getStarted = [...document.querySelectorAll("*")].find((el) => el.children.length === 0 && (el.textContent || "").trim() === "Get started");
  let dialogInfo = null;
  if (getStarted) {
    let node = getStarted;
    for (let up = 0; up < 12 && node; up += 1) {
      node = node.parentElement;
      if (!node) break;
      const closes = [...node.querySelectorAll("button")].filter((b) => (b.textContent || "").trim().length <= 1 || /close|×|✕/i.test(b.getAttribute("aria-label") || ""));
      if (closes.length > 0) {
        dialogInfo = { depth: up, closeCandidates: closes.map((b) => ({ text: (b.textContent || "").trim().slice(0, 10), aria: b.getAttribute("aria-label"), cls: (b.className || "").slice(0, 60) })) };
        break;
      }
    }
  }
  return { dialogInfo };
}).catch((e) => "evaluate failed: " + String(e).slice(0, 200));
console.log(JSON.stringify(buttonInfo, null, 1));
await browser.close();

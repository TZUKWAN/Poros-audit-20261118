/** Real Windows managed backend + persisted local deployment + headless UI. No model/provider fixtures. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

if (process.platform !== "win32") throw new Error("This smoke check requires Windows");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const state = path.join(process.env.LOCALAPPDATA, "Poros", "ide");
const evidence = path.resolve(
  process.env.POROS_STARTUP_EVIDENCE || ".audit/evidence/startup-20261130",
);
const npm = process.env.npm_execpath;
if (!npm) throw new Error("Run npm run smoke:startup so npm selects its actual CLI");
const start = () =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [npm, "run", "start:backend"], {
      cwd: root,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Startup did not finish"));
    }, 600000);
    const collect = (chunk) => {
      output = (output + chunk.toString()).slice(-40000);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(
          new Error("Managed backend startup failed; inspect the startup and application logs"),
        );
        return;
      }
      try {
        const line = output.split(/\r?\n/).findLast((item) => item.startsWith('{"URL":'));
        assert.ok(line, "Startup must return an actual ready address");
        resolve(JSON.parse(line));
      } catch (error) {
        reject(error);
      }
    });
  });
const fingerprint = async (name) =>
  createHash("sha256")
    .update(await readFile(path.join(state, name)))
    .digest("hex");
const first = await start();
const original = await Promise.all([fingerprint("deployment.env"), fingerprint("owner-login.txt")]);
const repeated = await start();
assert.equal(repeated.PID, first.PID, "Repeated start must reuse the same owned service");
assert.deepEqual(
  await Promise.all([fingerprint("deployment.env"), fingerprint("owner-login.txt")]),
  original,
);
const health = await fetch(first.URL + "/api/health");
assert.equal(health.status, 200);
assert.equal((await health.json()).service, "poros");
const signIn = Object.fromEntries(
  (await readFile(first.OwnerSignIn, "utf8"))
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const split = line.indexOf(":");
      return [line.slice(0, split).trim(), line.slice(split + 1).trim()];
    }),
);
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  await mkdir(evidence, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(first.URL);
  await page.getByLabel("组织 ID").fill(signIn.Organization);
  await page.getByLabel("邮箱", { exact: true }).fill(signIn.Email);
  await page.getByLabel("密码", { exact: true }).fill(signIn.Password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.getByText("Agent AI IDE", { exact: true }).waitFor();
  await page.getByRole("region", { name: "开发对话", exact: true }).waitFor();
  await page.getByText("实时预览", { exact: true }).waitFor();
  await page.screenshot({ path: path.join(evidence, "ide-ready.png"), fullPage: true });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("dialog").waitFor();
  for (const label of ["大模型 API", "Kdocs 金山文档", "IMA 知识库", "TinyFish"])
    await page.getByText(label, { exact: true }).waitFor();
  await page.screenshot({ path: path.join(evidence, "settings-ready.png"), fullPage: true });
  assert.deepEqual(errors, []);
  await page.getByRole("button", { name: "退出登录", exact: true }).click();
  await page.getByRole("button", { name: "登录", exact: true }).waitFor();
  await writeFile(
    path.join(evidence, "startup.json"),
    JSON.stringify(
      {
        scope:
          "Actual local Windows startup and protected owner login; no model or supplier invocation",
        bootstrapNode: process.version,
        healthy: true,
        repeatedStartUsesSameProcess: true,
        savedKeysAndPasswordPreserved: true,
        loginAndLogout: true,
        actualIdeRendered: true,
        allFourConnectionFormsRendered: true,
        viewport: "1366x768",
        browserErrors: errors,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS startup: actual start:backend twice, one persistent service, unchanged keys/login, actual owner login, IDE and four connection forms in headless Edge.",
  );
} finally {
  await browser.close();
}

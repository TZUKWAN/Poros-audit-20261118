/**
 * T22 MCP 真实握手验收：通过 ZEUS API 添加真实 stdio MCP 夹具 →
 * 真实握手（initialize → tools/list）拿到工具清单 → 移除 → 档案还原。
 * 用法：node scripts/zeus-e2e-mcp.mjs http://127.0.0.1:8790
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

const fixturePath = path.join(process.cwd(), "tests", "fixtures", "zeus-demo-mcp.mjs");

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
    headers: {
      // 无 body 的请求不携带 JSON content-type（Fastify 对空 JSON 体校验 400）
      ...(init?.body ? { "content-type": "application/json" } : {}),
      authorization: `Bearer ${token}`,
    },
  });

const spec = {
  id: "zeus-demo-mcp",
  serverName: "ZEUS 验收 MCP",
  transport: "stdio",
  command: process.execPath,
  args: [fixturePath],
};

// 1) 添加
const addResponse = await authed("/api/zeus/mcp", { method: "POST", body: JSON.stringify(spec) });
const addBody = await addResponse.json();
record("添加 MCP（写入档案 patch）", addBody.ok === true, addBody.note ?? "");

// 2) 列表读回
const listResponse = await authed("/api/zeus/mcp");
const listBody = await listResponse.json();
const added = listBody.servers?.find((s) => s.id === spec.id);
record("列表读回含新增条目", Boolean(added) && added.serverName === spec.serverName,
  added ? `transport=${added.transport} command=${added.command}` : "未找到");

// 3) 真实握手（UI 之外的 API 路径）；tools/call 显式指定 demo_add（不自动挑工具）
const testResponse = await authed("/api/zeus/mcp/test", {
  method: "POST",
  body: JSON.stringify({ ...spec, testCall: { name: "demo_add", args: { a: 20, b: 22 } } }),
});
const testBody = await testResponse.json();
const t = testBody.result ?? {};
record(
  "MCP 真实握手（initialize）",
  t.handshake?.ok === true,
  `${t.handshake?.detail}${t.handshake?.serverInfo ? ` server=${t.handshake.serverInfo}` : ""}`,
);
record(
  "tools/list 真实工具清单",
  t.tools?.ok === true && t.tools.names.includes("demo_add"),
  `${t.tools?.detail} — ${(t.tools?.names ?? []).join(",")}`,
);
record(
  "显式指定工具试调（demo_add 20+22）",
  t.call?.ok === true && (t.call?.detail ?? "").includes("42"),
  t.call?.detail ?? "未执行试调",
);

// 4) UI：设置→扩展与模式→MCP 显示列表与握手结果
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const page = await context.newPage();
  await page.addInitScript((v) => localStorage.setItem("poros-token", v), token);
  await page.goto(`${baseUrl}/#/settings/extensions`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "扩展与模式" }).waitFor({ timeout: 30000 });
  await page.getByRole("tab", { name: "MCP" }).click();
  await page.waitForTimeout(800);
  const listed = await page.getByText("ZEUS 验收 MCP").count();
  record("设置页 MCP 列表渲染", listed >= 1);
  // 页面内点测试
  await page.getByRole("button", { name: "测试连接" }).click();
  await page.getByText(/发现 1 个工具/).waitFor({ timeout: 30000 });
  const handshakeLine = await page.getByText(/initialize 握手成功/).count();
  record("设置页真实握手结果展示", handshakeLine >= 1);
  await page.screenshot({ path: path.join(evidenceDir, "settings-mcp.png"), fullPage: true });
} catch (error) {
  record("设置页 MCP 验收", false, String(error).slice(0, 200));
} finally {
  await browser.close();
}

// 5) 移除 + 档案还原核验
const removeResponse = await authed(`/api/zeus/mcp/${spec.id}`, { method: "DELETE" });
const removeBody = await removeResponse.json();
record("移除 MCP", removeBody.ok === true, `HTTP ${removeResponse.status} ${JSON.stringify(removeBody).slice(0, 120)}`);
const listAfter = await (await authed("/api/zeus/mcp")).json();
record("移除后列表还原", !listAfter.servers?.some((s) => s.id === spec.id));

writeFileSync(path.join(evidenceDir, "zeus-mcp-e2e.json"), JSON.stringify(results, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`==== ${results.length - failed}/${results.length} 通过 ====`);
process.exit(failed > 0 ? 1 : 0);

/**
 * ZEUS 验证服务器：以 IDE 档案配置启动构建产物（生产构建），监听 8790。
 * 用途：桌面壳改造后的真实端到端验证（不改动现有桌面实例）。
 * 用法：node scripts/zeus-dev-server.mjs [--port 8790] [--profile ide]
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const arguments_ = process.argv.slice(2);
const portFlag = arguments_.indexOf("--port");
const port = portFlag >= 0 ? Number(arguments_[portFlag + 1]) : 8790;
const profileFlag = arguments_.indexOf("--profile");
const profile = profileFlag >= 0 ? arguments_[profileFlag + 1] : "ide";

const dataRoot = path.join(process.env.LOCALAPPDATA || "", "Poros", profile);
const settingsFile = path.join(dataRoot, "deployment.env");
const envText = readFileSync(settingsFile, "utf8");
for (const line of envText.split(/\r?\n/)) {
  // deployment.env 为 KEY=value；兼容 KEY: value 以防手工编辑
  const eq = line.indexOf("=");
  const colon = line.indexOf(":");
  const index = eq >= 0 && (colon < 0 || eq < colon) ? eq : colon;
  if (index <= 0) continue;
  const key = line.slice(0, index).trim();
  const value = line.slice(index + 1).trim();
  if (key && value && !(key in process.env)) process.env[key] = value;
}
process.env.NODE_ENV = "production";
process.env.PORT = String(port);
process.env.POROS_IDE_PROFILE = profile;

const { buildApp } = await import("../dist/src/server/app.js");
const app = await buildApp();
await app.listen({ port, host: "127.0.0.1" });
console.log(JSON.stringify({ URL: `http://127.0.0.1:${port}/`, Profile: profile }));

// MCP 握手诊断：分别用 execPath 与 'node' 探测 spawn 失败原因。
import { spawn } from "node:child_process";
import path from "node:path";

const fixture = path.resolve(process.cwd(), "tests/fixtures/zeus-demo-mcp.mjs");
const candidates = [process.execPath, "node", "node.exe"];

for (const command of candidates) {
  await new Promise((resolve) => {
    const child = spawn(command, [fixture], { cwd: process.cwd(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", (error) => {
      console.log(`[${command}] spawn ERROR: ${error.message}`);
      resolve();
    });
    child.on("close", (code) => {
      console.log(`[${command}] exit=${code} stdout=${out.slice(0, 60).replace(/\n/g, "\\n")} stderr=${err.slice(0, 80).replace(/\n/g, "\\n")}`);
      resolve();
    });
    setTimeout(() => {
      child.kill("SIGKILL");
    }, 3000);
  });
}

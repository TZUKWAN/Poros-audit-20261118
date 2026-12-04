// 独立探针：直接调用构建产物的 dshHost.ensureRunning，暴露真实启动错误。
import { existsSync } from "node:fs";
import path from "node:path";

const candidate = path.join(process.cwd(), "vendor", "dsh-cli", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
console.log("bin exists:", existsSync(candidate));
const { dshHost } = await import("../dist/src/server/zeus/dsh-host.js");
try {
  const url = await dshHost.ensureRunning();
  console.log("URL:", url);
  await dshHost.stop();
  process.exit(0);
} catch (error) {
  console.log("ERROR:", error.message.slice(0, 800));
  process.exit(1);
}

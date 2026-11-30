import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chooseNode, runLauncher } from "./start-local.mjs";
import { prepareDesktop } from "./prepare-desktop.mjs";
const script = fileURLToPath(import.meta.url),
  root = path.resolve(path.dirname(script), "..");
try {
  let node = await chooseNode();
  if (!node) {
    const result = await runLauncher(process.execPath, [
      path.join(root, "scripts/start-local.mjs"),
      "--resolve-node",
    ]);
    if (result) throw new Error("Could not prepare the pinned Node runtime");
    node = await chooseNode();
    if (!node) throw new Error("The pinned Node runtime is unavailable");
  }
  const executable = await prepareDesktop(node);
  const env = { ...process.env, PATH: path.dirname(node) + path.delimiter + process.env.PATH };
  for (const key of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_PATH"]) delete env[key];
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--poros-headless"))
    throw new Error("Unsupported desktop startup argument");
  process.exitCode = await new Promise((resolve, reject) => {
    const child = spawn(executable, [path.join(root, "desktop/ide/main.cjs"), ...args], {
      cwd: root,
      env,
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("close", (code) => resolve(code ?? 1));
  });
} catch (error) {
  console.error("Poros desktop startup failed: " + error.message);
  process.exitCode = 1;
}

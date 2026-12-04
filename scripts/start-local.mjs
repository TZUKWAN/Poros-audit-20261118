/** Local entry point. Select the supported Node without changing the user's installation. */
import { spawn, spawnSync } from "node:child_process";
import { access, readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(script), "..");
const required = (await readFile(path.join(root, ".node-version"), "utf8")).trim();
const args = process.argv.slice(2);
const binary = process.platform === "win32" ? "node.exe" : "node";
const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  );
const supported = (version) => {
  const actual = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  const [major, minor, patch] = required.split(".").map(Number);
  return Boolean(
    actual &&
    Number(actual[1]) === major &&
    (Number(actual[2]) > minor || (Number(actual[2]) === minor && Number(actual[3]) >= patch)),
  );
};
const compatible = (file) => {
  const result = spawnSync(file, ["--version"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 5000,
  });
  return result.status === 0 && supported(result.stdout);
};
export const runLauncher = (file, arguments_, env = process.env) =>
  new Promise((resolve, reject) => {
    // A Windows background service may inherit its launcher's unused handles.
    // Proxy output so it never inherits the caller's terminal pipe, and drain a
    // finished launcher briefly instead of waiting for the service to stop.
    const child = spawn(file, arguments_, {
      cwd: root,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    child.stdout.on("data", (chunk) => process.stdout.write(chunk));
    child.stderr.on("data", (chunk) => process.stderr.write(chunk));
    let drain;
    child.once("error", reject);
    child.once("exit", (code) => {
      drain = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        resolve(code ?? 1);
      }, 250);
    });
    child.once("close", (code) => {
      clearTimeout(drain);
      resolve(code ?? 1);
    });
  });
const run = runLauncher;
export async function chooseNode() {
  if (process.env.POROS_NODE_BINARY) {
    if (!compatible(process.env.POROS_NODE_BINARY))
      throw new Error(`POROS_NODE_BINARY must run Node ${required} or a later Node 24 patch.`);
    return process.env.POROS_NODE_BINARY;
  }
  if (supported(process.version)) return process.execPath;
  const cache =
    process.env.npm_config_cache ||
    process.env.NPM_CONFIG_CACHE ||
    (process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || homedir(), "npm-cache")
      : path.join(homedir(), ".npm"));
  const directory = path.join(cache, "_npx");
  for (const name of await readdir(directory).catch(() => [])) {
    const candidate = path.join(directory, name, "node_modules", "node", "bin", binary);
    if ((await exists(candidate)) && compatible(candidate)) return candidate;
  }
  return null;
}
async function main() {
  const node = await chooseNode();
  if (!node) {
    if (args.includes("--prepared-node")) throw new Error(`Could not prepare Node ${required}.`);
    const candidates = [
      process.env.npm_execpath,
      path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
      path.resolve(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js"),
      "/usr/share/nodejs/npm/bin/npm-cli.js",
    ].filter(Boolean);
    let npm;
    for (const candidate of candidates)
      if (await exists(candidate)) {
        npm = candidate;
        break;
      }
    if (!npm) throw new Error(`Install Node ${required}, then run npm start again.`);
    console.error(`Preparing pinned Node ${required} through the official npm registry...`);
    return run(process.execPath, [
      npm,
      "exec",
      "--yes",
      "--registry=https://registry.npmjs.org",
      `--package=node@${required}`,
      "--",
      "node",
      script,
      "--prepared-node",
      ...args,
    ]);
  }
  if (args.includes("--resolve-node")) {
    console.log(node);
    return 0;
  }
  if (node !== process.execPath) return run(node, [script, "--prepared-node", ...args]);
  const env = {
    ...process.env,
    PATH: path.dirname(node) + path.delimiter + (process.env.PATH || ""),
  };
  if (process.platform !== "win32")
    return run(node, ["--env-file-if-exists=.env", "--import", "tsx", "src/server/index.ts"], env);
  const options = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--prepared-node") continue;
    if (args[i] === "--restart") options.push("-RestartApp");
    else if (args[i] === "--prepare-only") options.push("-PrepareOnly");
    else if (args[i] === "--prebuilt") options.push("-Prebuilt");
    else if (args[i] === "--model-base" && args[i + 1]) options.push("-ModelBase", args[++i]);
    else throw new Error(`Unknown startup argument: ${args[i]}`);
  }
  console.log(
    `Poros: preparing the local IDE with ${process.version}. The first start also prepares its services and runtime images.`,
  );
  const powershell = path.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  return run(
    powershell,
    [
      "-NoLogo",
      "-NoProfile",
      "-File",
      path.join(root, "deploy", "start-mobile.ps1"),
      "-NodePath",
      node,
      "-Profile",
      process.env.POROS_IDE_PROFILE || "ide",
      "-Json",
      ...options,
    ],
    env,
  );
}
const invoked = path.resolve(process.argv[1] || "");
if (
  process.platform === "win32" ? invoked.toLowerCase() === script.toLowerCase() : invoked === script
) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(
      "Poros startup failed: " + (error instanceof Error ? error.message : String(error)),
    );
    process.exitCode = 1;
  }
}

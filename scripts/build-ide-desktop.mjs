/** Build an actual IDE installer. The allowlist excludes local credentials, projects and audit data. */
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, writeFile, stat, readdir, rm } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prepareDesktop } from "./prepare-desktop.mjs";
import { chooseNode, runLauncher } from "./start-local.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform !== "win32") throw new Error("This IDE installer targets Windows x64");
const supportedNode = await chooseNode();
if (!supportedNode) throw new Error("Run npm start once to prepare the supported Node runtime");
if (supportedNode !== process.execPath)
  process.exit(
    await runLauncher(supportedNode, [fileURLToPath(import.meta.url), ...process.argv.slice(2)]),
  );
const output = path.resolve(".ide-desktop-build"),
  appStage = path.join(output, "app"),
  workspace = path.join(output, "workspace"),
  artifacts = path.join(output, "artifacts");
const npm =
  process.env.npm_execpath ||
  path.join(
    process.env.ProgramFiles || "C:/Program Files",
    "nodejs/node_modules/npm/bin/npm-cli.js",
  );
const node = process.execPath;
process.env.PATH = path.dirname(node) + path.delimiter + (process.env.PATH || "");
const run = (file, args, cwd = root, env = process.env) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let text = "";
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      text = (text + chunk.toString()).slice(-40000);
    });
    child.stderr.on("data", (chunk) => {
      process.stderr.write(chunk);
      text = (text + chunk.toString()).slice(-40000);
    });
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0
        ? resolve(text)
        : reject(new Error("IDE build command failed: " + text.slice(-6000))),
    );
  });
// These two staging trees are created exclusively by this builder. Never clean
// the artifact directory, the user's profile, or a path outside this project.
for (const stage of [appStage, workspace]) {
  if (path.dirname(output) !== root || path.dirname(stage) !== output)
    throw new Error("IDE stage must stay inside this checkout");
  await rm(stage, { recursive: true, force: true });
}
await mkdir(appStage, { recursive: true });
await mkdir(workspace, { recursive: true });
await mkdir(artifacts, { recursive: true });
await prepareDesktop(node);
// Build the actual API, frontend, standalone Agent runtime and trusted compiler entry.
await run(node, [npm, "run", "build"]);
await run(node, ["scripts/build-compiler.mjs"]);
for (const item of [
  "package.json",
  "package-lock.json",
  ".node-version",
  "prisma",
  "vendor",
  ".app-runtime",
  ".compiler-build",
])
  await cp(path.join(root, item), path.join(workspace, item), { recursive: true });
await cp(path.join(root, "dist/src"), path.join(workspace, "dist/src"), {
  recursive: true,
  filter: (source) => !source.endsWith(".map") && !source.endsWith(".d.ts"),
});
await cp(
  path.join(root, "src/server/public/icons"),
  path.join(workspace, "src/server/public/icons"),
  { recursive: true },
);
await mkdir(path.join(workspace, "scripts"), { recursive: true });
for (const name of [
  "start-local.mjs",
  "start-production.mjs",
  "wait-infra.mjs",
  "provision-member.mjs",
  "build-desktop.mjs",
  "check-app-signature.ps1",
  "write-app-icon.ps1",
  "poros-dsh-bootstrap.mjs",
  "poros-bridge.mjs",
  "poros-tool-policy.mjs",
  "poros-test-model.mjs",
])
  await cp(path.join(root, "scripts", name), path.join(workspace, "scripts", name));
await mkdir(path.join(workspace, "deploy"), { recursive: true });
for (const name of [
  "docker-compose.yml",
  "Dockerfile.dsh",
  "Dockerfile.runtime",
  "Dockerfile.compiler",
  "compiler",
  "start-mobile.ps1",
  "private-state.ps1",
])
  await cp(path.join(root, "deploy", name), path.join(workspace, "deploy", name), {
    recursive: true,
  });
await run(
  node,
  [npm, "ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"],
  workspace,
);
// Prisma's generated client and native engines match this exact lock and schema.
await cp(path.join(root, "node_modules/.prisma"), path.join(workspace, "node_modules/.prisma"), {
  recursive: true,
});
await cp(
  path.join(root, "node_modules/@prisma/engines"),
  path.join(workspace, "node_modules/@prisma/engines"),
  { recursive: true },
);
await mkdir(path.join(workspace, "desktop"), { recursive: true });
// 内置 DSH 插件随包分发：干净机器无需开发目录（ensureZeusPlugins 运行时装配）
await mkdir(path.join(workspace, "dsh-plugin"), { recursive: true });
for (const name of ["zeus", "zeus-bridge", "zeus-seventh-mode"]) {
  await cp(path.join(root, "dsh-plugin", name), path.join(workspace, "dsh-plugin", name), {
    recursive: true,
  });
}
await cp(path.join(root, "desktop/main.cjs"), path.join(workspace, "desktop/main.cjs"));
await cp(path.join(root, "desktop/package.json"), path.join(workspace, "desktop/package.json"));
await cp(
  path.join(root, "desktop/package-lock.json"),
  path.join(workspace, "desktop/package-lock.json"),
);
await cp(path.join(root, "desktop/node_modules"), path.join(workspace, "desktop/node_modules"), {
  recursive: true,
  filter: (source) => !source.startsWith(path.join(root, "desktop/node_modules/electron/dist")),
});
const forbidden = [
  ".env",
  ".audit",
  ".poros-workspaces",
  ".poros-releases",
  "deployment.env",
  "owner-login.txt",
];
if ((await readdir(workspace)).some((name) => forbidden.includes(name)))
  throw new Error("Private data entered the installer stage");
for (const name of ["main.cjs", "preload.cjs", "loading.html"])
  await cp(path.join(root, "desktop/ide", name), path.join(appStage, name));
const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
await writeFile(
  path.join(appStage, "package.json"),
  JSON.stringify(
    {
      name: "poros-ide",
      productName: "ZEUS",
      version: manifest.version,
      main: "main.cjs",
      private: true,
      license: "UNLICENSED",
      author: "ZEUS",
      description: "ZEUS personal workbench",
    },
    null,
    2,
  ),
);
const powershell = path.join(
    process.env.SystemRoot,
    "System32/WindowsPowerShell/v1.0/powershell.exe",
  ),
  icon = path.join(appStage, "icon.ico");
await run(powershell, [
  "-NoProfile",
  "-File",
  "scripts/write-app-icon.ps1",
  "-Source",
  path.join(root, "src/server/public/icons/poros-512.png"),
  "-Destination",
  icon,
]);
const config = {
  appId: "com.poros.ide",
  productName: "ZEUS",
  executableName: "ZEUS",
  electronVersion: "45.5.0",
  electronDist: path.join(root, "desktop/node_modules/electron/dist"),
  directories: { output: artifacts },
  npmRebuild: false,
  files: ["main.cjs", "preload.cjs", "loading.html", "package.json"],
  // electron-builder deliberately excludes a matcher's root node_modules.
  // Copy it as its own resource tree, including the generated Prisma client.
  extraResources: [
    { from: workspace, to: "workspace" },
    { from: path.join(workspace, "node_modules"), to: "workspace/node_modules" },
  ],
  afterPack: path.join(appStage, "verify-packaged.cjs"),
  win: {
    target: [{ target: "nsis", arch: ["x64"] }],
    icon,
    artifactName: "ZEUS-Setup-${version}.exe",
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: "ZEUS",
    uninstallDisplayName: "ZEUS",
    deleteAppDataOnUninstall: false,
    runAfterFinish: false,
  },
};
const configFile = path.join(appStage, "builder.json");
await writeFile(
  path.join(appStage, "verify-packaged.cjs"),
  `
const fs = require('node:fs/promises'), path = require('node:path');
module.exports = async ({appOutDir}) => {
  const root = path.join(appOutDir, 'resources', 'workspace');
  for (const file of ['dist/src/server/app.js', '.compiler-build/compile.cjs',
    '.app-runtime/runtime.mjs', 'node_modules/fastify/fastify.js',
    'node_modules/prisma/build/index.js', 'node_modules/.prisma/client/default.js',
    'node_modules/.prisma/client/query_engine-windows.dll.node',
    'node_modules/@prisma/engines/schema-engine-windows.exe',
    'desktop/node_modules/electron-builder/out/cli/cli.js']) {
    if (!(await fs.stat(path.join(root, file))).isFile()) throw new Error('Missing packaged dependency: ' + file);
  }
  for (const file of ['.env', 'owner-login.txt', 'deployment.env', '.poros-workspaces', '.poros-releases'])
    if (await fs.stat(path.join(root, file)).then(() => true, () => false)) throw new Error('Private data entered installer: ' + file);
};
`,
);
await writeFile(configFile, JSON.stringify(config, null, 2));
const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" };
for (const key of Object.keys(env))
  if (/^(?:WIN_)?CSC_/.test(key) && key !== "CSC_IDENTITY_AUTO_DISCOVERY") delete env[key];
let built = false;
for (let attempt = 0; attempt < 3 && !built; attempt++) {
  try {
    await run(
      node,
      [
        path.join(root, "desktop/node_modules/electron-builder/out/cli/cli.js"),
        "--projectDir",
        appStage,
        "--config",
        configFile,
        "--win",
        "nsis",
        "--x64",
        "--publish",
        "never",
      ],
      root,
      env,
    );
    built = true;
  } catch (error) {
    if (
      attempt === 2 ||
      !/addWinAsarIntegrity|editWindowsResources/.test(error.message) ||
      !/UNKNOWN: unknown error, open '[^'\r\n]+\.exe'/.test(error.message)
    )
      throw error;
    await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
  }
}
const installer = path.join(artifacts, "ZEUS-Setup-" + manifest.version + ".exe"),
  hash = createHash("sha256");
for await (const chunk of createReadStream(installer)) hash.update(chunk);
const signature = (
  await run(powershell, [
    "-NoProfile",
    "-File",
    "scripts/check-app-signature.ps1",
    "-File",
    installer,
  ])
).trim();
const record = {
  installer,
  bytes: (await stat(installer)).size,
  sha256: hash.digest("hex"),
  electron: "45.5.0",
  node: "24.22.3",
  codeSignature: signature,
  userDataIncluded: false,
  apiAndPrismaBundled: true,
};
await writeFile(path.join(artifacts, "build-evidence.json"), JSON.stringify(record, null, 2));
console.log(JSON.stringify(record));

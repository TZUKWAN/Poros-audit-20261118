import { access, cp, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runLauncher } from "./start-local.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  );
export async function prepareDesktop(node = process.execPath) {
  const folder = path.join(root, "desktop"),
    executable = path.join(folder, "node_modules/electron/dist/electron.exe");
  const manifest = JSON.parse(await readFile(path.join(folder, "package.json"), "utf8"));
  const npm =
    process.env.npm_execpath ||
    path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
  if (!(await exists(path.join(folder, "node_modules/electron-builder/out/cli/cli.js")))) {
    if (!(await exists(npm))) throw new Error("Run npm start once to prepare desktop dependencies");
    const code = await runLauncher(node, [
      npm,
      "--prefix",
      folder,
      "ci",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
    ]);
    if (code) throw new Error("Desktop dependency installation failed");
  }
  if (!(await exists(executable))) {
    if (process.env.POROS_ELECTRON_DIST) {
      const source = path.resolve(process.env.POROS_ELECTRON_DIST);
      const version = (await readFile(path.join(source, "version"), "utf8")).trim();
      if (version !== manifest.devDependencies.electron)
        throw new Error("Cached Electron version does not match the lock");
      await cp(source, path.dirname(executable), { recursive: true });
      await writeFile(path.join(folder, "node_modules/electron/path.txt"), "electron.exe");
    } else {
      const env = { ...process.env };
      try {
        const ps = path.join(
          process.env.SystemRoot,
          "System32/WindowsPowerShell/v1.0/powershell.exe",
        );
        const proxy = execFileSync(
          ps,
          [
            "-NoProfile",
            "-Command",
            "$u=[Uri]'https://github.com';$p=[System.Net.WebRequest]::DefaultWebProxy.GetProxy($u);if($p.AbsoluteUri-ne$u.AbsoluteUri){$p.AbsoluteUri}",
          ],
          { encoding: "utf8", windowsHide: true, timeout: 10000 },
        ).trim();
        if (proxy)
          Object.assign(env, {
            HTTPS_PROXY: proxy,
            HTTP_PROXY: proxy,
            GLOBAL_AGENT_HTTP_PROXY: proxy,
            ELECTRON_GET_USE_PROXY: "1",
            NODE_USE_ENV_PROXY: "1",
            NODE_USE_SYSTEM_CA: "1",
          });
      } catch {
        /* The standard downloader can also connect directly. */
      }
      delete env.ELECTRON_SKIP_BINARY_DOWNLOAD;
      if (await runLauncher(node, [path.join(folder, "node_modules/electron/install.js")], env))
        throw new Error("Electron download failed");
    }
  }
  return executable;
}

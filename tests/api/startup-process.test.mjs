/** Actual OS processes and sockets. A disposable process fixture, never a model/Agent result. */
import { it, expect } from "vitest";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runLauncher } from "../../scripts/start-local.mjs";

it("finishes a real launcher while its background HTTP process stays usable", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "poros-startup-process-"));
  const nonce = randomUUID(),
    readyFile = path.join(directory, "ready.json");
  const daemon = path.join(directory, "daemon.mjs"),
    launcher = path.join(directory, "launcher.mjs");
  let started, metadata;
  try {
    await writeFile(
      daemon,
      `import{createServer}from'node:http';import{writeFileSync}from'node:fs';const server=createServer((req,res)=>res.end(${JSON.stringify(nonce)}));server.listen(0,'127.0.0.1',()=>writeFileSync(${JSON.stringify(readyFile)},JSON.stringify({pid:process.pid,port:server.address().port,nonce:${JSON.stringify(nonce)}})));setTimeout(()=>server.close(),30000).unref();`,
    );
    let executable, args;
    if (process.platform === "win32") {
      const psLiteral = (value) => "'" + value.replaceAll("'", "''") + "'";
      const ps = path.join(directory, "spawn.ps1");
      await writeFile(
        ps,
        `$p=Start-Process -FilePath ${psLiteral(process.execPath)} -ArgumentList ${psLiteral('"' + daemon + '"')} -WindowStyle Hidden -PassThru -RedirectStandardOutput ${psLiteral(path.join(directory, "daemon.log"))} -RedirectStandardError ${psLiteral(path.join(directory, "daemon-error.log"))}\nWrite-Output 'Fixture process launched'\n`,
      );
      executable = path.join(
        process.env.SystemRoot,
        "System32/WindowsPowerShell/v1.0/powershell.exe",
      );
      args = ["-NoProfile", "-File", ps];
    } else {
      executable = process.execPath;
      args = [
        "--input-type=module",
        "-e",
        `import{spawn}from'node:child_process';const child=spawn(process.execPath,[${JSON.stringify(daemon)}],{detached:true,stdio:'inherit'});child.unref();console.log('Fixture process launched');`,
      ];
    }
    const helper = pathToFileURL(path.resolve("scripts/start-local.mjs")).href;
    await writeFile(
      launcher,
      `import{runLauncher}from${JSON.stringify(helper)};process.exitCode=await runLauncher(${JSON.stringify(executable)},${JSON.stringify(args)});`,
    );
    started = spawn(process.execPath, [launcher], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    started.stdout.resume();
    let diagnostic = "";
    started.stderr.on("data", (chunk) => {
      diagnostic += chunk.toString();
    });
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Launcher kept the background process's inherited pipes open")),
        12000,
      );
      started.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      started.once("close", (value) => {
        clearTimeout(timer);
        resolve(value);
      });
    });
    expect(code, diagnostic).toBe(0);
    for (let i = 0; i < 40 && !metadata; i++) {
      try {
        metadata = JSON.parse(await readFile(readyFile, "utf8"));
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    expect(metadata?.nonce).toBe(nonce);
    const response = await fetch("http://127.0.0.1:" + metadata.port, {
      signal: AbortSignal.timeout(3000),
    });
    expect(await response.text()).toBe(nonce);
  } finally {
    if (!metadata)
      metadata = await readFile(readyFile, "utf8")
        .then(JSON.parse)
        .catch(() => null);
    if (metadata?.nonce === nonce && metadata.pid !== process.pid) {
      try {
        process.kill(metadata.pid);
      } catch {
        /* The fixture has already exited. */
      }
    }
    if (started?.exitCode === null) started.kill();
    const resolved = path.resolve(directory);
    if (
      !resolved.startsWith(path.resolve(tmpdir()) + path.sep) ||
      !path.basename(resolved).startsWith("poros-startup-process-")
    )
      throw new Error("Invalid fixture cleanup path");
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 20000);

it("preserves the actual nonzero exit code of a failed startup process", async () => {
  expect(await runLauncher(process.execPath, ["-e", "process.exitCode=23"])).toBe(23);
});

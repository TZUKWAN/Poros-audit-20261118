/** Actual hidden Electron IDE, private DB/S3 and isolated compiler. No model/provider fixture. */
import assert from "node:assert/strict";
import { randomBytes, randomInt } from "node:crypto";
import { createServer } from "node:net";
import { execFileSync, spawn } from "node:child_process";
import { readFile, mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

if (process.platform !== "win32") throw new Error("The native IDE acceptance targets Windows");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const profile = "ide-test-" + randomBytes(6).toString("hex");
const project = "poros-" + profile;
const stateRoot = path.join(process.env.LOCALAPPDATA, "Poros");
const state = path.join(stateRoot, profile);
const evidence = path.resolve(
  process.env.POROS_IDE_DESKTOP_EVIDENCE || ".audit/evidence/ide-native-20261130",
);
const packaged = Boolean(process.env.POROS_IDE_EXECUTABLE);
const executablePath = path.resolve(
  process.env.POROS_IDE_EXECUTABLE || "desktop/node_modules/electron/dist/electron.exe",
);
const env = { ...process.env, POROS_IDE_PROFILE: profile, POROS_IDE_PREBUILT: "1" };
for (const key of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_PATH"]) delete env[key];
const ports = new Set();
for (const name of ["POROS_IDE_PORT", "POROS_IDE_DB_PORT", "POROS_IDE_S3_PORT"]) {
  let port, available;
  do {
    const server = createServer();
    // Docker/WinNAT can reserve new blocks in Windows' dynamic port range
    // after an ephemeral socket is released. Keep test listeners below it.
    port = randomInt(20000, 45000);
    available = await new Promise((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => resolve(true));
    });
    if (available) await new Promise((resolve) => server.close(resolve));
  } while (!available || ports.has(port));
  ports.add(port);
  env[name] = String(port);
}
const base = "http://127.0.0.1:" + env.POROS_IDE_PORT;
let app, page;
const errors = [];
const before = await fetch("http://127.0.0.1:8787/api/health").then(
  (response) => response.ok,
  () => false,
);
try {
  await mkdir(evidence, { recursive: true });
  app = await electron.launch({
    executablePath,
    args: [...(packaged ? [] : [path.join(root, "desktop/ide/main.cjs")]), "--poros-headless"],
    cwd: root,
    env,
    timeout: 180000,
  });
  page = await app.firstWindow();
  const capture = async (name) => {
    const png = await app.evaluate(async ({ BrowserWindow }) =>
      (
        await BrowserWindow.getAllWindows()[0].capturePage(undefined, {
          stayHidden: true,
          stayAwake: true,
        })
      )
        .toPNG()
        .toString("base64"),
    );
    await writeFile(path.join(evidence, name), Buffer.from(png, "base64"));
  };
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page
    .getByRole("heading", { name: "Poros 工作台", exact: true })
    .waitFor({ timeout: 300000 });
  await page.getByRole("main", { name: "工作对话" }).waitFor();
  await page.getByRole("complementary", { name: "工作成果" }).waitFor();
  await capture("native-workbench.png");
  await page
    .getByRole("button", { name: "更多", exact: true })
    .evaluate((button) => button.click());
  await page
    .getByRole("button", { name: "Agent 开发", exact: true })
    .evaluate((button) => button.click());
  await page.getByText("Agent AI IDE", { exact: true }).waitFor({ timeout: 300000 });
  await page.getByRole("region", { name: "开发对话", exact: true }).waitFor();
  assert.equal(new URL(page.url()).origin, base);
  const native = await app.evaluate(({ BrowserWindow, app }) => {
    const windows = BrowserWindow.getAllWindows(),
      window = windows[0];
    const preferences = window.webContents.getLastWebPreferences();
    return {
      packaged: app.isPackaged,
      windows: windows.length,
      visible: window.isVisible(),
      contextIsolation: preferences.contextIsolation,
      sandbox: preferences.sandbox,
      nodeIntegration: preferences.nodeIntegration,
    };
  });
  assert.deepEqual(native, {
    packaged,
    windows: 1,
    visible: false,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
  });
  const embedded = await app.evaluate(() => ({
    electron: process.versions.electron,
    node: process.versions.node,
  }));
  assert.deepEqual(embedded, { electron: "45.5.0", node: "24.22.3" });
  const repeated = spawn(
    path.join(process.env.ProgramFiles, "nodejs/node.exe"),
    [
      path.join(process.env.ProgramFiles, "nodejs/node_modules/npm/bin/npm-cli.js"),
      "start",
      "--",
      "--poros-headless",
    ],
    { cwd: root, env, windowsHide: true, stdio: "ignore" },
  );
  const repeatedCode = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Repeated npm start failed to reuse the IDE")),
      30000,
    );
    repeated.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    repeated.once("close", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  assert.equal(repeatedCode, 0);
  assert.equal(app.windows().length, 1, "Repeated desktop startup must reuse one window");
  assert.deepEqual(
    await page.evaluate(() => ({ require: typeof window.require, process: typeof window.process })),
    { require: "undefined", process: "undefined" },
  );
  assert.equal(await page.evaluate(() => Boolean(localStorage.getItem("poros-token"))), true);
  // A hidden native window may suspend compositor hit-testing. Dispatch the
  // actual DOM event; the real UI handler, API and sandbox still execute.
  await page
    .getByRole("button", { name: "设置", exact: true })
    .evaluate((button) => button.click());
  for (const label of ["大模型 API", "Kdocs 金山文档", "IMA 知识库", "TinyFish"])
    await page.getByText(label, { exact: true }).waitFor();
  await capture("native-settings.png");
  await page
    .getByRole("button", { name: "关闭设置", exact: true })
    .evaluate((button) => button.click());
  const request = (route, body, method = "POST") =>
    page.evaluate(
      async ({ route, body, method }) => {
        const response = await fetch(route, {
          method,
          headers: {
            "content-type": "application/json",
            authorization: "Bearer " + localStorage.getItem("poros-token"),
            "idempotency-key": crypto.randomUUID(),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(response.status + " " + JSON.stringify(result));
        return result;
      },
      { route, body, method },
    );
  const created = await request("/api/ide/workspaces", {
    name: "Native compiler acceptance",
    kind: "AGENT",
  });
  const route = "/api/ide/workspaces/" + created.workspace.id;
  const detail = await request(route, undefined, "GET");
  const saved = await request(
    route + "/source",
    {
      expectedDigest: detail.workspace.sourceDigest,
      files: {
        ...detail.files,
        "agent.ts":
          'import {defineAgent} from "@poros/sdk";export default defineAgent(input=>Number(input)*3);',
      },
    },
    "PUT",
  );
  const submitted = await request(route + "/jobs", {
    kind: "BUILD",
    input: {},
    expectedDigest: saved.digest,
  });
  const deadline = Date.now() + 180000;
  let build;
  do {
    const current = await request(route, undefined, "GET");
    build = current.jobs.find((job) => job.id === (submitted.job?.id || submitted.jobId));
    if (build && !["QUEUED", "RUNNING"].includes(build.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  } while (Date.now() < deadline);
  assert.equal(build?.status, "SUCCEEDED", "Actual isolated build: " + JSON.stringify(build));
  await page.reload();
  const frame = page.frameLocator('iframe[title="Agent 实际运行界面"]');
  await frame.getByLabel("试用输入").fill("7");
  await frame
    .getByRole("button", { name: "运行 Agent", exact: true })
    .evaluate((button) => button.click());
  await frame.getByRole("status").filter({ hasText: "21" }).waitFor({ timeout: 60000 });
  await page
    .getByRole("button", { name: "手机", exact: true })
    .evaluate((button) => button.click());
  await page.getByRole("button", { name: "手机", exact: true, pressed: true }).waitFor();
  const mobileWidth = await page
    .locator('iframe[title="Agent 实际运行界面"]')
    .evaluate((frame) => frame.clientWidth);
  assert.equal(await frame.getByLabel("试用输入").inputValue(), "7");
  await frame.getByRole("status").filter({ hasText: "21" }).waitFor();
  await capture("native-mobile-preview.png");
  await page.getByRole("button", { name: "PC", exact: true }).evaluate((button) => button.click());
  await page.getByRole("button", { name: "PC", exact: true, pressed: true }).waitFor();
  const pcWidth = await page
    .locator('iframe[title="Agent 实际运行界面"]')
    .evaluate((frame) => frame.clientWidth);
  assert.ok(pcWidth > mobileWidth, "PC preview must actually widen the same iframe");
  await capture("native-ide.png");
  const runtime = await request("/api/ide/delivery", undefined, "GET");
  assert.equal(runtime.windows, true, "Installed IDE retains independent Agent packaging");
  let agentInstaller = null;
  if (process.env.POROS_IDE_PACKAGE_ACCEPTANCE === "1") {
    const submitted = await request(route + "/jobs", {
      kind: "PACKAGE",
      input: {},
      expectedDigest: saved.digest,
      buildId: build.output.buildId,
    });
    const deadline = Date.now() + 300000;
    let packagedJob;
    do {
      packagedJob = (await request(route + "/jobs/" + submitted.job.id, undefined, "GET")).job;
      if (!["QUEUED", "RUNNING"].includes(packagedJob.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    } while (Date.now() < deadline);
    assert.equal(
      packagedJob.status,
      "SUCCEEDED",
      "Actual installed-IDE Agent packaging: " + JSON.stringify(packagedJob),
    );
    const ticket = await request(route + "/jobs/" + submitted.job.id + "/installer-ticket", {});
    const download = await fetch(base + ticket.url);
    assert.equal(download.status, 200);
    const bytes = new Uint8Array(await download.arrayBuffer());
    const { createHash } = await import("node:crypto");
    assert.equal(bytes.byteLength, packagedJob.output.installer.bytes);
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      packagedJob.output.installer.sha256,
    );
    agentInstaller = packagedJob.output.installer;
  }
  assert.deepEqual(errors, []);
  await app.close();
  app = null;
  assert.equal(
    await fetch(base + "/api/health", { signal: AbortSignal.timeout(1500) }).then(
      () => true,
      () => false,
    ),
    false,
    "Native-owned API must stop with the app",
  );
  if (before)
    assert.equal(
      (await fetch("http://127.0.0.1:8787/api/health")).ok,
      true,
      "Existing user's backend remains healthy",
    );
  await writeFile(
    path.join(evidence, "native.json"),
    JSON.stringify(
      {
        scope:
          "Actual Windows Electron IDE; direct source fixture, no model or supplier invocation",
        executablePath,
        native,
        embedded,
        repeatedNativeLaunchReusesWindow: true,
        uiInteraction: "Actual DOM events in a hidden native window; no OS mouse control",
        autoLogin: true,
        workbenchIsDefault: true,
        settingsForms: 4,
        actualIsolatedCompile: true,
        actualPreviewInput: 7,
        actualPreviewResult: 21,
        mobileAndPcPreview: true,
        previewWidths: { pc: pcWidth, mobile: mobileWidth },
        independentAgentPackagingAvailable: true,
        actualAgentInstaller: agentInstaller,
        ownedApiStoppedOnExit: true,
        existingUserServicePreserved: before,
        pageErrors: errors,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS native IDE: " +
      (packaged ? "packaged EXE" : "source Electron") +
      ", automatic login, secure renderer, four settings, real isolated compile/7*3 preview, native-owned API stopped, existing service preserved.",
  );
} catch (error) {
  const log = await readFile(path.join(state, "desktop.log"), "utf8").catch(() => "");
  await writeFile(path.join(evidence, "failure.log"), log);
  const diagnostics = await page
    ?.evaluate(async () => {
      const headers = { authorization: "Bearer " + localStorage.getItem("poros-token") };
      const response = await fetch("/api/ide/workspaces", { headers }).then((r) => r.json());
      const details = [];
      for (const workspace of response.workspaces || [])
        details.push(
          await fetch("/api/ide/workspaces/" + workspace.id, { headers }).then((r) => r.json()),
        );
      return { text: document.body.innerText, details };
    })
    .catch(() => null);
  if (diagnostics)
    diagnostics.frames = await Promise.all(
      page
        .frames()
        .map((frame) => frame.evaluate(() => document.body?.innerText).catch(() => null)),
    );
  await writeFile(
    path.join(evidence, "failure-details.json"),
    JSON.stringify(diagnostics, null, 2),
  );
  throw error;
} finally {
  await app?.close().catch(() => {});
  const settings = path.join(state, "deployment.env");
  if (
    await readFile(settings, "utf8").then(
      () => true,
      () => false,
    )
  ) {
    const containers = execFileSync(
      "docker",
      ["ps", "-aq", "--filter", "label=com.docker.compose.project=" + project],
      { encoding: "utf8", windowsHide: true },
    )
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    for (const id of containers) {
      const [container] = JSON.parse(
        execFileSync("docker", ["inspect", id], { encoding: "utf8", windowsHide: true }),
      );
      assert.equal(container.Config.Labels["com.docker.compose.project"], project);
      assert.ok(
        container.Mounts.every((mount) =>
          mount.Type === "volume"
            ? mount.Name.startsWith(project + "_")
            : path.resolve(mount.Source).startsWith(state + path.sep),
        ),
      );
    }
    execFileSync(
      "docker",
      [
        "compose",
        "-p",
        project,
        "--env-file",
        settings,
        "-f",
        path.join(root, "deploy/docker-compose.yml"),
        "down",
        "--volumes",
      ],
      { stdio: "pipe", windowsHide: true },
    );
  }
  assert.equal(path.dirname(state), path.resolve(stateRoot));
  assert.match(path.basename(state), /^ide-test-[a-f0-9]{12}$/);
  await rm(state, { recursive: true, force: true });
}

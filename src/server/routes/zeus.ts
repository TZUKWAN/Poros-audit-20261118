/**
 * ZEUS 外壳 API：动态模式目录、工作身份、设置与模型网关（规范 V1 §2/§3/§7/§9.3）。
 * 所有读数来自真实注册/配置/执行结果；目录条目不含六项固定枚举判断。
 */
import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requirePrincipal } from "../auth.js";
import { getDb } from "../db.js";
import { ApiError } from "../releases.js";
import { buildCatalog, listInstalledBundles, type ModePreferenceRow } from "../zeus/mode-catalog.js";
import { dshHost, fetchPanelRegistry } from "../zeus/dsh-host.js";
import {
  readSettings,
  writeSettings,
  GENERAL_DEFAULTS,
  MODEL_DEFAULTS,
  applyModelToHost,
  type GeneralSettings,
  type ModelSettings,
} from "../zeus/settings.js";
import { testMagpieConnection, DEFAULT_MAGPIE_BASEURL, type MagpieConfig } from "../zeus/magpie.js";
import {
  listMcpServers,
  upsertMcpServer,
  removeMcpServer,
  testMcpServer,
  type McpServerSpec,
} from "../zeus/mcp.js";
import { exportBackup } from "../zeus/backup.js";

const modeIdSchema = z.string().min(1).max(120);

async function loadPrefs(organizationId: string, userId: string): Promise<ModePreferenceRow[]> {
  const rows = await getDb().modePreference.findMany({
    where: { organizationId, userId },
  });
  return rows.map((row) => ({
    modeId: row.modeId,
    pinned: row.pinned,
    pinOrder: row.pinOrder,
    hidden: row.hidden,
    categoryOverride: row.categoryOverride,
  }));
}

export async function registerZeusRoutes(app: FastifyInstance) {
  const db = getDb();

  // ---------- 模式目录 ----------
  app.get("/api/zeus/modes", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    // 界面规模测试通道（规范 §13 T02）：显式参数注入明确标识的测试目录数据，
    // 默认关闭；测试数据带 scaleTest 标记，禁止被报告为真实插件集成。
    const query = z.object({ scaleTest: z.coerce.number().int().min(0).max(500).default(0) }).parse(req.query);
    const prefs = await loadPrefs(p.organizationId, p.userId);
    const catalog = await buildCatalog(prefs);
    const modes = [...catalog.modes];
    if (query.scaleTest > 0) {
      for (let index = 1; index <= query.scaleTest; index += 1) {
        modes.push({
          modeId: `scale-test-${index}`,
          displayName: `规模测试模式 ${index}`,
          brandName: "SCALE-TEST",
          description: "目录规模测试数据（仅界面规模验证，非真实插件）",
          aliases: [`scale${index}`],
          keywords: ["规模测试"],
          categoryId: ["creation", "research", "simulation", "other"][index % 4]!,
          icon: "extension",
          panelKey: `scale-test-panel-${index}`,
          sourcePluginId: "scale-test-fixture",
          sourceVersion: "0.0.0-test",
          launchKind: "workspace",
          capabilities: { create: true, continueWork: false, copy: false, export: false, multiInstance: true },
          dependencyNote: null,
          availability: "ready",
          external: true,
          pinned: false,
          pinOrder: null,
          hidden: false,
        });
      }
    }
    return {
      ok: true,
      modes,
      registryAt: catalog.registryAt,
      registrySource: catalog.registrySource,
      scaleTestCount: query.scaleTest,
    };
  });

  app.post("/api/zeus/modes/:modeId/pin", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const modeId = modeIdSchema.parse((req.params as { modeId: string }).modeId);
    const body = z.object({ pinned: z.boolean() }).parse(req.body);
    const existing = await db.modePreference.findUnique({
      where: { organizationId_userId_modeId: { organizationId: p.organizationId, userId: p.userId, modeId } },
    });
    let pinOrder: number | null = body.pinned ? (existing?.pinOrder ?? null) : null;
    if (body.pinned && pinOrder === null) {
      const max = await db.modePreference.aggregate({
        where: { organizationId: p.organizationId, userId: p.userId, pinned: true },
        _max: { pinOrder: true },
      });
      pinOrder = (max._max.pinOrder ?? 0) + 1;
    }
    await db.modePreference.upsert({
      where: { organizationId_userId_modeId: { organizationId: p.organizationId, userId: p.userId, modeId } },
      create: { organizationId: p.organizationId, userId: p.userId, modeId, pinned: body.pinned, pinOrder },
      update: { pinned: body.pinned, pinOrder },
    });
    return { ok: true, pinned: body.pinned, pinOrder };
  });

  // 恢复默认常用（§7.6）：清除该用户全部固定/排序偏好，目录回到内置默认六项
  app.delete("/api/zeus/modes/preferences", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const removed = await db.modePreference.deleteMany({
      where: { organizationId: p.organizationId, userId: p.userId },
    });
    return { ok: true, removed: removed.count };
  });

  app.post("/api/zeus/modes/reorder", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const body = z.object({ order: z.array(modeIdSchema).max(500) }).parse(req.body);
    await db.$transaction(
      body.order.map((modeId, index) =>
        db.modePreference.upsert({
          where: { organizationId_userId_modeId: { organizationId: p.organizationId, userId: p.userId, modeId } },
          create: { organizationId: p.organizationId, userId: p.userId, modeId, pinned: true, pinOrder: index + 1 },
          update: { pinned: true, pinOrder: index + 1 },
        }),
      ),
    );
    return { ok: true };
  });

  app.post("/api/zeus/modes/:modeId/visibility", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const modeId = modeIdSchema.parse((req.params as { modeId: string }).modeId);
    const body = z.object({ hidden: z.boolean() }).parse(req.body);
    await db.modePreference.upsert({
      where: { organizationId_userId_modeId: { organizationId: p.organizationId, userId: p.userId, modeId } },
      create: { organizationId: p.organizationId, userId: p.userId, modeId, hidden: body.hidden },
      update: { hidden: body.hidden },
    });
    return { ok: true, hidden: body.hidden };
  });

  // ---------- 工作身份 ----------
  const workFields = z.object({
    title: z.string().trim().min(1).max(120).optional(),
    draft: z.string().max(100000).optional(),
    viewState: z.record(z.string(), z.unknown()).optional(),
    artifactRef: z.record(z.string(), z.unknown()).nullable().optional(),
    status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
  });

  app.get("/api/zeus/works", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const query = z
      .object({ modeId: modeIdSchema.optional(), limit: z.coerce.number().int().min(1).max(200).default(30) })
      .parse(req.query);
    const works = await db.work.findMany({
      where: {
        organizationId: p.organizationId,
        createdBy: p.userId,
        status: "ACTIVE",
        ...(query.modeId ? { modeId: query.modeId } : {}),
      },
      orderBy: { lastOpenedAt: "desc" },
      take: query.limit,
    });
    return { ok: true, works };
  });

  app.post("/api/zeus/works", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const body = z
      .object({
        modeId: modeIdSchema,
        title: z.string().trim().min(1).max(120).optional(),
        conversationId: z.string().min(1).max(120).nullable().optional(),
        artifactRef: z.record(z.string(), z.unknown()).nullable().optional(),
      })
      .parse(req.body);
    // 同一会话不允许绑定两份工作（会话与工作一一对应）
    if (body.conversationId) {
      const clash = await db.work.findUnique({ where: { conversationId: body.conversationId } });
      if (clash && clash.organizationId === p.organizationId) throw new ApiError(409, "该会话已绑定其他工作");
    }
    const title = body.title || "未命名工作";
    const work = await db.work.create({
      data: {
        organizationId: p.organizationId,
        modeId: body.modeId,
        title,
        conversationId: body.conversationId ?? null,
        artifactRef: (body.artifactRef ?? undefined) as Prisma.InputJsonValue | undefined,
        createdBy: p.userId,
      },
    });
    return { ok: true, work };
  });

  // 创建副本：同一模式复制一份独立工作（草稿与视图状态随行；会话绑定不复制的
  // 原因：会话与工作一一对应，副本会建立自己的新会话）
  app.post("/api/zeus/works/:id/duplicate", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const id = z.string().min(1).max(64).parse((req.params as { id: string }).id);
    const source = await db.work.findFirst({
      where: { id, organizationId: p.organizationId, createdBy: p.userId },
    });
    if (!source) throw new ApiError(404, "未找到该工作");
    const work = await db.work.create({
      data: {
        organizationId: p.organizationId,
        modeId: source.modeId,
        title: `${source.title}（副本）`.slice(0, 120),
        artifactRef: (source.artifactRef ?? undefined) as Prisma.InputJsonValue | undefined,
        draft: source.draft,
        viewState: source.viewState as Prisma.InputJsonValue,
        createdBy: p.userId,
      },
    });
    return { ok: true, work };
  });

  app.get("/api/zeus/works/:id", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const work = await db.work.findFirst({
      where: { id: (req.params as { id: string }).id, organizationId: p.organizationId },
    });
    if (!work || (work.createdBy !== p.userId && !["ADMIN"].includes(p.role)))
      throw new ApiError(404, "工作不存在");
    return { ok: true, work };
  });

  app.patch("/api/zeus/works/:id", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const body = workFields.parse(req.body);
    const existing = await db.work.findFirst({
      where: { id: (req.params as { id: string }).id, organizationId: p.organizationId },
    });
    if (!existing || existing.createdBy !== p.userId) throw new ApiError(404, "工作不存在");
    const data: Prisma.WorkUncheckedUpdateInput = {};
    if (body.title !== undefined) data.title = body.title;
    if (body.draft !== undefined) data.draft = body.draft;
    if (body.viewState !== undefined) data.viewState = body.viewState as Prisma.InputJsonValue;
    if (body.artifactRef !== undefined)
      data.artifactRef =
        body.artifactRef === null
          ? Prisma.DbNull
          : (body.artifactRef as Prisma.InputJsonValue);
    if (body.status !== undefined) data.status = body.status;
    const work = await db.work.update({ where: { id: existing.id }, data });
    return { ok: true, work };
  });

  app.post("/api/zeus/works/:id/opened", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const existing = await db.work.findFirst({
      where: { id: (req.params as { id: string }).id, organizationId: p.organizationId },
    });
    if (!existing || existing.createdBy !== p.userId) throw new ApiError(404, "工作不存在");
    await db.work.update({ where: { id: existing.id }, data: { lastOpenedAt: new Date() } });
    return { ok: true };
  });

  app.post("/api/zeus/works/:id/stop", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const existing = await db.work.findFirst({
      where: { id: (req.params as { id: string }).id, organizationId: p.organizationId },
    });
    if (!existing || existing.createdBy !== p.userId) throw new ApiError(404, "工作不存在");
    const body = z.object({ cleared: z.boolean().default(false) }).parse(req.body ?? {});
    const work = await db.work.update({
      where: { id: existing.id },
      data: { stopRequested: !body.cleared },
    });
    return { ok: true, work };
  });

  // ---------- DSH 宿主 ----------
  app.get("/api/zeus/dsh", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const status = dshHost.status();
    const registry = await fetchPanelRegistry();
    return { ok: true, host: status, registry, bundles: listInstalledBundles() };
  });

  app.post("/api/zeus/dsh/start", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    try {
      const url = await dshHost.ensureRunning();
      return { ok: true, url, host: dshHost.status() };
    } catch (error) {
      throw new ApiError(502, error instanceof Error ? error.message : "DSH 宿主启动失败");
    }
  });

  app.post("/api/zeus/dsh/restart", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    try {
      const url = await dshHost.restart();
      return { ok: true, url, host: dshHost.status() };
    } catch (error) {
      throw new ApiError(502, error instanceof Error ? error.message : "DSH 宿主重启失败");
    }
  });

  // ---------- 设置 ----------
  const settingsKeys = ["general", "model", "files", "extensions", "about"] as const;

  app.get("/api/zeus/settings/:key", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const key = z.enum(settingsKeys).parse((req.params as { key: string }).key);
    const general = await readSettings<GeneralSettings>(p, "general", GENERAL_DEFAULTS);
    const model = await readSettings<ModelSettings>(p, "model", MODEL_DEFAULTS);
    if (key === "general") return { ok: true, value: general };
    if (key === "model") return { ok: true, value: model };
    const row = await db.zeusSetting.findUnique({
      where: { organizationId_userId_key: { organizationId: p.organizationId, userId: p.userId, key } },
    });
    return { ok: true, value: row?.value ?? null };
  });

  app.put("/api/zeus/settings/:key", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const key = z.enum(settingsKeys).parse((req.params as { key: string }).key);
    if (key === "general") {
      const value = z
        .object({
          theme: z.enum(["system", "light", "dark"]).default(GENERAL_DEFAULTS.theme),
          fontSize: z.enum(["standard", "large"]).default(GENERAL_DEFAULTS.fontSize),
          newWorkOpenMode: z.enum(["window", "tab"]).default(GENERAL_DEFAULTS.newWorkOpenMode),
          closeRunningWork: z.enum(["background", "ask"]).default(GENERAL_DEFAULTS.closeRunningWork),
          restoreOnStart: z.boolean().default(GENERAL_DEFAULTS.restoreOnStart),
        })
        .parse(req.body);
      const saved = await writeSettings(p, "general", value);
      return { ok: true, value: saved };
    }
    if (key === "model") {
      const current = await readSettings<ModelSettings>(p, "model", MODEL_DEFAULTS);
      const value = z
        .object({
          magpieBaseUrl: z.string().url().max(300).default(current.magpieBaseUrl),
          defaultModel: z.string().max(200).nullable().default(current.defaultModel),
          lastTestAt: z.string().max(40).nullable().default(current.lastTestAt),
          lastTestSummary: z.record(z.string(), z.unknown()).nullable().default(current.lastTestSummary),
        })
        .parse(req.body);
      const saved = await writeSettings<ModelSettings>(p, "model", {
        ...value,
        appliedToHost: false, // 变更后需重新应用
      });
      return { ok: true, value: saved };
    }
    const value = z.record(z.string(), z.unknown()).parse(req.body ?? {});
    const saved = await writeSettings(p, key, value);
    return { ok: true, value: saved };
  });

  // ---------- 模型网关 ----------
  app.post("/api/zeus/model/test", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const body = z
      .object({
        baseUrl: z.string().url().max(300).optional(),
        apiKey: z.string().max(400).optional(),
        model: z.string().max(200).optional(),
        generate: z.boolean().default(true),
      })
      .parse(req.body ?? {});
    const current = await readSettings<ModelSettings>(p, "model", MODEL_DEFAULTS);
    const config: Pick<MagpieConfig, "baseUrl" | "apiKey"> = {
      baseUrl: body.baseUrl || current.magpieBaseUrl || DEFAULT_MAGPIE_BASEURL,
      apiKey: body.apiKey !== undefined ? body.apiKey : process.env.ZEUS_MAGPIE_API_KEY || null,
    };
    const result = await testMagpieConnection(config, {
      probeModel: body.model,
      generate: body.generate,
    });
    await writeSettings<ModelSettings>(p, "model", {
      ...current,
      magpieBaseUrl: config.baseUrl,
      lastTestAt: new Date().toISOString(),
      lastTestSummary: result as unknown as Record<string, unknown>,
    });
    return { ok: true, result };
  });

  app.post("/api/zeus/model/apply", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const body = z
      .object({ models: z.array(z.string().max(200)).max(200).default([]) })
      .parse(req.body ?? {});
    const current = await readSettings<ModelSettings>(p, "model", MODEL_DEFAULTS);
    try {
      await applyModelToHost(current, body.models);
    } catch (error) {
      throw new ApiError(502, error instanceof Error ? error.message : "应用到宿主失败");
    }
    const saved = await writeSettings<ModelSettings>(p, "model", { ...current, appliedToHost: true });
    return { ok: true, value: saved, host: dshHost.status() };
  });

  // ---------- MCP 管理（规范 §7.4/§8，T22）----------
  const mcpSpecSchema = z
    .object({
      id: z.string().regex(/^[A-Za-z0-9._-]+$/).max(80),
      serverName: z.string().min(1).max(120),
      transport: z.enum(["stdio", "http"]),
      command: z.string().max(500).optional(),
      args: z.array(z.string().max(500)).max(50).optional(),
      env: z.record(z.string(), z.string().max(2000)).optional(),
      url: z.string().max(500).optional(),
      failOnStartupError: z.boolean().default(false),
      // 可选的工具试调（仅测试时使用；给定了才真实执行 tools/call）
      testCall: z
        .object({
          name: z.string().min(1).max(120),
          args: z.record(z.string(), z.unknown()),
        })
        .optional(),
    })
    .refine(
      (value) => (value.transport === "stdio" ? Boolean(value.command) : Boolean(value.url)),
      { message: "stdio 需要 command；http 需要 url" },
    );

  app.get("/api/zeus/mcp", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    const { servers, parseError } = listMcpServers();
    return { ok: true, servers, parseError };
  });

  app.post("/api/zeus/mcp", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    if (!["ADMIN", "BUILDER"].includes(p.role))
      throw new ApiError(403, "添加 MCP 需要 ADMIN/BUILDER 角色");
    const spec = mcpSpecSchema.parse(req.body) as unknown as McpServerSpec;
    upsertMcpServer(spec);
    return { ok: true, note: "已写入 ZEUS 档案；宿主重启后由 DSH 原生 MCP 客户端装载" };
  });

  app.delete("/api/zeus/mcp/:id", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    if (!["ADMIN", "BUILDER"].includes(p.role))
      throw new ApiError(403, "移除 MCP 需要 ADMIN/BUILDER 角色");
    const id = z.string().regex(/^[A-Za-z0-9._-]+$/).max(80).parse((req.params as { id: string }).id);
    const { removed } = removeMcpServer(id);
    if (!removed) throw new ApiError(404, "未找到该 MCP 服务器");
    return { ok: true };
  });

  app.post("/api/zeus/mcp/test", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    // 与 MCP 管理操作同权限：该接口会按请求内容启动服务端进程
    if (!["ADMIN", "BUILDER"].includes(p.role))
      throw new ApiError(403, "测试 MCP 连接需要 ADMIN/BUILDER 角色");
    const spec = mcpSpecSchema.parse(req.body) as unknown as McpServerSpec;
    const result = await testMcpServer(spec);
    return { ok: true, result };
  });

  // ---------- 备份（规范 §7.5/T29）----------
  app.post("/api/zeus/backup/export", async (req, reply) => {
    const p = requirePrincipal(req, reply);
    if (!p) return;
    if (p.role !== "ADMIN") throw new ApiError(403, "备份导出需要 ADMIN 角色");
    const body = z.object({ directory: z.string().min(1).max(500) }).parse(req.body);
    try {
      const result = await exportBackup(body.directory);
      return { ok: true, ...result };
    } catch (error) {
      // 备份失败均为管理员可诊断问题（目录/docker/凭据），如实带出原因
      throw new ApiError(400, error instanceof Error ? error.message : "备份导出失败");
    }
  });
}

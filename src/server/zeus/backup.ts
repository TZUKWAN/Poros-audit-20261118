/**
 * 备份导出与恢复校验（规范 V1 §7.5/T29）。
 * 导出 = 对当前 DATABASE_URL 指向的 Postgres 执行真实 pg_dump（经容器内
 * pg_dump，避免宿主安装依赖），产物为可还原的 SQL 文件 + 表行数清单。
 * 恢复校验 = 将备份还原到一个全新的临时数据库（zeus_restore_verify_<ts>），
 * 对比源/目标表行数后如实报告；**不触碰线上库**——覆盖式还原属破坏性操作，
 * 保留为迁移说明中的手工流程，UI 仅提供验证能力。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getDb } from "../db.js";

function runCapture(
  command: string,
  args: string[],
  options: { timeoutMs?: number; onStdout?: (chunk: string) => void } = {},
): Promise<{ code: number | null; stdout: string; stderr: string; error: string | null }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: options.timeoutMs ?? 120000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stdout += text;
      options.onStdout?.(text);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.once("error", (error) => resolve({ code: null, stdout, stderr, error: error.message }));
    child.once("close", (code) => resolve({ code, stdout, stderr, error: null }));
  });
}

interface DbTarget {
  host: string;
  port: string;
  user: string;
  database: string;
  container: string | null;
}

export function parseDatabaseUrl(url: string): DbTarget | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") return null;
    return {
      host: parsed.hostname,
      port: parsed.port || "5432",
      user: decodeURIComponent(parsed.username),
      database: parsed.pathname.replace(/^\//, ""),
      container: null,
    };
  } catch {
    return null;
  }
}

async function findContainerByPort(port: string): Promise<string | null> {
  const result = await runCapture("docker", ["ps", "--format", "{{.Names}} {{.Ports}}"], { timeoutMs: 15000 });
  if (result.error || result.code !== 0) return null;
  for (const line of result.stdout.split(/\r?\n/)) {
    if (line.includes(`:${port}->`)) {
      const name = line.split(" ")[0]?.trim();
      if (name) return name;
    }
  }
  return null;
}

export interface BackupExportResult {
  file: string;
  bytes: number;
  tables: Array<{ name: string; rows: number }>;
  verify: { ok: boolean; detail: string };
}

export async function exportBackup(directory: string): Promise<BackupExportResult> {
  const databaseUrl = process.env.DATABASE_URL ?? "";
  const target = parseDatabaseUrl(databaseUrl);
  if (!target) throw new Error("DATABASE_URL 无法解析（非 Postgres）");
  if (!existsSync(directory))
    throw new Error(`备份目录不存在：${directory}`);
  const container = target.container ?? (await findContainerByPort(target.port));
  if (!container) throw new Error(`未找到承载端口 ${target.port} 的 Postgres 容器（需要 docker CLI）`);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(directory, `zeus-backup-${stamp}.sql`);
  const dump = await runCapture(
    "docker",
    ["exec", container, "pg_dump", "-U", target.user, "-d", target.database],
    { timeoutMs: 300000 },
  );
  if (dump.code !== 0 || dump.stdout.length === 0)
    throw new Error(`pg_dump 失败：${(dump.stderr || dump.error || "无输出").slice(0, 300)}`);
  writeFileSync(file, dump.stdout, "utf8");
  const bytes = statSync(file).size;

  const db = getDb();
  const tables: Array<{ name: string; rows: number }> = [];
  const tableRows = await db.$queryRawUnsafe<Array<{ relname: string; n_live_tup: string }>>(
    `SELECT relname, n_live_tup FROM pg_stat_user_tables ORDER BY n_live_tup DESC`,
  );
  for (const row of tableRows) {
    tables.push({ name: row.relname, rows: Number(row.n_live_tup) });
  }

  // 备份可还原性校验：SQL 复制进容器 → 还原到临时库 → 对比行数 → 清理临时库
  const verifyDb = `zeus_restore_verify_${stamp.replace(/-/g, "").slice(0, 14)}`;
  const verify: BackupExportResult["verify"] = { ok: false, detail: "未执行" };
  const create = await runCapture(
    "docker",
    ["exec", container, "psql", "-U", target.user, "-d", "postgres", "-c", `CREATE DATABASE "${verifyDb}"`],
    { timeoutMs: 60000 },
  );
  if (create.code !== 0 && !create.stderr.includes("already exists")) {
    verify.detail = `临时库创建失败：${create.stderr.slice(0, 200)}`;
  } else {
    const containerTemp = `/tmp/${path.basename(file)}`;
    const cp = await runCapture("docker", ["cp", file, `${container}:${containerTemp}`], { timeoutMs: 120000 });
    if (cp.code !== 0) {
      verify.detail = `备份文件复制进容器失败：${cp.stderr.slice(0, 200)}`;
    } else {
      const restore = await runCapture(
        "docker",
        ["exec", container, "psql", "-U", target.user, "-d", verifyDb, "--set", "ON_ERROR_STOP=1", "-f", containerTemp],
        { timeoutMs: 300000 },
      );
      const errors = restore.stderr
        .split(/\r?\n/)
        .filter((line) => line.startsWith("pg_dump:") || line.includes("FATAL") || line.includes("ERROR"))
        .length;
      const counts = await runCapture(
        "docker",
        [
          "exec",
          container,
          "psql",
          "-U",
          target.user,
          "-d",
          verifyDb,
          "-t",
          "-c",
          `SELECT COALESCE(SUM(n_live_tup),0) FROM pg_stat_user_tables`,
        ],
        { timeoutMs: 60000 },
      );
      const restoredRows = Number(counts.stdout.trim() || 0);
      const sourceRows = tables.reduce((sum, table) => sum + table.rows, 0);
      if (restore.code !== 0 || errors > 0) {
        verify.detail = `还原报错 ${errors} 处：${restore.stderr.slice(0, 200)}`;
      } else if (restoredRows >= sourceRows) {
        verify.ok = true;
        verify.detail = `还原到临时库 ${verifyDb} 成功（行数 ${restoredRows} ≥ 源 ${sourceRows}）`;
      } else {
        verify.detail = `还原完成但行数偏差：临时库 ${restoredRows} < 源 ${sourceRows}（统计信息延迟可导致）`;
      }
      await runCapture("docker", ["exec", container, "psql", "-U", target.user, "-d", "postgres", "-c", `DROP DATABASE "${verifyDb}"`], { timeoutMs: 60000 });
      await runCapture("docker", ["exec", container, "rm", "-f", containerTemp], { timeoutMs: 60000 });
    }
  }

  return { file, bytes, tables, verify };
}

export { runCapture };

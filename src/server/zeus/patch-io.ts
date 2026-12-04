/**
 * ZEUS 档案 cordis.patch.yml 的受控读写（模型层与 MCP 管理共用）。
 * 档案 patch 同属多个功能（webserver / llm-pi-ai / agent-default-model /
 * dsh-mcp-client / ui-settings…），任何写入都必须：
 * 1) 解析现有文档，失败（含 !!js 无法解析）时拒绝写入并如实说明，绝不整体覆盖；
 * 2) 只改动目标条目，其余条目原样保留；
 * 3) 先写临时文件再替换；写入前留有原文，替换异常时回滚。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseDocument, stringify as stringifyYaml } from "yaml";
import { zeusDshHome } from "./dsh-host.js";

export interface PatchEntry {
  id?: string;
  name?: string;
  inject?: string[];
  config?: Record<string, unknown>;
  [key: string]: unknown;
}

export function profilePatchPath(): string {
  return path.join(
    zeusDshHome(),
    "profiles",
    process.env.ZEUS_DSH_PROFILE || "zeus",
    "cordis.patch.yml",
  );
}

export interface PatchDoc {
  entries: PatchEntry[];
  raw: string;
  existed: boolean;
  parseError: string | null;
}

export function readPatch(): PatchDoc {
  const file = profilePatchPath();
  if (!existsSync(file)) return { entries: [], raw: "", existed: false, parseError: null };
  const raw = readFileSync(file, "utf8");
  // parseDocument 而非 parse：!!js 等无法解析的 tag 只产生 warning 不抛错，
  // 若放任解析会在写回时把原表达式静默破坏为 null——必须视为拒绝写入。
  const doc = parseDocument(raw);
  const problems = [...doc.errors, ...doc.warnings];
  if (problems.length > 0)
    return {
      entries: [],
      raw,
      existed: true,
      parseError: `档案 patch 含无法安全解析的内容（如 !!js 表达式），为避免覆盖拒绝写入：${problems[0]?.message?.slice(0, 160) ?? "未知解析问题"}`,
    };
  const parsed = doc.toJS() as PatchEntry[] | null;
  if (!Array.isArray(parsed))
    return { entries: [], raw, existed: true, parseError: `patch 顶层不是列表，拒绝自动改写` };
  return { entries: parsed, raw, existed: true, parseError: null };
}

/** 按 id upsert：存在则整条替换，不存在则追加；其余条目不动。 */
export function upsertEntry(entries: PatchEntry[], entry: PatchEntry): PatchEntry[] {
  const index = entries.findIndex((e) => e.id === entry.id);
  if (index < 0) return [...entries, entry];
  const next = [...entries];
  next[index] = entry;
  return next;
}

/** 按 id 删除；返回是否发生变化。 */
export function removeEntryById(entries: PatchEntry[], id: string): { entries: PatchEntry[]; changed: boolean } {
  const next = entries.filter((e) => e.id !== id);
  return { entries: next, changed: next.length !== entries.length };
}

/**
 * 受控写回：mutate 只允许增删改目标条目。解析失败时抛错（不写盘）；
 * 替换失败时把原文写回（回滚），并把异常抛给调用方。
 */
export function writePatch(mutate: (entries: PatchEntry[]) => PatchEntry[]): { before: string; after: string } {
  const file = profilePatchPath();
  mkdirSync(path.dirname(file), { recursive: true });
  const doc = readPatch();
  if (doc.parseError) throw new Error(doc.parseError);
  const text = stringifyYaml(mutate(doc.entries), { lineWidth: 0 });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text, "utf8");
  try {
    if (existsSync(file)) unlinkSync(file);
    renameSync(tmp, file);
  } catch (error) {
    try {
      if (doc.existed) writeFileSync(file, doc.raw, "utf8");
    } catch {
      /* 回滚失败时保留 tmp 供手工恢复 */
    }
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      /* 保留 tmp 供手工恢复 */
    }
    throw error instanceof Error ? error : new Error(String(error));
  }
  return { before: doc.raw, after: text };
}

/**
 * ZEUS 公共设置（规范 V1 §7，对照 assets/04_settings.png）。
 * 六分类：常规/模型/扩展与模式/文件与恢复/账号与授权/关于与帮助。
 * 打开设置不清空当前工作；一般开关即时保存；连接与有副作用操作用明确按钮。
 */
import { useEffect, useState } from "react";
import { zeusApi } from "./api.js";
import { getToken } from "../api.js";
import { categoryLabel, type CatalogMode, type GeneralSettings, type MagpieTestResult, type ModelSettings } from "./types.js";
import { api } from "../api.js";
import type { OrgInfo } from "../api.js";

type Category = "general" | "model" | "extensions" | "files" | "account" | "about";

const CATEGORY_LABELS: Array<[Category, string, string]> = [
  ["general", "常规", "外观和日常打开方式"],
  ["model", "模型", "模型网关连接与默认模型"],
  ["extensions", "扩展与模式", "工作模式、插件、Skill、MCP"],
  ["files", "文件与恢复", "保存、启动恢复与备份"],
  ["account", "账号与授权", "账号状态与已授权能力"],
  ["about", "关于与帮助", "版本、诊断与兼容入口"],
];

interface SettingsViewProps {
  initialCategory: Category;
  /** 从工作外壳「模式设置」进入时定位的模式 */
  focusModeId?: string | null;
  auth: OrgInfo;
  modes: CatalogMode[];
  onPinnedModesReset: () => void;
  onSignOut: () => void;
  onClose: () => void;
  /** 兼容入口：打开旧版工作台视图 */
  onOpenLegacy: (tab: string) => void;
}

export function SettingsView({
  initialCategory,
  focusModeId,
  auth,
  modes,
  onPinnedModesReset,
  onSignOut,
  onClose,
  onOpenLegacy,
}: SettingsViewProps) {
  const [category, setCategory] = useState<Category>(initialCategory);
  useEffect(() => {
    if (!focusModeId) return;
    document.getElementById("zeus-mode-focus-row")?.scrollIntoView({ block: "center" });
  }, [focusModeId]);
  const [extTab, setExtTab] = useState<"modes" | "plugins" | "skills" | "mcp">("modes");

  return (
    <div className="mx-auto min-h-dvh max-w-[1100px] px-4 pb-16 lg:px-8">
      <header className="flex items-center justify-between py-4">
        <h1 className="text-xl font-bold text-[#1d2b24]">设置</h1>
        <button
          className="min-h-8 rounded-lg px-2.5 text-sm text-[#5c5a55] hover:bg-[#efeeea]"
          onClick={onClose}
        >
          关闭后返回原工作 ×
        </button>
      </header>
      <div className="mt-2 grid grid-cols-[180px_1fr] gap-6">
        <nav aria-label="设置分类" className="flex flex-col gap-1">
          {CATEGORY_LABELS.map(([id, label, hint]) => (
            <button
              key={id}
              className={`rounded-xl px-3 py-2 text-left ${category === id ? "bg-[#eaf3ec]" : "hover:bg-[#f4f3ef]"}`}
              aria-current={category === id ? "page" : undefined}
              onClick={() => setCategory(id)}
            >
              <span className={`block text-sm ${category === id ? "font-semibold text-[#1d5c47]" : "text-[#33322e]"}`}>{label}</span>
              <span className="block text-xs text-[#9a978f]">{hint}</span>
            </button>
          ))}
        </nav>
        <section className="min-w-0">
          {category === "general" && <GeneralSection onPinnedModesReset={onPinnedModesReset} />}
          {category === "model" && <ModelSection />}
          {category === "extensions" && (
            <ExtensionsSection
              tab={extTab}
              onTab={setExtTab}
              modes={modes}
              onPinnedModesReset={onPinnedModesReset}
              focusModeId={focusModeId}
            />
          )}
          {category === "files" && <FilesSection />}
          {category === "account" && (
            <AccountSection auth={auth} onSignOut={onSignOut} onOpenLegacy={onOpenLegacy} />
          )}
          {category === "about" && <AboutSection onOpenLegacy={onOpenLegacy} />}
        </section>
      </div>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eeece6] py-3.5">
      <div className="min-w-0">
        <p className="text-sm text-[#1d2b24]">{label}</p>
        {hint && <p className="mt-0.5 text-xs text-[#9a978f]">{hint}</p>}
      </div>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

function Choice<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<[T, string]>;
  onChange: (next: T) => void;
}) {
  return (
    <div role="radiogroup" className="flex rounded-xl border border-[#e0ded8] bg-white p-1">
      {options.map(([id, label]) => (
        <button
          key={id}
          role="radio"
          aria-checked={value === id}
          className={`min-h-8 rounded-lg px-3 text-sm ${value === id ? "bg-[#eaf3ec] font-medium text-[#1d5c47]" : "text-[#5c5a55] hover:bg-[#f4f3ef]"}`}
          onClick={() => onChange(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function GeneralSection({ onPinnedModesReset }: { onPinnedModesReset: () => void }) {
  const [value, setValue] = useState<GeneralSettings | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    void zeusApi.settings("general").then(({ value }) => setValue(value)).catch((f: Error) => setError(f.message));
  }, []);
  const update = async (patch: Partial<GeneralSettings>) => {
    if (!value) return;
    const next = { ...value, ...patch };
    setValue(next);
    try {
      await zeusApi.saveSettings("general", next);
    } catch (failure) {
      setError((failure as Error).message);
    }
  };
  if (!value) return <p className="py-4 text-sm text-[#8a887f]">读取中…</p>;
  return (
    <div>
      <h2 className="text-lg font-semibold text-[#1d2b24]">常规</h2>
      {error && <p role="alert" className="mt-2 text-sm text-[#a1301c]">{error}</p>}
      <div className="mt-2">
        <Row label="主题" hint="立即生效">
          <Choice
            value={value.theme}
            options={[["system", "跟随系统"], ["light", "浅色"], ["dark", "深色"]]}
            onChange={(theme) => void update({ theme })}
          />
        </Row>
        <Row label="文字大小" hint="外壳立即生效；原生面板按其适配能力处理">
          <Choice
            value={value.fontSize}
            options={[["standard", "标准"], ["large", "较大"]]}
            onChange={(fontSize) => void update({ fontSize })}
          />
        </Row>
        <Row label="新工作打开方式" hint="影响之后的新工作；单次可在＋新开面板临时选择">
          <Choice
            value={value.newWorkOpenMode}
            options={[["window", "独立窗口"], ["tab", "新标签页"]]}
            onChange={(newWorkOpenMode) => void update({ newWorkOpenMode })}
          />
        </Row>
        <Row label="运行中工作被关闭" hint="首次后台运行时会说明返回入口；始终保留任务内停止按钮">
          <Choice
            value={value.closeRunningWork}
            options={[["background", "后台继续"], ["ask", "询问"]]}
            onChange={(closeRunningWork) => void update({ closeRunningWork })}
          />
        </Row>
        <Row label="启动时恢复上次工作">
          <input
            type="checkbox"
            checked={value.restoreOnStart}
            onChange={(event) => void update({ restoreOnStart: event.target.checked })}
            aria-label="启动时恢复上次工作"
          />
        </Row>
        <Row label="常用模式顺序" hint="在首页调整；此处恢复默认固定与排序">
          <button
            className="min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm hover:bg-[#f4f3ef]"
            onClick={() => {
              if (window.confirm("恢复默认将清除你的固定与排序（不影响任何工作与作品），继续吗？"))
                void zeusApi.resetPinnedModes().then(onPinnedModesReset);
            }}
          >
            恢复默认
          </button>
        </Row>
      </div>
      <p className="mt-4 text-xs text-[#9a978f]">后台任务在「已打开」中返回。专业参数留在各自模式界面。</p>
    </div>
  );
}

function ModelSection() {
  const [value, setValue] = useState<ModelSettings | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [testing, setTesting] = useState(false);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<MagpieTestResult | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    void zeusApi.settings("model").then(({ value }) => {
      setValue(value);
      setBaseUrl(value.magpieBaseUrl);
      setModel(value.defaultModel ?? "");
    }).catch((f: Error) => setError(f.message));
  }, []);

  const runTest = async () => {
    setTesting(true);
    setError("");
    setResult(null);
    try {
      const response = await zeusApi.testModel({
        baseUrl: baseUrl || undefined,
        apiKey: apiKey || undefined,
        model: model || undefined,
      });
      setResult(response.result);
      const refreshed = await zeusApi.settings("model");
      setValue(refreshed.value);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setTesting(false);
    }
  };

  const applyToHost = async () => {
    // 如实告知：应用模型会重启 DSH 宿主，运行中工作的当前会话会被中断
    if (!window.confirm("应用模型将重启 DSH 宿主：运行中工作的当前会话会被中断（工作记录保留），确定继续吗？")) {
      return;
    }
    setApplying(true);
    setError("");
    setNotice("");
    try {
      const models = result?.models.sample?.length ? result.models.sample : [];
      await zeusApi.saveSettings("model", { magpieBaseUrl: baseUrl, defaultModel: model || null });
      const response = await zeusApi.applyModel(models);
      setNotice(
        `已写入 ZEUS 档案并重启宿主（${response.host.state}）。运行中工作的当前会话已按提示中断；重新打开工作即用新模型。`,
      );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setApplying(false);
    }
  };

  if (!value) return <p className="py-4 text-sm text-[#8a887f]">读取中…</p>;
  return (
    <div>
      <h2 className="text-lg font-semibold text-[#1d2b24]">模型</h2>
      <p className="mt-1 text-sm text-[#6b695f]">
        供应商、账号与路由由 Magpie 管理。ZEUS 连接网关，读取可用模型并设置默认值。
      </p>
      {error && <p role="alert" className="mt-2 text-sm text-[#a1301c]">{error}</p>}
      {notice && <p role="status" className="mt-2 text-sm text-[#1d5c47]">{notice}</p>}
      <div className="mt-2">
        <Row label="Magpie 连接地址" hint="默认自动发现本机实例，可改指其他实例">
          <input
            className="h-9 w-72 rounded-lg border border-[#e0ded8] px-3 text-sm focus:border-[#2f6b52] focus:outline-none"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            aria-label="Magpie 连接地址"
          />
        </Row>
        <Row label="连接凭据" hint="网关要求时填写；独立保存，界面不回显完整内容">
          <input
            type="password"
            className="h-9 w-72 rounded-lg border border-[#e0ded8] px-3 text-sm focus:border-[#2f6b52] focus:outline-none"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder="留空表示网关无需凭据"
            aria-label="连接凭据"
          />
        </Row>
        <Row label="测试连接" hint="分项显示：连通 / 模型目录 / 真实流式生成">
          <button
            className="min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm hover:bg-[#f4f3ef] disabled:opacity-60"
            disabled={testing}
            onClick={() => void runTest()}
          >
            {testing ? "测试中…" : "测试连接"}
          </button>
        </Row>
        <Row label="全局默认模型" hint="目录中的模型仅代表发现成功；运行中任务保留原路由">
          {result?.models.ok ? (
            <select
              className="h-9 w-72 rounded-lg border border-[#e0ded8] bg-white px-2 text-sm"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              aria-label="全局默认模型"
            >
              <option value="">选择模型…</option>
              {result.models.sample.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="h-9 w-72 rounded-lg border border-[#e0ded8] px-3 text-sm"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="先测试连接以发现模型目录"
              aria-label="全局默认模型"
            />
          )}
        </Row>
        <Row label="应用到模式宿主" hint="把网关与默认模型写入 ZEUS 档案并重启 DSH 宿主">
          <button
            className="min-h-8 rounded-lg bg-[#eaf3ec] px-3 text-sm font-semibold text-[#1d5c47] hover:bg-[#dcebe0] disabled:opacity-60"
            disabled={applying}
            onClick={() => void applyToHost()}
          >
            {applying ? "应用中…" : value.appliedToHost ? "重新应用" : "连接并应用"}
          </button>
        </Row>
      </div>
      {result && (
        <div className="mt-3 rounded-xl border border-[#e0ded8] bg-white p-3 text-sm">
          <p className={result.reachable.ok ? "text-[#1d5c47]" : "text-[#a1301c]"}>
            连通：{result.reachable.detail}（{result.reachable.ms}ms）
          </p>
          <p className={result.models.ok ? "text-[#1d5c47]" : "text-[#a1301c]"}>
            目录：{result.models.detail}
          </p>
          <p className={result.generation.ok ? "text-[#1d5c47]" : "text-[#a1301c]"}>
            生成：{result.generation.detail}
            {result.generation.model ? `（${result.generation.model}）` : ""}
          </p>
          <p className="mt-1 text-xs text-[#9a978f]">
            已发现 ≠ 已测试 ≠ 生成成功，三项分别显示。最近测试：{value.lastTestAt ?? "—"}
          </p>
        </div>
      )}
    </div>
  );
}

function ExtensionsSection({
  tab,
  onTab,
  modes,
  onPinnedModesReset,
  focusModeId,
}: {
  tab: "modes" | "plugins" | "skills" | "mcp";
  onTab: (tab: "modes" | "plugins" | "skills" | "mcp") => void;
  modes: CatalogMode[];
  onPinnedModesReset: () => void;
  focusModeId?: string | null;
}) {
  const [dsh, setDsh] = useState<{
    state: string;
    url: string | null;
    profile: string;
    lastError: string | null;
    bundles: Array<{ name: string; version: string | null; hasClient: boolean; bundle: boolean; linkTarget: string | null }>;
  } | null>(null);
  useEffect(() => {
    void zeusApi.dsh().then(({ host, bundles }) => setDsh({ ...host, bundles })).catch(() => {});
  }, [tab]);
  const tabs: Array<["modes" | "plugins" | "skills" | "mcp", string]> = [
    ["modes", "工作模式"],
    ["plugins", "插件"],
    ["skills", "Skill"],
    ["mcp", "MCP"],
  ];
  return (
    <div>
      <h2 className="text-lg font-semibold text-[#1d2b24]">扩展与模式</h2>
      <div role="tablist" aria-label="扩展类型" className="mt-2 flex gap-1 border-b border-[#eeece6] pb-1">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`min-h-8 rounded-lg px-3 text-sm ${tab === id ? "bg-[#eaf3ec] font-semibold text-[#1d5c47]" : "text-[#5c5a55] hover:bg-[#f4f3ef]"}`}
            onClick={() => onTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "modes" && (
        <div className="mt-3">
          <ul className="divide-y divide-[#eeece6]">
            {modes.map((mode) => (
              <li
                key={mode.modeId}
                id={focusModeId === mode.modeId ? "zeus-mode-focus-row" : undefined}
                className={`flex flex-wrap items-center justify-between gap-2 py-3 ${
                  focusModeId === mode.modeId ? "rounded-lg bg-[#eaf3ec] px-2 ring-1 ring-[#1d5c47]" : ""
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm text-[#1d2b24]">
                    {mode.displayName}
                    {mode.brandName ? <span className="text-[#8a887f]"> · {mode.brandName}</span> : null}
                    {mode.external ? <span className="ml-1 rounded bg-[#eef4ee] px-1 text-xs text-[#1d5c47]">外部</span> : null}
                  </p>
                  <p className="mt-0.5 text-xs text-[#9a978f]">
                    来源 {mode.sourcePluginId ?? "—"} {mode.sourceVersion ? `v${mode.sourceVersion}` : ""} · 面板 {mode.panelKey} ·{" "}
                    {mode.availability === "ready" ? "可用" : "未安装"}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="rounded bg-[#f4f3ef] px-2 py-0.5 text-[#6b695f]">
                    {categoryLabel(mode.categoryId)}
                  </span>
                  <button
                    className="min-h-7 rounded-lg border border-[#e0ded8] px-2 hover:bg-[#f4f3ef]"
                    onClick={() => void zeusApi.pin(mode.modeId, !mode.pinned).then(onPinnedModesReset)}
                  >
                    {mode.pinned ? "取消固定" : "固定"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-[#9a978f]">取消固定只影响常用目录；停用插件影响它提供的面板或工具。</p>
        </div>
      )}
      {tab === "plugins" && (
        <div className="mt-3">
          <p className="text-sm text-[#6b695f]">
            插件由 DSH 原生宿主档案（{dsh?.profile ?? "zeus"}）管理，当前宿主：{dsh?.state ?? "未知"}
            {dsh?.lastError ? `（${dsh.lastError}）` : ""}
          </p>
          <ul className="mt-2 divide-y divide-[#eeece6]">
            {(dsh?.bundles ?? []).map((bundle) => (
              <li key={bundle.name} className="flex items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm text-[#1d2b24]">
                    {bundle.name}
                    {bundle.version ? <span className="text-[#8a887f]"> · v{bundle.version}</span> : null}
                  </p>
                  <p className="truncate text-xs text-[#9a978f]">
                    {bundle.bundle ? "bundle 已注册" : "普通依赖"}
                    {bundle.hasClient ? " · 提供界面" : " · 仅服务/工具"}
                    {bundle.linkTarget ? ` · link:${bundle.linkTarget}` : ""}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-[#6b695f]">已安装</span>
              </li>
            ))}
            {(dsh?.bundles ?? []).length === 0 && (
              <li className="py-3 text-sm text-[#8a887f]">宿主档案清单不可读（宿主未启动或档案目录缺失）。</li>
            )}
          </ul>
          <p className="mt-2 text-xs text-[#9a978f]">
            面板注册成功的入口自动进入模式目录；纯工具扩展进入能力绑定，不生成模式卡片。
          </p>
          <button
            className="mt-3 min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm hover:bg-[#f4f3ef] disabled:opacity-60"
            disabled={!dsh?.url}
            onClick={() => dsh?.url && window.open(dsh.url, "_blank", "noopener")}
          >
            打开宿主插件管理
          </button>
        </div>
      )}
      {tab === "skills" && (
        <div className="mt-3 text-sm text-[#6b695f]">
          <p>Skill 的导入与绑定经由 DSH 技能目录执行；已注册技能按需加载到对应会话。</p>
          <p className="mt-2 text-xs text-[#9a978f]">技能清单来自宿主运行时；管理界面接入进行中（见交付说明剩余事项）。</p>
        </div>
      )}
      {tab === "mcp" && <McpSection />}
    </div>
  );
}

function FilesSection() {
  const [directory, setDirectory] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    file: string;
    bytes: number;
    verify: { ok: boolean; detail: string };
    tables: Array<{ name: string; rows: number }>;
  } | null>(null);
  const [error, setError] = useState("");

  const exportBackup = async () => {
    if (!directory.trim()) {
      setError("请先填写备份目录（绝对路径）");
      return;
    }
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/zeus/backup/export", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ directory: directory.trim() }),
      });
      const body = await response.json();
      if (!response.ok || body.ok === false) throw new Error(body.error || `HTTP ${response.status}`);
      setResult(body);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h2 className="text-lg font-semibold text-[#1d2b24]">文件与恢复</h2>
      <div className="mt-2">
        <Row label="自动保存" hint="外壳数据（名称、草稿、视图状态）实时落盘；各模式按真实作品接口保存">
          <span className="text-sm text-[#1d5c47]">已启用</span>
        </Row>
        <Row label="启动恢复上次工作" hint="在常规中设置；恢复身份与布局，任务续接按实际能力">
          <span className="text-sm text-[#8a887f]">见常规</span>
        </Row>
        <Row label="备份导出" hint="对当前工作数据库执行真实 pg_dump 并在临时库做还原校验（ADMIN）">
          <div className="flex items-center gap-2">
            <input
              aria-label="备份目录"
              placeholder="备份目录（绝对路径，如 D:\backups）"
              className="h-9 w-64 rounded-lg border border-[#e0ded8] px-3 text-sm"
              value={directory}
              onChange={(event) => setDirectory(event.target.value)}
            />
            <button
              className="min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm hover:bg-[#f4f3ef] disabled:opacity-60"
              disabled={busy || !directory.trim()}
              onClick={() => void exportBackup()}
            >
              {busy ? "导出中…" : "导出"}
            </button>
          </div>
        </Row>
        <Row label="从备份恢复" hint="覆盖式还原属破坏性操作，保留为手册流程；此处提供还原校验">
          <span className="text-xs text-[#9a978f]">校验随导出自动执行（临时库 + 行数对比）</span>
        </Row>
        <Row label="存储位置" hint="ZEUS 工作数据存于本机应用数据目录；模式作品由对应插件管理">
          <span className="max-w-[280px] truncate text-xs text-[#8a887f]">详见交付文档「迁移与恢复」</span>
        </Row>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-[#a1301c]">{error}</p>}
      {result && (
        <div className="mt-3 rounded-xl border border-[#e0ded8] bg-white p-3 text-sm">
          <p className={result.verify.ok ? "text-[#1d5c47]" : "text-[#a1301c]"}>
            还原校验：{result.verify.detail}
          </p>
          <p className="mt-1 text-xs text-[#6b695f]">
            文件 {result.file}（{result.bytes.toLocaleString()} 字节）
          </p>
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-[#6b695f]">表行数清单</summary>
            <p className="mt-1 text-xs text-[#9a978f]">
              {result.tables.map((table) => `${table.name}:${table.rows}`).join(" · ")}
            </p>
          </details>
        </div>
      )}
    </div>
  );
}

function AccountSection({
  auth,
  onSignOut,
  onOpenLegacy,
}: {
  auth: OrgInfo;
  onSignOut: () => void;
  onOpenLegacy: (tab: string) => void;
}) {
  return (
    <div>
      <h2 className="text-lg font-semibold text-[#1d2b24]">账号与授权</h2>
      <div className="mt-2">
        <Row label="当前账号" hint={auth.email}>
          <span className="text-sm text-[#8a887f]">角色：{auth.role}</span>
        </Row>
        <Row label="已授权能力" hint="基础本地操作按产品实际能力继续使用">
          <button
            className="min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm hover:bg-[#f4f3ef]"
            onClick={() => onOpenLegacy("capabilities")}
          >
            查看能力中心
          </button>
        </Row>
        <Row label="退出登录" hint="关闭设置后返回原位置；未发送草稿保留">
          <button
            className="min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm text-[#a1301c] hover:bg-[#fdf1ed]"
            onClick={onSignOut}
          >
            退出
          </button>
        </Row>
      </div>
    </div>
  );
}

function McpSection() {
  const [servers, setServers] = useState<Array<{
    id: string;
    serverName: string;
    transport: "stdio" | "http";
    command?: string;
    args?: string[];
    url?: string;
  }> | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({
    id: "",
    serverName: "",
    transport: "stdio" as "stdio" | "http",
    command: "",
    args: "",
    url: "",
  });
  const [testing, setTesting] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<Record<string, { handshake: { ok: boolean; detail: string; serverInfo: string | null }; tools: { ok: boolean; detail: string; names: string[] } }>>({});

  const refresh = () => {
    void zeusApi.mcpServers().then(({ servers, parseError }) => {
      setServers(servers);
      setParseError(parseError);
    }).catch((f: Error) => setError(f.message));
  };
  useEffect(refresh, []);

  const add = async () => {
    setError("");
    setNotice("");
    try {
      const spec = {
        id: form.id.trim(),
        serverName: form.serverName.trim() || form.id.trim(),
        transport: form.transport,
        command: form.transport === "stdio" ? form.command.trim() : undefined,
        args: form.transport === "stdio" && form.args.trim()
          ? form.args.trim().split(/\s+/)
          : undefined,
        url: form.transport === "http" ? form.url.trim() : undefined,
      };
      const { note } = await zeusApi.addMcpServer(spec);
      setNotice(note);
      refresh();
    } catch (failure) {
      setError((failure as Error).message);
    }
  };

  const remove = async (id: string) => {
    setError("");
    try {
      await zeusApi.removeMcpServer(id);
      refresh();
    } catch (failure) {
      setError((failure as Error).message);
    }
  };

  const test = async (spec: {
    id: string;
    serverName: string;
    transport: "stdio" | "http";
    command?: string;
    args?: string[];
    url?: string;
  }) => {
    setTesting(spec.id);
    setError("");
    try {
      const { result } = await zeusApi.testMcpServer(spec);
      setTestResult((current) => ({ ...current, [spec.id]: result }));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setTesting(null);
    }
  };

  const argsFor = (server: { command?: string; args?: string[]; url?: string }) =>
    server.args?.join(" ") ?? "";

  return (
    <div>
      <h2 className="text-lg font-semibold text-[#1d2b24]">MCP</h2>
      <p className="mt-1 text-sm text-[#6b695f]">
        添加本地命令或远程地址；「测试」执行真实握手（initialize → tools/list）。写档案的条目在宿主重启后由 DSH 原生 MCP 客户端装载。
      </p>
      {error && <p role="alert" className="mt-2 text-sm text-[#a1301c]">{error}</p>}
      {notice && <p role="status" className="mt-2 text-sm text-[#1d5c47]">{notice}</p>}
      {parseError && (
        <p className="mt-2 rounded-xl border border-[#d9c9a0] bg-[#fdf8ec] px-3 py-2 text-sm text-[#8a6d1f]">
          档案 patch 含无法解析的手工内容（如 !!js 表达式），列表不可用；为避免覆盖未提供增删：{parseError}
        </p>
      )}
      <ul className="mt-3 divide-y divide-[#eeece6]">
        {(servers ?? []).map((server) => {
          const result = testResult[server.id];
          return (
            <li key={server.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm text-[#1d2b24]">
                    {server.serverName}
                    <span className="ml-1 text-[#8a887f]">· {server.transport}</span>
                  </p>
                  <p className="mt-0.5 max-w-[420px] truncate text-xs text-[#9a978f]">
                    {server.transport === "stdio"
                      ? `${server.command} ${argsFor(server)}`.trim()
                      : server.url}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <button
                    className="min-h-7 rounded-lg border border-[#e0ded8] px-2 hover:bg-[#f4f3ef] disabled:opacity-60"
                    disabled={testing === server.id}
                    onClick={() => void test(server)}
                  >
                    {testing === server.id ? "握手中…" : "测试连接"}
                  </button>
                  <button
                    className="min-h-7 rounded-lg border border-[#e0ded8] px-2 text-[#a1301c] hover:bg-[#fdf1ed]"
                    onClick={() => void remove(server.id)}
                  >
                    移除
                  </button>
                </div>
              </div>
              {result && (
                <div className="mt-2 rounded-lg border border-[#e0ded8] bg-white p-2.5 text-xs">
                  <p className={result.handshake.ok ? "text-[#1d5c47]" : "text-[#a1301c]"}>
                    握手：{result.handshake.detail}
                    {result.handshake.serverInfo ? `（${result.handshake.serverInfo}）` : ""}
                  </p>
                  <p className={result.tools.ok ? "text-[#1d5c47]" : "text-[#a1301c]"}>
                    工具：{result.tools.detail}
                    {result.tools.names.length > 0 ? ` — ${result.tools.names.join(", ")}` : ""}
                  </p>
                </div>
              )}
            </li>
          );
        })}
        {servers !== null && servers.length === 0 && !parseError && (
          <li className="py-3 text-sm text-[#8a887f]">尚未添加 MCP 服务器。</li>
        )}
      </ul>
      <div className="mt-4 rounded-xl border border-[#e0ded8] bg-white p-3">
        <p className="text-sm font-medium text-[#1d2b24]">添加 MCP 服务器</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <input
            aria-label="标识（id）"
            placeholder="标识（id，如 my-mcp）"
            className="h-9 rounded-lg border border-[#e0ded8] px-3 text-sm"
            value={form.id}
            onChange={(event) => setForm({ ...form, id: event.target.value })}
          />
          <input
            aria-label="显示名"
            placeholder="显示名（可选）"
            className="h-9 rounded-lg border border-[#e0ded8] px-3 text-sm"
            value={form.serverName}
            onChange={(event) => setForm({ ...form, serverName: event.target.value })}
          />
          <select
            aria-label="传输类型"
            className="h-9 rounded-lg border border-[#e0ded8] bg-white px-2 text-sm"
            value={form.transport}
            onChange={(event) => setForm({ ...form, transport: event.target.value as "stdio" | "http" })}
          >
            <option value="stdio">stdio（本地命令）</option>
            <option value="http">http（远程地址）</option>
          </select>
          {form.transport === "stdio" ? (
            <>
              <input
                aria-label="命令"
                placeholder="命令（如 node server.js）"
                className="h-9 rounded-lg border border-[#e0ded8] px-3 text-sm"
                value={form.command}
                onChange={(event) => setForm({ ...form, command: event.target.value })}
              />
              <input
                aria-label="参数"
                placeholder="参数（空格分隔）"
                className="h-9 rounded-lg border border-[#e0ded8] px-3 text-sm sm:col-span-2"
                value={form.args}
                onChange={(event) => setForm({ ...form, args: event.target.value })}
              />
            </>
          ) : (
            <input
              aria-label="远程地址"
              placeholder="http://host:port/mcp"
              className="h-9 rounded-lg border border-[#e0ded8] px-3 text-sm sm:col-span-2"
              value={form.url}
              onChange={(event) => setForm({ ...form, url: event.target.value })}
            />
          )}
        </div>
        <button
          className="mt-3 min-h-8 rounded-lg bg-[#eaf3ec] px-3.5 text-sm font-semibold text-[#1d5c47] hover:bg-[#dcebe0] disabled:opacity-60"
          disabled={!form.id.trim() || (form.transport === "stdio" ? !form.command.trim() : !form.url.trim())}
          onClick={() => void add()}
        >
          写入档案
        </button>
        <p className="mt-2 text-xs text-[#9a978f]">
          写入后需重启宿主（模型页「连接并应用」或扩展页宿主操作）才会由 DSH 装载；此处「测试连接」与装载无关，直接执行真实握手。
        </p>
      </div>
    </div>
  );
}

function AboutSection({ onOpenLegacy }: { onOpenLegacy: (tab: string) => void }) {  const [health, setHealth] = useState<string>("");
  useEffect(() => {
    void api<{ ok: boolean; service: string }>("GET", "/api/health").then(
      (r) => setHealth(r.ok ? "服务正常" : "服务异常"),
      () => setHealth("服务异常"),
    );
  }, []);
  return (
    <div>
      <h2 className="text-lg font-semibold text-[#1d2b24]">关于与帮助</h2>
      <div className="mt-2">
        <Row label="版本" hint="与构建产物一致">
          <span className="text-sm text-[#8a887f]">ZEUS 1.0（基于 Poros 底座）</span>
        </Row>
        <Row label="服务状态">
          <span className="text-sm text-[#8a887f]">{health || "检查中…"}</span>
        </Row>
        <Row label="使用说明" hint="首页找模式、新开与继续、多窗口、设置、安装">
          <span className="max-w-[320px] truncate text-xs text-[#8a887f]">见交付包《使用说明》</span>
        </Row>
        <Row label="兼容入口" hint="旧版工作台、项目与运行记录的完整入口">
          <div className="flex gap-2">
            <button
              className="min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm hover:bg-[#f4f3ef]"
              onClick={() => onOpenLegacy("workspace")}
            >
              旧版工作台
            </button>
            <button
              className="min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm hover:bg-[#f4f3ef]"
              onClick={() => onOpenLegacy("projects")}
            >
              项目空间
            </button>
          </div>
        </Row>
      </div>
    </div>
  );
}

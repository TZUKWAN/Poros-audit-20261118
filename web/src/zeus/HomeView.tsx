/**
 * ZEUS 首页（规范 V1 §2/§3，对照交接包 assets/01_home.png）。
 * 目录来自 /api/zeus/modes 动态构建；常用/全部共享同一目录与打开规则；
 * 搜索覆盖完整目录（含未固定项）；空白区域不触发新建。
 */
import { useEffect, useMemo, useState } from "react";
import { zeusApi } from "./api.js";
import { categoryLabel, type CatalogMode, type ZeusWork } from "./types.js";

const PINNED_BATCH = 8;
const ALL_BATCH = 12;

interface HomeViewProps {
  onOpenWork: (work: ZeusWork) => void;
  onStartWork: (mode: CatalogMode, options?: { continueLatest?: boolean }) => void;
  onOpenSettings: () => void;
  onOpenWorks: () => void;
  onOpenExtensions: () => void;
  revision: number;
}

function matches(mode: CatalogMode, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    mode.displayName,
    mode.brandName ?? "",
    mode.modeId,
    mode.description,
    ...mode.aliases,
    ...mode.keywords,
    mode.sourcePluginId ?? "",
  ]
    .join("\n")
    .toLowerCase();
  return q.split(/\s+/).every((token) => haystack.includes(token));
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  const diff = Date.now() - date.getTime();
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

export function HomeView({
  onOpenWork,
  onStartWork,
  onOpenSettings,
  onOpenWorks,
  onOpenExtensions,
  revision,
}: HomeViewProps) {
  const [modes, setModes] = useState<CatalogMode[]>([]);
  const [works, setWorks] = useState<ZeusWork[]>([]);
  const [registryNote, setRegistryNote] = useState<string>("");
  const [scaleTestCount, setScaleTestCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"pinned" | "all">("pinned");
  const [category, setCategory] = useState<string>("all");
  const [moreCategories, setMoreCategories] = useState(false);
  const [allLimit, setAllLimit] = useState(ALL_BATCH);
  const [recentExpanded, setRecentExpanded] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    // 规模测试通道：#/home?scale=N 注入明确标识的测试目录数据（仅界面规模验证）
    let scale = 0;
    try {
      scale = Number(new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("scale") ?? 0) || 0;
    } catch {
      scale = 0;
    }
    void Promise.all([zeusApi.modes(scale), zeusApi.works()])
      .then(([catalog, workList]) => {
        if (!alive) return;
        setModes(catalog.modes);
        setWorks(workList.works);
        setScaleTestCount(catalog.scaleTestCount ?? 0);
        setRegistryNote(
          catalog.registrySource === "runtime"
            ? ""
            : catalog.registrySource === "static"
              ? "运行时注册表尚未上报，当前显示已安装插件的静态清单。"
              : "",
        );
        setError("");
      })
      .catch((failure: Error) => alive && setError(failure.message))
      .finally(() => alive && setLoading(false));
    // 多窗口：其他窗口新建/关闭工作后同步刷新最近列表（tabs 变化由主进程广播）
    const refreshWorks = () => {
      void zeusApi.works().then((r) => alive && setWorks(r.works)).catch(() => {});
    };
    window.addEventListener("focus", refreshWorks);
    window.addEventListener("zeus:works-changed", refreshWorks);
    return () => {
      alive = false;
      window.removeEventListener("focus", refreshWorks);
      window.removeEventListener("zeus:works-changed", refreshWorks);
    };
  }, [revision]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const mode of modes) if (!mode.hidden) set.add(mode.categoryId);
    return [...set].sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b), "zh-Hans-CN"));
  }, [modes]);

  const pinnedModes = useMemo(
    () =>
      modes
        .filter((mode) => mode.pinned && !mode.hidden)
        .sort((a, b) => (a.pinOrder ?? 9999) - (b.pinOrder ?? 9999) || a.displayName.localeCompare(b.displayName, "zh-Hans-CN")),
    [modes],
  );
  const allModes = useMemo(() => modes.filter((mode) => !mode.hidden), [modes]);

  const searching = query.trim().length > 0;
  const baseList = useMemo(() => {
    if (searching) return allModes.filter((mode) => matches(mode, query));
    const list = scope === "pinned" ? pinnedModes : allModes;
    return category === "all" ? list : list.filter((mode) => mode.categoryId === category);
  }, [searching, scope, pinnedModes, allModes, category, query]);

  const visibleList = useMemo(
    () => (scope === "all" && !searching ? baseList.slice(0, allLimit) : baseList),
    [baseList, scope, allLimit, searching],
  );

  const recentWorks = useMemo(() => {
    const latestByWork = works;
    return recentExpanded ? latestByWork : latestByWork.slice(0, 5);
  }, [works, recentExpanded]);

  const latestWorkByMode = useMemo(() => {
    const map = new Map<string, ZeusWork>();
    for (const work of works) if (!map.has(work.modeId)) map.set(work.modeId, work);
    return map;
  }, [works]);

  const togglePin = async (mode: CatalogMode) => {
    const next = !mode.pinned;
    setModes((list) =>
      list.map((item) =>
        item.modeId === mode.modeId ? { ...item, pinned: next, pinOrder: next ? 9999 : null } : item,
      ),
    );
    try {
      await zeusApi.pin(mode.modeId, next);
    } catch (failure) {
      setError((failure as Error).message);
      setModes((list) =>
        list.map((item) =>
          item.modeId === mode.modeId ? { ...item, pinned: mode.pinned, pinOrder: mode.pinOrder } : item,
        ),
      );
    }
  };

  const continueLatest = async (mode: CatalogMode) => {
    const latest = latestWorkByMode.get(mode.modeId);
    if (latest) {
      setRestoringId(latest.id);
      try {
        await zeusApi.touchWork(latest.id);
        onOpenWork(latest);
      } finally {
        setRestoringId(null);
      }
    } else {
      onStartWork(mode, { continueLatest: true });
    }
  };

  const activeWorkCount = works.length;

  return (
    <div className="mx-auto min-h-dvh max-w-[1240px] px-4 pb-16 lg:px-8">
      {/* 顶栏：品牌 + 已打开 + 设置 */}
      <header className="flex items-center justify-between gap-4 py-4">
        <h1 className="text-2xl font-bold tracking-[0.18em] text-[#173a2c]">ZEUS</h1>
        <nav aria-label="公共入口" className="flex items-center gap-2">
          <button
            className="min-h-9 rounded-lg border border-[#e0ded8] bg-white px-3.5 text-sm text-[#33322e] hover:bg-[#f4f3ef]"
            onClick={onOpenWorks}
          >
            已打开{activeWorkCount > 0 ? ` ${activeWorkCount}` : ""}
          </button>
          <button
            className="min-h-9 rounded-lg border border-[#e0ded8] bg-white px-3.5 text-sm text-[#33322e] hover:bg-[#f4f3ef]"
            onClick={onOpenSettings}
          >
            设置
          </button>
        </nav>
      </header>

      <section className="mt-4">
        <h2 className="text-[26px] font-semibold text-[#1d2b24]">选择模式，直接工作</h2>
        <label className="mt-4 block">
          <span className="sr-only">搜索全部模式</span>
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setAllLimit(ALL_BATCH);
            }}
            placeholder="搜索全部模式：名称、别名、关键词"
            className="h-11 w-full rounded-xl border border-[#e0ded8] bg-white px-4 text-sm text-[#33322e] placeholder:text-[#9a978f] focus:border-[#2f6b52] focus:outline-none"
          />
        </label>

        {/* 常用/全部 + 分类 */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div role="tablist" aria-label="目录范围" className="flex rounded-xl border border-[#e0ded8] bg-white p-1">
            <button
              role="tab"
              aria-selected={!searching && scope === "pinned"}
              className={`min-h-8 rounded-lg px-3.5 text-sm ${!searching && scope === "pinned" ? "bg-[#eaf3ec] font-semibold text-[#1d5c47]" : "text-[#5c5a55] hover:bg-[#f4f3ef]"}`}
              onClick={() => {
                setScope("pinned");
                setAllLimit(ALL_BATCH);
              }}
            >
              常用模式
            </button>
            <button
              role="tab"
              aria-selected={!searching && scope === "all"}
              className={`min-h-8 rounded-lg px-3.5 text-sm ${(!searching && scope === "all") || searching ? "bg-[#eaf3ec] font-semibold text-[#1d5c47]" : "text-[#5c5a55] hover:bg-[#f4f3ef]"}`}
              onClick={() => {
                setScope("all");
                setAllLimit(ALL_BATCH);
              }}
            >
              全部模式（{allModes.length}）
            </button>
          </div>
          {searching ? (
            <p className="text-sm text-[#8a887f]">全部模式中的搜索结果</p>
          ) : (
            categories.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm text-[#8a887f]">分类：</span>
                <button
                  className={`min-h-7 rounded-full px-2.5 text-sm ${category === "all" ? "bg-[#eaf3ec] font-medium text-[#1d5c47]" : "text-[#5c5a55] hover:bg-[#f4f3ef]"}`}
                  onClick={() => setCategory("all")}
                >
                  全部
                </button>
                {categories.slice(0, 3).map((id) => (
                  <button
                    key={id}
                    className={`min-h-7 rounded-full px-2.5 text-sm ${category === id ? "bg-[#eaf3ec] font-medium text-[#1d5c47]" : "text-[#5c5a55] hover:bg-[#f4f3ef]"}`}
                    onClick={() => setCategory(id)}
                  >
                    {categoryLabel(id)}
                  </button>
                ))}
                {categories.length > 3 && (
                  <span className="relative">
                    <button
                      className={`min-h-7 rounded-full px-2.5 text-sm ${categories.slice(3).includes(category) ? "bg-[#eaf3ec] font-medium text-[#1d5c47]" : "text-[#5c5a55] hover:bg-[#f4f3ef]"}`}
                      aria-expanded={moreCategories}
                      onClick={() => setMoreCategories((open) => !open)}
                    >
                      更多分类
                    </button>
                    {moreCategories && (
                      <div className="absolute left-0 top-9 z-20 grid w-max grid-cols-2 gap-1 rounded-xl border border-[#e0ded8] bg-white p-2 shadow-lg">
                        {categories.slice(3).map((id) => (
                          <button
                            key={id}
                            className={`min-h-8 rounded-lg px-3 text-left text-sm hover:bg-[#f4f3ef] ${category === id ? "font-medium text-[#1d5c47]" : "text-[#33322e]"}`}
                            onClick={() => {
                              setCategory(id);
                              setMoreCategories(false);
                            }}
                          >
                            {categoryLabel(id)}
                          </button>
                        ))}
                      </div>
                    )}
                  </span>
                )}
              </div>
            )
          )}
        </div>

        {error && (
          <p role="alert" className="mt-4 rounded-xl border border-[#e8c4b8] bg-[#fdf1ed] px-4 py-3 text-sm text-[#a1301c]">
            {error}
          </p>
        )}
        {registryNote && !error && (
          <p className="mt-4 rounded-xl border border-[#e3e1dc] bg-[#f7f6f2] px-4 py-2.5 text-sm text-[#6b695f]">{registryNote}</p>
        )}
        {scaleTestCount > 0 && (
          <p className="mt-4 rounded-xl border border-[#d9c9a0] bg-[#fdf8ec] px-4 py-2.5 text-sm text-[#8a6d1f]" role="status">
            当前目录包含 {scaleTestCount} 项规模测试数据（SCALE-TEST 标记），仅用于界面规模验证，非真实插件集成。
          </p>
        )}

        {/* 模式卡片 */}
        {loading ? (
          <p className="mt-8 text-sm text-[#8a887f]">正在读取模式目录…</p>
        ) : visibleList.length === 0 ? (
          <div className="mt-10 rounded-2xl border border-dashed border-[#d8d6cf] bg-white px-6 py-10 text-center">
            <p className="text-sm text-[#5c5a55]">
              {searching ? "没有匹配模式" : scope === "pinned" ? "还没有固定的常用模式，切换到全部模式看看。" : "目录为空"}
            </p>
            <div className="mt-4 flex justify-center gap-2">
              {(searching || category !== "all") && (
                <button
                  className="min-h-9 rounded-lg border border-[#e0ded8] bg-white px-3.5 text-sm hover:bg-[#f4f3ef]"
                  onClick={() => {
                    setQuery("");
                    setCategory("all");
                  }}
                >
                  清空筛选
                </button>
              )}
              <button
                className="min-h-9 rounded-lg border border-[#e0ded8] bg-white px-3.5 text-sm hover:bg-[#f4f3ef]"
                onClick={onOpenExtensions}
              >
                打开扩展与模式管理
              </button>
            </div>
          </div>
        ) : (
          <ul className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {visibleList.map((mode) => {
              const latest = latestWorkByMode.get(mode.modeId);
              return (
                <li
                  key={mode.modeId}
                  className="relative flex flex-col rounded-2xl border border-[#e0ded8] bg-white p-4 hover:border-[#bcd4c6]"
                >
                  <button
                    type="button"
                    title={mode.pinned ? "取消固定" : "固定到常用"}
                    aria-pressed={mode.pinned}
                    aria-label={mode.pinned ? `取消固定 ${mode.displayName}` : `固定 ${mode.displayName} 到常用`}
                    className="absolute right-3 top-3 rounded-lg p-1.5 text-[#b3b1a8] hover:bg-[#f4f3ef] hover:text-[#1d5c47]"
                    onClick={() => void togglePin(mode)}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill={mode.pinned ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                      <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <h3 className="text-lg font-semibold text-[#1d2b24]">{mode.displayName}</h3>
                  <p className="mt-0.5 text-sm text-[#8a887f]">
                    {mode.brandName ?? (mode.external ? "外部模式" : mode.modeId)}
                  </p>
                  {mode.availability === "ready" ? (
                    <>
                      <div className="mt-3 flex items-center gap-3">
                        <button
                          className="min-h-9 rounded-lg bg-[#eaf3ec] px-4 text-sm font-semibold text-[#1d5c47] hover:bg-[#dcebe0] disabled:opacity-60"
                          onClick={() => onStartWork(mode)}
                        >
                          {mode.launchKind === "document" ? "开始工作" : "打开"}
                        </button>
                        {latest && (
                          <button
                            className="min-h-9 rounded-lg px-2 text-sm text-[#5c5a55] hover:bg-[#f4f3ef] disabled:opacity-60"
                            disabled={restoringId === latest.id}
                            onClick={() => void continueLatest(mode)}
                          >
                            {restoringId === latest.id ? "恢复中…" : "继续上次"}
                          </button>
                        )}
                      </div>
                      {mode.dependencyNote && (
                        <p className="mt-2 text-xs text-[#8a887f]">{mode.dependencyNote}</p>
                      )}
                    </>
                  ) : (
                    <div className="mt-3">
                      <p className="text-sm text-[#a3620b]">缺少组件：{mode.sourcePluginId ?? mode.panelKey} 未安装或未启用</p>
                      <button
                        className="mt-2 min-h-9 rounded-lg border border-[#e0ded8] px-3.5 text-sm hover:bg-[#f4f3ef]"
                        onClick={onOpenExtensions}
                      >
                        去配置
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {scope === "all" && !searching && baseList.length > allLimit && (
          <div className="mt-5 text-center">
            <button
              className="min-h-9 rounded-lg border border-[#e0ded8] bg-white px-4 text-sm hover:bg-[#f4f3ef]"
              onClick={() => setAllLimit((limit) => limit + ALL_BATCH)}
            >
              显示更多（还有 {baseList.length - allLimit} 项）
            </button>
          </div>
        )}
        {scope === "pinned" && !searching && pinnedModes.length > PINNED_BATCH && (
          <p className="mt-4 text-sm text-[#8a887f]">
            已固定 {pinnedModes.length} 项，首屏展示前 {PINNED_BATCH} 项，其余在全部模式中同样可用。
          </p>
        )}
      </section>

      {/* 最近工作 */}
      <section className="mt-10">
        <div className="flex items-center justify-between border-b border-[#e3e1dc] pb-2">
          <h2 className="text-lg font-semibold text-[#1d2b24]">最近工作</h2>
          <button
            className="min-h-8 rounded-lg px-2.5 text-sm text-[#5c5a55] hover:bg-[#efeeea]"
            onClick={() => setRecentExpanded((open) => !open)}
          >
            {recentExpanded ? "收起记录" : "全部记录"}
          </button>
        </div>
        {recentWorks.length === 0 ? (
          <p className="py-4 text-sm text-[#8a887f]">还没有工作记录。选择一个模式开始工作。</p>
        ) : (
          <ul className="divide-y divide-[#eeece6]">
            {recentWorks.map((work) => {
              const mode = modes.find((item) => item.modeId === work.modeId);
              return (
                <li key={work.id}>
                  <button
                    className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-[#fafaf7]"
                    onClick={() => void (async () => {
                      await zeusApi.touchWork(work.id);
                      onOpenWork(work);
                    })()}
                  >
                    <span className="truncate text-sm text-[#33322e]">{work.title}</span>
                    <span className="shrink-0 text-xs text-[#8a887f]">
                      {mode?.displayName ?? work.modeId} / {formatTime(work.lastOpenedAt)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

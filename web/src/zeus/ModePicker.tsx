/**
 * ＋新开 模式选择面板（规范 V1 §3.3）。
 * 复用首页同一目录数据/分类/可用状态；顶部搜索；先显示常用项；
 * 一次性「独立窗口 / 新标签页」选择仅影响本次打开。
 */
import { useEffect, useMemo, useState } from "react";
import { zeusApi } from "./api.js";
import { categoryLabel, type CatalogMode } from "./types.js";
import { isDesktop } from "./desktop.js";

interface ModePickerProps {
  open: boolean;
  modes: CatalogMode[];
  loading: boolean;
  onClose: () => void;
  onStart: (mode: CatalogMode, target: "window" | "tab") => void;
}

function matches(mode: CatalogMode, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [mode.displayName, mode.brandName ?? "", mode.modeId, ...mode.aliases, ...mode.keywords]
    .join("\n")
    .toLowerCase()
    .includes(q);
}

export function ModePicker({ open, modes, loading, onClose, onStart }: ModePickerProps) {
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<"window" | "tab">("window");
  const [defaultMode, setDefaultMode] = useState<"window" | "tab">("window");

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    void zeusApi.settings("general").then(({ value }) => {
      setDefaultMode(value.newWorkOpenMode);
      setTarget(value.newWorkOpenMode);
    }).catch(() => {});
  }, [open]);

  const searching = query.trim().length > 0;
  const pinned = useMemo(
    () => modes.filter((m) => m.pinned && !m.hidden && matches(m, query)),
    [modes, query],
  );
  const rest = useMemo(
    () => modes.filter((m) => (!pinned.includes(m) || searching) && !m.hidden && matches(m, query)),
    // pinned.includes 依赖同一数组引用；改为按 id 判断
    [modes, pinned, query],
  );

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-start justify-center bg-black/25 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="新开工作"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="w-[min(640px,92vw)] rounded-2xl border border-[#e0ded8] bg-white p-4 shadow-2xl">
        <div className="flex items-center gap-2">
          <input
            autoFocus
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索全部模式…"
            className="h-10 flex-1 rounded-xl border border-[#e0ded8] bg-white px-3.5 text-sm focus:border-[#2f6b52] focus:outline-none"
            aria-label="搜索全部模式"
          />
          <button
            className="min-h-9 rounded-lg px-2.5 text-sm text-[#5c5a55] hover:bg-[#efeeea]"
            onClick={onClose}
          >
            取消
          </button>
        </div>
        <div className="mt-2 flex items-center gap-2 text-xs text-[#8a887f]">
          <span>本次打开方式：</span>
          <button
            className={`rounded-full px-2 py-0.5 ${target === "window" ? "bg-[#eaf3ec] font-medium text-[#1d5c47]" : "hover:bg-[#f4f3ef]"}`}
            onClick={() => setTarget("window")}
          >
            独立窗口
          </button>
          <button
            className={`rounded-full px-2 py-0.5 ${target === "tab" ? "bg-[#eaf3ec] font-medium text-[#1d5c47]" : "hover:bg-[#f4f3ef]"}`}
            onClick={() => setTarget("tab")}
          >
            当前窗口新标签页
          </button>
          <span className="text-[#b3b1a8]">默认{defaultMode === "window" ? "独立窗口" : "新标签页"}（在设置中修改）</span>
        </div>
        <div className="mt-3 max-h-[52vh] overflow-y-auto" tabIndex={-1}>
          {loading ? (
            <p className="py-6 text-center text-sm text-[#8a887f]">正在读取目录…</p>
          ) : (
            <>
              {!searching && pinned.length > 0 && (
                <>
                  <p className="px-1 pb-1 pt-2 text-xs text-[#8a887f]">常用</p>
                  <ul className="grid grid-cols-2 gap-1.5">
                    {pinned.map((mode) => (
                      <li key={mode.modeId}>{pickerRow(mode)}</li>
                    ))}
                  </ul>
                </>
              )}
              <p className="px-1 pb-1 pt-3 text-xs text-[#8a887f]">
                {searching ? "全部模式中的搜索结果" : "全部模式"}
              </p>
              {rest.length === 0 && !searching && pinned.length === 0 ? (
                <p className="py-6 text-center text-sm text-[#8a887f]">目录为空</p>
              ) : rest.length === 0 ? (
                <p className="py-6 text-center text-sm text-[#8a887f]">没有匹配模式</p>
              ) : (
                <ul className="grid grid-cols-2 gap-1.5">
                  {rest
                    .filter((mode) => searching || !pinned.some((p) => p.modeId === mode.modeId))
                    .map((mode) => (
                      <li key={mode.modeId}>{pickerRow(mode)}</li>
                    ))}
                </ul>
              )}
            </>
          )}
        </div>
        {!isDesktop() && target === "window" && (
          <p className="mt-2 text-xs text-[#a3620b]">当前在浏览器中运行：独立窗口选项将以当前窗口内标签页打开。</p>
        )}
      </div>
    </div>
  );

  function pickerRow(mode: CatalogMode) {
    return (
      <button
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-transparent px-3 text-left hover:border-[#e0ded8] hover:bg-[#f7f9f7] disabled:opacity-60"
        disabled={mode.availability !== "ready"}
        title={mode.availability !== "ready" ? "该模式未安装或未启用" : undefined}
        onClick={() => onStart(mode, target)}
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-[#1d2b24]">{mode.displayName}</span>
          <span className="block truncate text-xs text-[#8a887f]">
            {mode.brandName ?? categoryLabel(mode.categoryId)}
          </span>
        </span>
        <span className="shrink-0 text-xs text-[#b3b1a8]">
          {mode.availability === "ready" ? "打开 ↗" : "未就绪"}
        </span>
      </button>
    );
  }
}

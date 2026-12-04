/**
 * 工作窗口外壳（规范 V1 §4，对照 assets/02_work.png）。
 * 顶栏 = 公共操作（W01-W08）；下方 = 该模式原生专业界面（DSH 面板，
 * 经 zeus-bridge 的 ?zeusPanel= 定位）。专业操作留在面板内，外壳不重做。
 * 保存状态（W03）来自外壳自身数据的真实落盘（草稿/视图状态/改名）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { zeusApi } from "./api.js";
import type { CatalogMode, ZeusWork } from "./types.js";
import {
  closeWorkView,
  detachWorkToWindow,
  isDesktop,
  listDesktopTabs,
  onDesktopTabsChanged,
  openWorkView,
  reportChromeHeight,
  type DesktopTabInfo,
} from "./desktop.js";

interface WorkShellProps {
  work: ZeusWork;
  mode: CatalogMode | null;
  dshUrl: string | null;
  onHome: () => void;
  onNewWork: () => void;
  onOpenWorks: () => void;
  onSettings: () => void;
  onModeSettings: (modeId: string) => void;
  /** 创建副本：真实建立同模式独立新工作并由宿主打开（该模式声明 copy 能力时可用） */
  onDuplicate?: () => void;
  onWorkChanged: () => void;
  /** 窗口内切换到另一工作（桌面端标签） */
  onFocusWork: (workId: string) => void;
  /** 浏览器回退时由 App 提供的内嵌渲染器 */
  renderEmbed?: (url: string) => React.ReactNode;
}

type SaveState = "idle" | "saving" | "saved" | "failed";

export function WorkShell({
  work,
  mode,
  dshUrl,
  onHome,
  onNewWork,
  onOpenWorks,
  onSettings,
  onModeSettings,
  onDuplicate,
  onWorkChanged,
  onFocusWork,
  renderEmbed,
}: WorkShellProps) {
  const [title, setTitle] = useState(work.title);
  const [editingTitle, setEditingTitle] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [windowTabs, setWindowTabs] = useState<DesktopTabInfo[]>([]);
  const chromeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => setTitle(work.title), [work.title]);

  // W03：打开即触碰 lastOpenedAt；外壳数据真实落盘后才显示已保存
  useEffect(() => {
    void zeusApi.touchWork(work.id).catch(() => {});
  }, [work.id]);

  // 桌面端：挂载即把工作视图附着到本窗口并激活（拆窗后的新窗口同样走这里）
  useEffect(() => {
    if (!isDesktop() || !dshUrl) return;
    void openWorkView(
      {
        workId: work.id,
        panelKey: mode?.panelKey ?? "conversation",
        dshUrl,
        title: work.title,
        modeName: mode?.displayName ?? work.modeId,
      },
      "tab",
    ).catch(() => {});
  }, [work.id, work.title, work.modeId, mode?.panelKey, mode?.displayName, dshUrl]);

  // 桌面端：窗口内多个工作时显示标签区（§4.1 单工作不显示空标签栏）
  useEffect(() => {
    if (!isDesktop()) return;
    const sync = () => {
      void listDesktopTabs().then((tabs) => setWindowTabs(tabs)).catch(() => {});
    };
    sync();
    return onDesktopTabsChanged(sync);
  }, []);
  const currentTab = windowTabs.find((tab) => tab.workId === work.id);
  const myTabs = currentTab ? windowTabs.filter((tab) => tab.windowId === currentTab.windowId) : [];

  useEffect(() => {
    if (!isDesktop()) return;
    const element = chromeRef.current;
    if (!element) return;
    const report = () => reportChromeHeight(element.getBoundingClientRect().height);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const panelUrl = useMemoPanelUrl(dshUrl, mode?.panelKey, work.id);

  const saveTitle = useCallback(async () => {
    const next = title.trim();
    if (!next || next === work.title) {
      setTitle(work.title);
      return;
    }
    setEditingTitle(false);
    setSaveState("saving");
    try {
      await zeusApi.patchWork(work.id, { title: next });
      setSaveState("saved");
      onWorkChanged();
    } catch (failure) {
      setSaveState("failed");
      setSaveError((failure as Error).message);
    }
  }, [title, work.id, work.title, onWorkChanged]);

  const showSaveState = () => {
    if (saveState === "saving") return "正在保存…";
    if (saveState === "failed") return "保存失败";
    if (saveState === "saved") return "已保存";
    return "";
  };

  const embed = panelUrl ? (renderEmbed ? renderEmbed(panelUrl) : defaultEmbed(panelUrl)) : null;

  return (
    <div className="flex min-h-dvh flex-col bg-[#f7f7f5]">
      <div ref={chromeRef}>
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[#e3e1dc] bg-white px-4 py-2.5">
          <button
            className="min-h-8 rounded-lg px-2.5 text-sm text-[#5c5a55] hover:bg-[#efeeea]"
            onClick={onHome}
          >
            首页
          </button>
          <span className="text-[#c9c7bf]">|</span>
          <span className="text-sm text-[#8a887f]">{mode?.displayName ?? work.modeId}</span>
          <span className="text-[#c9c7bf]">/</span>
          {editingTitle ? (
            <input
              autoFocus
              className="h-8 w-64 rounded-lg border border-[#2f6b52] bg-white px-2 text-sm focus:outline-none"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => void saveTitle()}
              onKeyDown={(event) => {
                if (event.key === "Enter") void saveTitle();
                if (event.key === "Escape") {
                  setTitle(work.title);
                  setEditingTitle(false);
                }
              }}
              aria-label="工作名称"
            />
          ) : (
            <button
              className="max-w-[320px] truncate rounded-lg px-1.5 py-0.5 text-base font-semibold text-[#1d2b24] hover:bg-[#efeeea]"
              title="点击重命名"
              onClick={() => setEditingTitle(true)}
            >
              {work.title}
            </button>
          )}
          <span
            role="status"
            className={`text-xs ${saveState === "failed" ? "text-[#a1301c]" : "text-[#8a887f]"}`}
          >
            {showSaveState()}
            {saveState === "failed" && (
              <button
                className="ml-1 underline"
                onClick={() => {
                  setSaveState("saving");
                  void zeusApi
                    .patchWork(work.id, { title: title.trim() || work.title })
                    .then(() => {
                      setSaveState("saved");
                      onWorkChanged();
                    })
                    .catch((failure: Error) => {
                      setSaveState("failed");
                      setSaveError(failure.message);
                    });
                }}
              >
                重试
              </button>
            )}
          </span>
          {saveState === "failed" && saveError && (
            <span className="sr-only">{saveError}</span>
          )}

          <div className="ml-auto flex items-center gap-2">
            <button
              className="min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm text-[#33322e] hover:bg-[#f4f3ef]"
              onClick={onNewWork}
            >
              ＋新开
            </button>
            <button
              className="min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm text-[#33322e] hover:bg-[#f4f3ef]"
              onClick={onOpenWorks}
            >
              已打开
            </button>
            <button
              className="min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm text-[#33322e] hover:bg-[#f4f3ef]"
              onClick={onSettings}
            >
              设置
            </button>
            <span className="relative">
              <button
                className="min-h-8 rounded-lg border border-[#e0ded8] bg-white px-3 text-sm text-[#33322e] hover:bg-[#f4f3ef]"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((open) => !open)}
              >
                更多
              </button>
              {moreOpen && (
                <div className="absolute right-0 top-10 z-30 w-60 rounded-xl border border-[#e0ded8] bg-white p-1.5 shadow-lg">
                  <button
                    className="min-h-8 w-full rounded-lg px-3 text-left text-sm hover:bg-[#f4f3ef] disabled:text-[#b3b1a8] disabled:hover:bg-transparent"
                    disabled={!mode?.capabilities.copy}
                    title={mode?.capabilities.copy ? undefined : "该模式暂不支持创建副本"}
                    onClick={() => {
                      setMoreOpen(false);
                      onDuplicate?.();
                    }}
                  >
                    创建副本
                  </button>
                  <button
                    className="min-h-8 w-full rounded-lg px-3 text-left text-sm hover:bg-[#f4f3ef] disabled:text-[#b3b1a8] disabled:hover:bg-transparent"
                    disabled={!isDesktop()}
                    title={isDesktop() ? undefined : "拆分为独立窗口需要桌面端"}
                    onClick={() => {
                      setMoreOpen(false);
                      void detachWorkToWindow(work.id).then(() => onWorkChanged());
                    }}
                  >
                    拆分为独立窗口
                  </button>
                  <button
                    className="min-h-8 w-full rounded-lg px-3 text-left text-sm hover:bg-[#f4f3ef]"
                    onClick={() => {
                      setMoreOpen(false);
                      onModeSettings(work.modeId);
                    }}
                  >
                    模式设置
                  </button>
                  <div className="my-1 border-t border-[#eeece6]" />
                  <button
                    className="min-h-8 w-full rounded-lg px-3 text-left text-sm text-[#a1301c] hover:bg-[#fdf1ed]"
                    onClick={() => {
                      setMoreOpen(false);
                      void closeWorkView(work.id).then(() => onWorkChanged());
                      onHome();
                    }}
                  >
                    关闭工作视图
                  </button>
                </div>
              )}
            </span>
          </div>
        </header>
        {work.stopRequested && (
          <p className="bg-[#fdf6e8] px-4 py-1.5 text-xs text-[#a3620b]" role="status">
            已发送停止请求，等待执行端回执…
          </p>
        )}
        {isDesktop() && myTabs.length > 1 && (
          <div role="tablist" aria-label="窗口内工作标签" className="flex items-center gap-1 overflow-x-auto border-b border-[#e3e1dc] bg-white px-2 pb-1">
            {myTabs.map((tab) => (
              <button
                key={tab.workId}
                role="tab"
                aria-selected={tab.workId === work.id}
                className={`max-w-[200px] truncate rounded-t-lg px-3 py-1 text-sm ${tab.workId === work.id ? "bg-[#eaf3ec] font-medium text-[#1d5c47]" : "text-[#5c5a55] hover:bg-[#f4f3ef]"}`}
                title={tab.title}
                onClick={() => onFocusWork(tab.workId)}
              >
                {tab.modeName ? `${tab.modeName} · ` : ""}{tab.title}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 模式专业界面：外壳仅承载，不重做面板内容 */}
      <div className="relative min-h-0 flex-1">
        {!dshUrl ? (
          <div className="grid h-full place-items-center p-8 text-center">
            <div>
              <p className="text-sm text-[#5c5a55]">正在启动模式运行环境（DSH 原生宿主）…首次约 15 秒，此后常驻秒开</p>
              <button
                className="mt-3 min-h-9 rounded-lg border border-[#e0ded8] bg-white px-4 text-sm hover:bg-[#f4f3ef]"
                onClick={onHome}
              >
                返回首页
              </button>
            </div>
          </div>
        ) : (
          embed
        )}
      </div>
    </div>
  );
}

function useMemoPanelUrl(dshUrl: string | null, panelKey: string | undefined, workId: string) {
  // 用 hash 传参：DSH token 握手重定向会剥查询串，hash 保留（zeus-bridge 解析）
  return dshUrl && panelKey
    ? `${dshUrl}#zeusPanel=${encodeURIComponent(panelKey)}&zeusWork=${encodeURIComponent(workId)}`
    : null;
}

function defaultEmbed(url: string): React.ReactNode {
  return (
    <iframe
      title="模式专业界面"
      src={url}
      className="absolute inset-0 h-full w-full border-0 bg-white"
      allow="clipboard-read; clipboard-write"
    />
  );
}

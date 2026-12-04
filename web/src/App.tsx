import { useCallback, useEffect, useRef, useState } from "react";
import { api, getToken, login, logout, type OrgInfo } from "./api.js";
import { Button, Dialog, Input, Select } from "./ui.js";
import { RunCenter } from "./views/workspace.js";
import AgentsView from "./views/agents.js";
import IntegrationsView, { externalConnections } from "./views/integrations.js";
import GovernanceView from "./views/governance.js";
import ProjectsView, { MembersPanel } from "./views/projects.js";
import CapabilitiesView from "./views/capabilities.js";
import { InstallApp } from "./install.js";
import { useAppRoute, type AppRoute, type WorkStart } from "./navigation.js";
import WorkView from "./views/work.js";
import IdeView from "./ide/index.js";
import RuntimeView from "./runtime/index.js";
import { HomeView } from "./zeus/HomeView.js";
import { WorkShell } from "./zeus/WorkShell.js";
import { ModePicker } from "./zeus/ModePicker.js";
import { SettingsView } from "./zeus/SettingsView.js";
import type { GeneralSettings } from "./zeus/types.js";
import { zeusApi } from "./zeus/api.js";
import type { CatalogMode, ZeusWork } from "./zeus/types.js";
import {
  isDesktop,
  listDesktopTabs,
  onDesktopTabsChanged,
  onWorkFocused,
  openWorkView,
  showWorkView,
  type DesktopTabInfo,
} from "./zeus/desktop.js";

const workHome: AppRoute = { tab: "workspace", fileIds: [] };
const navClass =
  "min-h-10 rounded-lg px-2.5 text-sm text-[#5c5a55] hover:bg-[#efeeea] aria-[current=page]:bg-[#f7e8e2] aria-[current=page]:font-semibold aria-[current=page]:text-[#74351f]";

type ZeusSection =
  | { kind: "home" }
  | { kind: "work"; workId: string }
  | { kind: "settings"; category: string; modeId?: string };

function readZeusSection(): ZeusSection | null {
  const raw = window.location.hash.replace(/^#\/?/, "");
  if (raw === "") return { kind: "home" };
  const hashPath = raw.split("?")[0]!;
  if (hashPath === "home") return { kind: "home" };
  const [section, id] = hashPath.split("/");
  if (section === "work" && id) return { kind: "work", workId: decodeURIComponent(id) };
  if (section === "settings") {
    const mode = new URLSearchParams(raw.split("?")[1] ?? "").get("mode");
    return { kind: "settings", category: id && id.length > 0 ? id : "general", modeId: mode ?? undefined };
  }
  return null;
}

function zeusHash(section: ZeusSection): string {
  if (section.kind === "home") return "#/home";
  if (section.kind === "work") return "#/work/" + encodeURIComponent(section.workId);
  return (
    "#/settings/" +
    encodeURIComponent(section.category) +
    (section.modeId ? `?mode=${encodeURIComponent(section.modeId)}` : "")
  );
}

export default function App() {
  if (document.querySelector('meta[name="poros-runtime"]')?.getAttribute("content") === "app")
    return <RuntimeView />;
  return <ZeusRoot />;
}

/** 路由根：ZEUS 外壳为默认；旧版视图经 #/<tab> 兼容进入。 */
function ZeusRoot() {
  const [section, setSection] = useState<ZeusSection | null>(readZeusSection);
  useEffect(() => {
    const update = () => setSection(readZeusSection());
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    return () => {
      window.removeEventListener("hashchange", update);
      window.removeEventListener("popstate", update);
    };
  }, []);
  const navigate = useCallback((next: ZeusSection, replace = false) => {
    const hash = zeusHash(next);
    window.history[replace ? "replaceState" : "pushState"](null, "", hash);
    setSection(next);
  }, []);
  const openLegacy = useCallback(() => {
    window.history.pushState(null, "", "#/workspace");
    setSection(null);
  }, []);
  if (section === null) return <StudioApp />;
  return <ZeusApp section={section} navigate={navigate} onLegacy={openLegacy} />;
}

function ZeusApp({
  section,
  navigate,
  onLegacy,
}: {
  section: ZeusSection;
  navigate: (next: ZeusSection, replace?: boolean) => void;
  onLegacy: () => void;
}) {
  const [error, setError] = useState("");
  const [auth, setAuth] = useState<OrgInfo | null>(getToken() ? parseJwt(getToken()!) : null);
  const [modes, setModes] = useState<CatalogMode[]>([]);
  const [works, setWorks] = useState<ZeusWork[]>([]);
  const [dshUrl, setDshUrl] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [openWorksOpen, setOpenWorksOpen] = useState(false);
  // 常规设置（默认打开方式等；异步加载，缺省视为独立窗口）
  const [generalSettings, setGeneralSettings] = useState<GeneralSettings | null>(null);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [desktopTabs, setDesktopTabs] = useState<DesktopTabInfo[]>([]);
  const catalogLoaded = useRef(false);

  const refreshCatalog = useCallback(() => setCatalogRevision((n) => n + 1), []);

  useEffect(() => {
    const expired = () => setAuth(null);
    window.addEventListener("poros-auth-expired", expired);
    if (getToken())
      void api<{ info: OrgInfo }>("GET", "/api/auth/me").then((r) => setAuth(r.ok ? r.body.info : null));
    return () => window.removeEventListener("poros-auth-expired", expired);
  }, []);

  useEffect(() => {
    if (!auth) return;
    void zeusApi
      .modes()
      .then((catalog) => setModes(catalog.modes))
      .catch((failure: Error) => setFailure(setError, failure));
  }, [auth, catalogRevision]);

  // 常规设置：文字大小立即生效（html 根字号，Tailwind rem 随动）
  useEffect(() => {
    if (!auth) return;
    void zeusApi
      .settings("general")
      .then(({ value }) => {
        setGeneralSettings(value);
        document.documentElement.style.fontSize = value.fontSize === "large" ? "18px" : "";
        document.documentElement.dataset.zeusTheme = value.theme;
      })
      .catch(() => {});
  }, [auth]);

  // 启动恢复上次工作（§7.5，默认开启）：登录后回到最近一项工作并附着原视图
  useEffect(() => {
    if (!auth || section.kind !== "home" || isDesktop() === false) return;
    if (sessionStorage.getItem("zeus-restored") === "1") return;
    sessionStorage.setItem("zeus-restored", "1");
    void (async () => {
      try {
        const [{ value }, worksResponse] = await Promise.all([
          zeusApi.settings("general"),
          zeusApi.works(),
        ]);
        if (!value.restoreOnStart) return;
        const latest = worksResponse.works[0];
        if (latest) navigate({ kind: "work", workId: latest.id }, true);
      } catch {
        /* 恢复失败不阻塞首页 */
      }
    })();
  }, [auth, section.kind, navigate]);

  useEffect(() => {
    if (!auth || section.kind !== "work") return;
    void zeusApi.works().then((r) => setWorks(r.works)).catch(() => {});
  }, [auth, section, catalogRevision]);

  // DSH 宿主：进入工作前确保运行（登录后即预热，首页等待提示不阻塞）
  useEffect(() => {
    if (!auth || !isDesktop()) return;
    void zeusApi
      .dsh()
      .then(({ host }) => {
        if (host.state === "running" && host.url) setDshUrl(host.url);
      })
      .catch(() => {});
  }, [auth]);

  useEffect(() => {
    if (!isDesktop()) return;
    const sync = () => {
      // 主进程广播的标签变化意味着工作被新建/关闭/拆并，联动刷新最近列表
      window.dispatchEvent(new Event("zeus:works-changed"));
      void listDesktopTabs().then(setDesktopTabs).catch(() => {});
    };
    sync();
    const offTabs = onDesktopTabsChanged(sync);
    // 跨窗口聚焦：另一窗口里点开已在本窗口打开的工作时，本窗口跟随定位
    const offFocus = onWorkFocused(({ workId }) => {
      void zeusApi.work(workId).then(() => navigate({ kind: "work", workId }), () => {});
    });
    return () => {
      offTabs();
      offFocus();
    };
  }, [navigate]);

  const refreshWorks = useCallback(() => {
    void zeusApi.works().then((r) => setWorks(r.works)).catch(() => {});
  }, []);

  const ensureDsh = useCallback(async (): Promise<string | null> => {
    if (dshUrl) return dshUrl;
    try {
      const { url } = await zeusApi.startDsh();
      if (url) setDshUrl(url);
      return url;
    } catch (failure) {
      setFailure(setError, failure);
      return null;
    }
  }, [dshUrl]);

  const startWork = useCallback(
    async (mode: CatalogMode, options?: { continueLatest?: boolean }) => {
      setError("");
      if (options?.continueLatest) {
        const latest = works.find((w) => w.modeId === mode.modeId);
        if (latest) {
          navigate({ kind: "work", workId: latest.id });
          return;
        }
      }
      try {
        const url = await ensureDsh();
        if (!url) return;
        const { work } = await zeusApi.createWork({ modeId: mode.modeId });
        setWorks((list) => [work, ...list]);
        if (isDesktop()) {
          await openWorkView(
            {
              workId: work.id,
              panelKey: mode.panelKey,
              dshUrl: url,
              title: work.title,
              modeName: mode.displayName,
            },
            generalSettings?.newWorkOpenMode ?? "window",
          );
          refreshWorks();
        } else {
          navigate({ kind: "work", workId: work.id });
        }
        setPickerOpen(false);
      } catch (failure) {
        setFailure(setError, failure);
      }
    },
    [works, navigate, ensureDsh, refreshWorks, generalSettings],
  );

  const openWork = useCallback(
    async (work: ZeusWork) => {
      setError("");
      setOpenWorksOpen(false);
      const mode = modes.find((m) => m.modeId === work.modeId) ?? null;
      if (isDesktop()) {
        // 已在同一窗口或其他窗口打开过：聚焦原位置（§6.1）；否则在当前窗口附着
        const tabs = await listDesktopTabs();
        if (tabs.some((tab) => tab.workId === work.id)) {
          await showWorkView(work.id);
          return;
        }
        const url = await ensureDsh();
        if (!url) return;
        navigate({ kind: "work", workId: work.id });
        return;
      }
      try {
        const url = await ensureDsh();
        if (!url) return;
        navigate({ kind: "work", workId: work.id });
      } catch (failure) {
        setFailure(setError, failure);
      }
      void mode;
    },
    [modes, navigate, ensureDsh],
  );

  const signOut = useCallback(() => {
    void logout().then(() => {
      setAuth(null);
      setError("");
    });
  }, []);

  const renderEmbed = useCallback(
    (url: string) => {
      // 桌面端：面板经 WebContentsView（独立分区）承载，不渲染 iframe 免得
      // 同一 DSH 客户端双实例加载；浏览器端才用 iframe。
      if (isDesktop()) return null;
      return (
        <iframe
          title="模式专业界面"
          src={url}
          className="absolute inset-0 h-full w-full border-0 bg-white"
          allow="clipboard-read; clipboard-write"
        />
      );
    },
    [],
  );

  // 首页挂载即预热 DSH 宿主：开工作免等冷启动（ensureRunning 幂等，已运行直接返回）
  useEffect(() => {
    if (section.kind !== "home") return;
    void ensureDsh();
  }, [section.kind, ensureDsh]);
  // 兜底：任何路径进入工作页（恢复上次工作/已打开/直达链接）而宿主尚未就绪时
  // 自动拉起——这些路径不经 startWork，没有它宿主永远不会启动，页面卡在等待
  useEffect(() => {
    if (section.kind !== "work" || dshUrl) return;
    void ensureDsh();
  }, [section.kind, dshUrl, ensureDsh]);

  // 进入设置前的位置：关闭设置时返回（而非固定回首页）
  const settingsReturnRef = useRef<ZeusSection>({ kind: "home" });
  useEffect(() => {
    if (section.kind !== "settings") settingsReturnRef.current = section;
  }, [section]);

  if (!auth)
    return <LoginView onLogin={(info) => { catalogLoaded.current = false; setAuth(info); }} />;

  const currentWork =
    section.kind === "work" ? works.find((w) => w.id === section.workId) ?? null : null;
  const currentMode =
    currentWork ? modes.find((m) => m.modeId === currentWork.modeId) ?? null : null;

  return (
    <div className="min-h-dvh bg-[#f7f7f5]">
      {error && (
        <p role="alert" className="sticky top-0 z-40 bg-[#fdf1ed] px-4 py-2 text-sm text-[#a1301c]">
          {error}
        </p>
      )}
      {section.kind === "home" && (
        <HomeView
          revision={catalogRevision}
          onOpenWork={(work) => void openWork(work)}
          onStartWork={(mode, options) => void startWork(mode, options)}
          onOpenSettings={() => navigate({ kind: "settings", category: "general" })}
          onOpenWorks={() => setOpenWorksOpen(true)}
          onOpenExtensions={() => navigate({ kind: "settings", category: "extensions" })}
        />
      )}
      {section.kind === "work" &&
        (currentWork ? (
          <WorkShell
            work={currentWork}
            mode={currentMode}
            dshUrl={dshUrl}
            onHome={() => navigate({ kind: "home" })}
            onNewWork={() => setPickerOpen(true)}
            onOpenWorks={() => setOpenWorksOpen(true)}
            onSettings={() => navigate({ kind: "settings", category: "general" })}
            onModeSettings={(modeId) => navigate({ kind: "settings", category: "extensions", modeId })}
            onDuplicate={() => {
              if (section.kind !== "work") return;
              void (async () => {
                try {
                  const { work: copy } = await zeusApi.duplicateWork(section.workId);
                  setWorks((list) => [copy, ...list]);
                  const mode = modes.find((m) => m.modeId === copy.modeId);
                  if (isDesktop() && mode) {
                    const url = await ensureDsh();
                    if (url) {
                      await openWorkView(
                        { workId: copy.id, panelKey: mode.panelKey, dshUrl: url, title: copy.title, modeName: mode.displayName },
                        "window",
                      );
                      refreshWorks();
                      return;
                    }
                  }
                  navigate({ kind: "work", workId: copy.id });
                } catch (failure) {
                  setFailure(setError, failure);
                }
              })();
            }}
            onWorkChanged={() => {
              refreshWorks();
              refreshCatalog();
            }}
            onFocusWork={(workId) => {
              void (async () => {
                if (await showWorkView(workId)) return;
                navigate({ kind: "work", workId });
              })();
            }}
            renderEmbed={renderEmbed}
          />
        ) : (
          <WorkLoader workId={section.workId} onLoaded={(work) => setWorks((list) => (list.some((w) => w.id === work.id) ? list : [work, ...list]))} onMissing={() => navigate({ kind: "home" }, true)} />
        ))}
      {section.kind === "settings" && (
        <SettingsView
          initialCategory={section.category as "general"}
          focusModeId={section.kind === "settings" ? section.modeId ?? null : null}
          auth={auth}
          modes={modes}
          onPinnedModesReset={refreshCatalog}
          onSignOut={signOut}
          onClose={() => navigate(settingsReturnRef.current, true)}
          onOpenLegacy={onLegacy}
        />
      )}

      <ModePicker
        open={pickerOpen}
        modes={modes}
        loading={modes.length === 0}
        onClose={() => setPickerOpen(false)}
        onStart={(mode, target) => {
          if (isDesktop()) {
            void (async () => {
              try {
                const url = await ensureDsh();
                if (!url) return;
                const { work } = await zeusApi.createWork({ modeId: mode.modeId });
                setWorks((list) => [work, ...list]);
                await openWorkView(
                  { workId: work.id, panelKey: mode.panelKey, dshUrl: url, title: work.title, modeName: mode.displayName },
                  target,
                );
                setPickerOpen(false);
              } catch (failure) {
                setFailure(setError, failure);
              }
            })();
          } else {
            void startWork(mode);
          }
        }}
      />

      {openWorksOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-start justify-center bg-black/25 pt-[12vh]"
          role="dialog"
          aria-modal="true"
          aria-label="已打开"
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpenWorksOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpenWorksOpen(false);
          }}
        >
          <div className="w-[min(560px,92vw)] rounded-2xl border border-[#e0ded8] bg-white p-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#1d2b24]">已打开</h2>
              <button
                className="min-h-8 rounded-lg px-2.5 text-sm text-[#5c5a55] hover:bg-[#efeeea]"
                onClick={() => setOpenWorksOpen(false)}
              >
                关闭
              </button>
            </div>
            {desktopTabs.length > 0 && (
              <>
                <p className="px-1 pb-1 pt-3 text-xs text-[#8a887f]">桌面端打开的工作</p>
                <ul className="grid gap-1.5">
                  {desktopTabs.map((tab) => (
                    <li key={tab.workId}>
                      <button
                        className="flex min-h-10 w-full items-center justify-between rounded-xl border border-transparent px-3 text-left hover:border-[#e0ded8] hover:bg-[#f7f9f7]"
                        onClick={() => {
                          setOpenWorksOpen(false);
                          void openWork(
                            {
                              id: tab.workId,
                              organizationId: "",
                              modeId: "",
                              title: tab.title,
                              status: "ACTIVE",
                              conversationId: null,
                              artifactRef: null,
                              viewState: {},
                              draft: "",
                              stopRequested: false,
                              lastOpenedAt: "",
                              createdBy: "",
                              createdAt: "",
                            } as ZeusWork,
                          );
                        }}
                      >
                        <span className="truncate text-sm text-[#33322e]">{tab.title}</span>
                        <span className="shrink-0 text-xs text-[#8a887f]">
                          {tab.modeName} · {tab.windowId === desktopTabs.find((t) => t.active)?.windowId ? "当前窗口" : `窗口 ${tab.windowId}`}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="px-1 pb-1 pt-3 text-xs text-[#8a887f]">最近恢复</p>
            {works.length === 0 ? (
              <p className="py-5 text-center text-sm text-[#8a887f]">没有可恢复的工作</p>
            ) : (
              <ul className="grid gap-1.5">
                {works.slice(0, 10).map((work) => {
                  const mode = modes.find((m) => m.modeId === work.modeId);
                  return (
                    <li key={work.id}>
                      <button
                        className="flex min-h-10 w-full items-center justify-between rounded-xl border border-transparent px-3 text-left hover:border-[#e0ded8] hover:bg-[#f7f9f7]"
                        onClick={() => void openWork(work)}
                      >
                        <span className="truncate text-sm text-[#33322e]">{work.title}</span>
                        <span className="shrink-0 text-xs text-[#8a887f]">{mode?.displayName ?? work.modeId}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function WorkLoader({
  workId,
  onLoaded,
  onMissing,
}: {
  workId: string;
  onLoaded: (work: ZeusWork) => void;
  onMissing: () => void;
}) {
  useEffect(() => {
    void zeusApi
      .work(workId)
      .then(({ work }) => onLoaded(work))
      .catch(() => onMissing());
  }, [workId]);
  return (
    <div className="grid min-h-dvh place-items-center text-sm text-[#8a887f]">正在读取工作…</div>
  );
}

function setFailure(setError: (message: string) => void, failure: unknown) {
  setError(failure instanceof Error ? failure.message : String(failure));
}

/** ===== 旧版工作台（兼容入口；保留现有企业协作能力与数据） ===== */
function StudioApp() {
  const [error, setError] = useState("");
  const [auth, setAuth] = useState<OrgInfo | null>(getToken() ? parseJwt(getToken()!) : null);
  const { route, navigate } = useAppRoute();
  const lastWork = useRef(workHome);
  const [moreOpen, setMoreOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workRevision, setWorkRevision] = useState(0);
  useEffect(() => {
    if (route.tab === "workspace") lastWork.current = route;
  }, [route]);
  useEffect(() => {
    const expired = () => setAuth(null);
    window.addEventListener("poros-auth-expired", expired);
    if (getToken())
      void api<{ info: OrgInfo }>("GET", "/api/auth/me").then((r) =>
        setAuth(r.ok ? r.body.info : null),
      );
    return () => window.removeEventListener("poros-auth-expired", expired);
  }, []);

  if (!auth) return <LoginView onLogin={setAuth} />;

  const canDevelop = auth.role === "ADMIN" || auth.role === "BUILDER";
  const signOut = async () => {
    if (!(await logout())) throw new Error("退出未成功，请重试");
    setAuth(null);
    setError("");
    setMoreOpen(false);
    setSettingsOpen(false);
    lastWork.current = workHome;
    navigate(workHome, true);
  };
  if (route.tab === "ide" && canDevelop)
    return <IdeView auth={auth} onLogout={signOut} onReturn={() => navigate(lastWork.current)} />;

  const view = route.tab === "ide" || route.tab === "integrations" ? lastWork.current : route;
  const settingsVisible = settingsOpen || route.tab === "integrations";
  const changeSettings = (open: boolean) => {
    setSettingsOpen(open);
    if (!open) {
      setWorkRevision((n) => n + 1);
      if (route.tab === "integrations") navigate(lastWork.current, true);
    }
  };
  const openSection = (tab: string) => {
    setMoreOpen(false);
    if (tab === "workspace") {
      setWorkRevision((n) => n + 1);
      if (route.tab !== "workspace") navigate(lastWork.current);
    } else navigate({ tab });
  };
  const openTask = async (id: string) => {
    const response = await api<{ task: { conversationId: string | null } }>(
      "GET",
      `/api/tasks/${id}`,
    );
    if (!response.ok) {
      setError(response.body.error ?? "工作读取失败");
      return;
    }
    if (response.body.task.conversationId)
      navigate({ tab: "workspace", conversationId: response.body.task.conversationId, taskId: id });
    else navigate({ tab: "runs", taskId: id });
  };
  const startWork = (start: WorkStart = {}) => navigate({ tab: "workspace", ...start });
  const maintenance = [
    ["agents", "Agent 目录"],
    ["runs", "运行中心"],
    ["governance", "审批与规则"],
    ["capabilities", "能力中心"],
    ...(canDevelop ? [["ide", "Agent 开发"]] : []),
  ] as const;
  return (
    <div className="mx-auto min-h-dvh max-w-[1440px] px-4 pb-8 lg:px-8">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-[#e3e1dc] py-3">
        <h1 className="text-lg font-bold">
          ZEUS 工作台
          <span className="ml-2 rounded bg-[#f4f3ef] px-1.5 py-0.5 align-middle text-xs font-normal text-[#8a887f]">
            旧版视图（兼容）
          </span>
        </h1>
        <nav aria-label="工作台导航" className="flex flex-wrap items-center gap-x-1">
          <button className={navClass} onClick={() => (window.location.hash = "#/home")}>
            返回 ZEUS 首页
          </button>
          <button
            className={navClass}
            aria-current={view.tab === "workspace" ? "page" : undefined}
            onClick={() => openSection("workspace")}
          >
            工作台
          </button>
          <button
            className={navClass}
            aria-current={view.tab === "projects" ? "page" : undefined}
            onClick={() => openSection("projects")}
          >
            项目空间
          </button>
          <Dialog
            trigger={<button className={navClass}>更多</button>}
            title="更多功能"
            open={moreOpen}
            onOpenChange={setMoreOpen}
          >
            <div className="grid gap-2 sm:grid-cols-2">
              {maintenance.map(([tab, label]) => (
                <Button
                  key={tab}
                  variant="ghost"
                  aria-current={view.tab === tab ? "page" : undefined}
                  onClick={() => openSection(tab)}
                >
                  {label}
                </Button>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#e3e1dc] pt-3">
              <p className="min-w-0 break-all text-sm text-slate-600">{auth.email}</p>
              <Button
                variant="ghost"
                onClick={() =>
                  void signOut().catch((failure: Error) => {
                    setMoreOpen(false);
                    setError(failure.message);
                  })
                }
              >
                退出
              </Button>
            </div>
          </Dialog>
          <Dialog
            trigger={<button className={navClass}>设置</button>}
            title="设置"
            open={settingsVisible}
            onOpenChange={changeSettings}
          >
            <WorkspaceSettings role={auth.role} onClose={() => changeSettings(false)} />
          </Dialog>
          <InstallApp />
        </nav>
      </header>
      {error && (
        <p role="alert" className="mb-3 text-sm text-red-800">
          {error}
        </p>
      )}
      {view.tab === "workspace" && (
        <WorkView
          key={JSON.stringify([
            auth.organizationId,
            auth.email,
            view.conversationId ?? [view.agentId, view.projectId, view.fileIds ?? []],
          ])}
          auth={auth}
          conversationId={view.conversationId}
          initialTaskId={view.taskId}
          start={view}
          workRevision={workRevision}
          onOpen={(id, taskId) => navigate({ tab: "workspace", conversationId: id, taskId })}
          onSelectTask={(taskId) =>
            navigate({ tab: "workspace", conversationId: view.conversationId, taskId }, true)
          }
          onStart={startWork}
          onAgents={() => navigate({ tab: "agents" })}
          onProject={(id) => navigate({ tab: "projects", projectId: id })}
          onGovernance={(taskId) => navigate({ tab: "governance", taskId })}
        />
      )}
      {view.tab === "agents" && (
        <AgentsView
          role={auth.role}
          ownerKey={auth.organizationId + ":" + auth.email}
          initialAgentId={route.agentId}
          onSelect={(id) => navigate({ tab: "agents", agentId: id }, true)}
          onUse={startWork}
        />
      )}
      {view.tab === "projects" && (
        <ProjectsView
          email={auth.email}
          role={auth.role}
          initialProjectId={route.projectId}
          onSelect={(id) => navigate({ tab: "projects", projectId: id || undefined }, true)}
          onStart={startWork}
          onOpenWork={(id) => navigate({ tab: "workspace", conversationId: id })}
          onOpenTask={openTask}
        />
      )}
      {view.tab === "runs" && (
        <RunCenter
          onContinue={openTask}
          taskId={route.taskId ?? ""}
          onOpen={(id) => navigate({ tab: "runs", taskId: id })}
        />
      )}
      {view.tab === "capabilities" && <CapabilitiesView role={auth.role} />}
      {view.tab === "governance" && (
        <GovernanceView
          key={route.taskId ?? "all"}
          initialTaskId={route.taskId}
          role={auth.role}
          email={auth.email}
          organizationId={auth.organizationId}
          onOpenTask={openTask}
        />
      )}
    </div>
  );
}

function WorkspaceSettings({ role, onClose }: { role: string; onClose: () => void }) {
  const [section, setSection] = useState<"model" | "connections" | "members">("model");
  const [connection, setConnection] = useState("");
  return (
    <>
      {section === "model" && (
        <>
          <p className="mb-3 text-sm text-slate-600">此连接由当前账号使用。保存后可测试连接。</p>
          <IntegrationsView providers={["model"]} showIntro={false} />
        </>
      )}
      {section === "connections" && (
        <div className="space-y-3">
          <Select
            aria-label="选择连接"
            value={connection}
            onChange={(event) => setConnection(event.target.value)}
          >
            <option value="">选择要配置的连接</option>
            {externalConnections.map(({ provider, name }) => (
              <option key={provider} value={provider}>
                {name}
              </option>
            ))}
          </Select>
          {connection && <IntegrationsView providers={[connection]} showIntro={false} />}
        </div>
      )}
      {section === "members" && role === "ADMIN" && <MembersPanel />}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {section === "model" ? (
          <>
            <Button variant="ghost" onClick={() => setSection("connections")}>
              其他连接
            </Button>
            {role === "ADMIN" && (
              <Button variant="ghost" onClick={() => setSection("members")}>
                组织账号
              </Button>
            )}
          </>
        ) : (
          <Button variant="ghost" onClick={() => setSection("model")}>
            返回模型设置
          </Button>
        )}
        <Button onClick={onClose}>关闭设置</Button>
      </div>
    </>
  );
}

function parseJwt(token: string): OrgInfo | null {
  try {
    const p = JSON.parse(atob(token.split(".")[1]!)) as OrgInfo;
    if (typeof p.exp === "number" && p.exp * 1000 < Date.now()) return null;
    return {
      organizationId: String(p.organizationId),
      role: String(p.role),
      email: String(p.email),
    };
  } catch {
    return null;
  }
}

function LoginView({ onLogin }: { onLogin: (info: OrgInfo) => void }) {
  const [email, setEmail] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError("");
    const r = await login(email, password, organizationId);
    setBusy(false);
    if (!r.ok || !r.info) setError(r.error ?? "登录失败");
    else onLogin(r.info);
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4">
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-bold">ZEUS</h1>
        <p className="mt-1 text-sm text-[#66625c]">选择模式，直接工作</p>
      </div>
      <div className="space-y-3 rounded-2xl border border-[#e3e1dc] bg-white p-5">
        <label htmlFor="organization" className="block text-sm font-medium">
          组织 ID
        </label>
        <Input
          id="organization"
          autoCapitalize="none"
          autoComplete="organization"
          value={organizationId}
          onChange={(e) => setOrganizationId(e.target.value)}
        />
        <label className="block text-sm font-medium">邮箱</label>
        <Input
          aria-label="邮箱"
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="您的组织邮箱"
        />
        <label className="block text-sm font-medium">密码</label>
        <Input
          aria-label="密码"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
        />
        {error && <p className="text-sm text-[#a1301c]">{error}</p>}
        <Button
          className="w-full justify-center"
          disabled={busy || !password || !email || !organizationId}
          onClick={submit}
        >
          {busy ? "登录中…" : "登录"}
        </Button>
      </div>
      <div className="mt-4 flex justify-center">
        <InstallApp />
      </div>
    </div>
  );
}

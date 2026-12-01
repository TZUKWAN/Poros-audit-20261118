import { useEffect, useRef, useState } from "react";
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

const workHome: AppRoute = { tab: "workspace", fileIds: [] };
const navClass =
  "min-h-10 rounded-lg px-2.5 text-sm text-[#5c5a55] hover:bg-[#efeeea] aria-[current=page]:bg-[#f7e8e2] aria-[current=page]:font-semibold aria-[current=page]:text-[#74351f]";

export default function App() {
  if (document.querySelector('meta[name="poros-runtime"]')?.getAttribute("content") === "app")
    return <RuntimeView />;
  return <StudioApp />;
}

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
        <h1 className="text-lg font-bold">Poros 工作台</h1>
        <nav aria-label="工作台导航" className="flex flex-wrap items-center gap-x-1">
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
        <h1 className="text-2xl font-bold">Poros</h1>
        <p className="mt-1 text-sm text-[#66625c]">和助手一起推进工作</p>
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

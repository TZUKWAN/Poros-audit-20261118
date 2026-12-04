/**
 * Electron 桌面桥（P3 多窗口/标签/独立渲染视图）。
 * 桌面端：由 preload 暴露 window.zeusDesktop，工作视图为独立 WebContentsView
 * （每工作独立 session partition）。浏览器端：回退为 iframe，并向用户如实
 * 说明并行隔离能力受限。
 */

export interface DesktopWorkSpec {
  workId: string;
  panelKey: string;
  dshUrl: string;
  title: string;
  modeName: string;
}

export interface DesktopTabInfo {
  workId: string;
  title: string;
  modeName: string;
  windowId: number;
  active: boolean;
}

interface ZeusDesktopBridge {
  isDesktop: true;
  openWork(spec: DesktopWorkSpec & { target: "window" | "tab" }): Promise<void>;
  closeWork(workId: string): Promise<void>;
  showWork(workId: string): Promise<void>;
  detachWork(workId: string): Promise<void>;
  listTabs(): Promise<DesktopTabInfo[]>;
  setChromeHeight(height: number): void;
  getWindowId(): Promise<number | null>;
  onTabsChanged(handler: () => void): () => void;
  onWorkFocused(handler: (payload: { workId: string }) => void): () => void;
}

type Bridge = ZeusDesktopBridge | null;

function bridge(): Bridge {
  const candidate = (window as { zeusDesktop?: ZeusDesktopBridge }).zeusDesktop;
  return candidate && candidate.isDesktop ? candidate : null;
}

export const isDesktop = (): boolean => bridge() !== null;

export async function openWorkView(spec: DesktopWorkSpec, target: "window" | "tab"): Promise<boolean> {
  const desktop = bridge();
  if (!desktop) return false;
  await desktop.openWork({ ...spec, target });
  return true;
}

export async function closeWorkView(workId: string): Promise<boolean> {
  const desktop = bridge();
  if (!desktop) return false;
  await desktop.closeWork(workId);
  return true;
}

export async function showWorkView(workId: string): Promise<boolean> {
  const desktop = bridge();
  if (!desktop) return false;
  await desktop.showWork(workId);
  return true;
}

export async function detachWorkToWindow(workId: string): Promise<boolean> {
  const desktop = bridge();
  if (!desktop) return false;
  await desktop.detachWork(workId);
  return true;
}

export async function listDesktopTabs(): Promise<DesktopTabInfo[]> {
  const desktop = bridge();
  if (!desktop) return [];
  return desktop.listTabs();
}

export function reportChromeHeight(height: number): void {
  bridge()?.setChromeHeight(height);
}

export function onDesktopTabsChanged(handler: () => void): () => void {
  const desktop = bridge();
  if (!desktop) return () => {};
  return desktop.onTabsChanged(handler);
}

export function onWorkFocused(handler: (payload: { workId: string }) => void): () => void {
  const desktop = bridge();
  if (!desktop) return () => {};
  return desktop.onWorkFocused(handler);
}

// This one-use bootstrap is available only to the trusted top-level IDE page.
// No Electron or IPC API is exposed to application scripts or Agent frames.
const { ipcRenderer, contextBridge } = require("electron");
if (window.location.protocol === "http:" && window.location.hostname === "127.0.0.1") {
  const token = ipcRenderer.sendSync("poros-ide:bootstrap");
  if (typeof token === "string" && token) localStorage.setItem("poros-token", token);
}

// ZEUS 桌面桥（P3）：仅顶层页面可用；工作视图为独立 WebContentsView + 独立 session partition。
if (window.location.protocol === "http:" && window.location.hostname === "127.0.0.1") {
  const invoke = (channel, payload) => ipcRenderer.invoke(`zeus:${channel}`, payload);
  contextBridge.exposeInMainWorld("zeusDesktop", {
    isDesktop: true,
    openWork: (spec) => invoke("open-work", spec),
    closeWork: (workId) => invoke("close-work", { workId }),
    showWork: (workId) => invoke("show-work", { workId }),
    detachWork: (workId) => invoke("detach-work", { workId }),
    listTabs: () => invoke("list-tabs"),
    setChromeHeight: (height) => invoke("set-chrome-height", { height }),
    getWindowId: () => invoke("get-window-id"),
    onTabsChanged: (handler) => {
      const listener = () => handler();
      ipcRenderer.on("zeus:tabs-changed", listener);
      return () => ipcRenderer.removeListener("zeus:tabs-changed", listener);
    },
    onWorkFocused: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on("zeus:focus-work", listener);
      return () => ipcRenderer.removeListener("zeus:focus-work", listener);
    },
  });
}

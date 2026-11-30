// This one-use bootstrap is available only to the trusted top-level IDE page.
// No Electron or IPC API is exposed to application scripts or Agent frames.
const { ipcRenderer } = require("electron");
if (window.location.protocol === "http:" && window.location.hostname === "127.0.0.1") {
  const token = ipcRenderer.sendSync("poros-ide:bootstrap");
  if (typeof token === "string" && token) localStorage.setItem("poros-token", token);
}

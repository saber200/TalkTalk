const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("talktalkDesktop", {
  isDesktop: true,
  onBrowserCommand: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on("browser-cmd", listener);
    return () => ipcRenderer.removeListener("browser-cmd", listener);
  },
  sendBrowserResult: (payload) => {
    ipcRenderer.send("browser-cmd-result", payload);
  },
  captureWebview: (webContentsId) => ipcRenderer.invoke("browser-capture-webview", webContentsId),
  listWebviewFrames: (webContentsId) => ipcRenderer.invoke("browser-list-frames", webContentsId),
  execWebviewFrames: (webContentsId, payload) =>
    ipcRenderer.invoke("browser-exec-frames", webContentsId, payload),
  showNotification: (payload) => ipcRenderer.invoke("talktalk:notify", payload),
  clearUnreadBadge: () => ipcRenderer.send("talktalk:clear-badge"),
  updateAppPrefs: (prefs) => ipcRenderer.invoke("talktalk:update-app-prefs", prefs),
  getZoom: () => ipcRenderer.invoke("talktalk:get-zoom"),
  setZoom: (percent) => ipcRenderer.invoke("talktalk:set-zoom", percent),
  onZoomChanged: (handler) => {
    const listener = (_event, percent) => handler(percent);
    ipcRenderer.on("talktalk:zoom-changed", listener);
    return () => ipcRenderer.removeListener("talktalk:zoom-changed", listener);
  },
  pickDirectory: () => ipcRenderer.invoke("talktalk:pick-directory"),
  onNotificationClick: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on("talktalk:focus-session", listener);
    return () => ipcRenderer.removeListener("talktalk:focus-session", listener);
  },
});

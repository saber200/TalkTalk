const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("talktalk", {
  getPerson: () => ipcRenderer.invoke("person:get"),
  createPerson: (input) => ipcRenderer.invoke("person:create", input),
  send: (text) => ipcRenderer.invoke("scene:send", text),
  endScene: () => ipcRenderer.invoke("scene:end"),
});

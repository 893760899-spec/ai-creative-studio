const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("studio", {
  invoke: (k, a) => ipcRenderer.invoke("studio", k, a),
  progress: (fn) => ipcRenderer.on("transfer", (_, x) => fn(x)),
  listen: (fn) => ipcRenderer.on("change", () => fn()),
});

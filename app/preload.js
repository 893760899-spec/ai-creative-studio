const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("studio", {
  commands: (fn) =>
    ipcRenderer.on("canvas-command", async (_, q) =>
      ipcRenderer.send("canvas-answer", { key: q.key, result: await fn(q) }),
    ),
  invoke: (k, a) => ipcRenderer.invoke("studio", k, a),
  progress: (fn) => ipcRenderer.on("transfer", (_, x) => fn(x)),
  listen: (fn) => ipcRenderer.on("change", () => fn()),
});

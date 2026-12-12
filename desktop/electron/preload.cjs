const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("cadenceDesktop", {
  platform: "windows",
  shell: "electron",
});

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('data:load'),
  loadV1: () => ipcRenderer.invoke('data:loadV1'),
  save: (data) => ipcRenderer.invoke('data:save', data),
  openFolder: () => ipcRenderer.invoke('data:openFolder'),
});

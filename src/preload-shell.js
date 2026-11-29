const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rp', {
  getState: () => ipcRenderer.invoke('shell:getState'),
  getGallery: () => ipcRenderer.invoke('shell:getGallery'),
  trigger: () => ipcRenderer.send('shell:trigger'),
  setSetting: (k, v) => ipcRenderer.invoke('shell:setSetting', k, v),
  applyRecommended: () => ipcRenderer.invoke('shell:applyRecommended'),
  togglePerchance: () => ipcRenderer.send('shell:togglePerchance'),
  openFolder: () => ipcRenderer.send('shell:openFolder'),
  donate: (which) => ipcRenderer.send('shell:donate', String(which || 'boosty')),
  reloadGrok: () => ipcRenderer.send('shell:reloadGrok'),
  reloadPerchance: () => ipcRenderer.send('shell:reloadPerchance'),
  scrollTo: (id) => ipcRenderer.send('shell:scrollTo', id),
  on: (channel, fn) => ipcRenderer.on('shell:' + channel, (e, data) => fn(data)),
});

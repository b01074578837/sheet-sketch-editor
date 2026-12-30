'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopAI', {
  isDesktop: true,
  getKeyStatus: () => ipcRenderer.invoke('ai:get-key-status'),
  saveConfig: (payload) => ipcRenderer.invoke('ai:save-config', payload),
  clearApiKey: () => ipcRenderer.invoke('ai:clear-api-key'),
  generatePatch: (prompt, score) => ipcRenderer.invoke('ai:generate-patch', { prompt, score }),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
});

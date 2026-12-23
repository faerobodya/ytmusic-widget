const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ytWidget', {
  getInitialData: () => ipcRenderer.invoke('get-initial-data'),
  fetchArtworkData: (url) => ipcRenderer.invoke('fetch-artwork-data', url),
  send: (action, value) => ipcRenderer.send('widget-command', { action, value }),
  onState: (cb) => ipcRenderer.on('player-state', (_e, data) => cb(data)),
  onSettings: (cb) => ipcRenderer.on('settings-updated', (_e, data) => cb(data)),
  onVisualizer: (cb) => ipcRenderer.on('visualizer-data', (_e, bars) => cb(bars)),
  onLyrics: (cb) => ipcRenderer.on('lyrics-data', (_e, payload) => cb(payload)),
});

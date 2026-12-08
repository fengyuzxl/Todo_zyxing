const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('todo', {
  cloud: (action,key) => ipcRenderer.invoke('todo:cloud',action,key),
  onSyncRoom(callback) {ipcRenderer.on('todo:sync-room',(_event,room)=>callback(room));},
  get: () => ipcRenderer.invoke('todo:get'),
  act: action => ipcRenderer.invoke('todo:act', action),
  backup: mode => ipcRenderer.invoke('todo:backup', mode),
  window: action => ipcRenderer.invoke('todo:window', action),
  subscribe(callback) {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('todo:changed', listener);
    return () => ipcRenderer.removeListener('todo:changed', listener);
  },
});

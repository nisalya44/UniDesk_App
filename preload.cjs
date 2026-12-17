const { contextBridge, ipcRenderer } = require('electron');

// Only named actions are exposed; tokens stay in the main process.
const call = action => async (...args) => {
  const reply = await ipcRenderer.invoke('drive', action, ...args);
  if (reply.error) throw new Error(reply.error);
  return reply.value;
};
contextBridge.exposeInMainWorld('unideskCloud', Object.fromEntries(['status', 'setup', 'connect', 'disconnect', 'account', 'upload', 'list', 'download', 'syncFiles', 'syncUpload', 'syncRemove'].map(a => [a, call(a)])));

contextBridge.exposeInMainWorld('unideskStartup', Object.fromEntries(['status', 'set'].map(action => [action, async on => {
  const reply = await ipcRenderer.invoke('startup', action, on);
  if (reply.error) throw new Error(reply.error);
  return reply.value;
}])));

contextBridge.exposeInMainWorld('unideskBackground', Object.fromEntries(['status', 'set'].map(action => [action, async on => {
  const reply = await ipcRenderer.invoke('background', action, on);
  if (reply.error) throw new Error(reply.error);
  return reply.value;
}])));

// The AI key is only ever sent in, never read back: status() says whether one is saved.
contextBridge.exposeInMainWorld('unideskAi', Object.fromEntries(['status', 'setKey', 'clearKey', 'setEnabled', 'setModel', 'models', 'test', 'ask'].map(action => [action, async arg => {
  const reply = await ipcRenderer.invoke('ai', action, arg);
  if (reply.error) throw new Error(reply.error);
  return reply.value;
}])));

contextBridge.exposeInMainWorld('unideskFiles', {
  open: async (name, data) => {
    const reply = await ipcRenderer.invoke('files:open', name, data);
    if (reply.error) throw new Error(reply.error);
    return reply.value;
  },
});

contextBridge.exposeInMainWorld('unideskPlayer', {
  setAlwaysOnTop: on => ipcRenderer.invoke('player:on-top', on === true),
  onHidden: callback => {
    const listener = () => callback();
    ipcRenderer.on('window-hidden', listener);
    return () => ipcRenderer.removeListener('window-hidden', listener);
  },
});

const { app, BrowserWindow, dialog, shell, session, ipcMain, safeStorage } = require('electron');
const { createDrive } = require('./cloud.cjs');
const { createStartup } = require('./startup.cjs');
const { createBackground } = require('./tray.cjs');
const { createGemini } = require('./gemini.cjs');
const { createOpener } = require('./open-files.cjs');
const { createCloseGuard } = require('./close-guard.cjs');
const { createWindowGuard } = require('./window-guard.cjs');
const { Tray, Menu, Notification, nativeImage } = require('electron');
let mainWindow = null, background = null;
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// This origin and userData name must remain stable across installers and updates.
const PORT = 27843;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, 'public');
const ICON = path.join(ROOT, 'favicon.png');
app.setAppUserModelId('UniDesk');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.ico': 'image/x-icon', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const site = req.headers['sec-fetch-site'];
  if (req.headers.host !== `127.0.0.1:${PORT}` || (site && site !== 'same-origin' && site !== 'none')) return res.writeHead(403).end();
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, ORIGIN).pathname); } catch { return res.writeHead(400).end(); }
  const file = path.resolve(ROOT, pathname === '/' ? 'desktop.html' : `.${pathname}`);
  if (!file.startsWith(ROOT + path.sep)) return res.writeHead(403).end();
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(file).pipe(res);
  });
});

function createWindow() {
  const win = new BrowserWindow({ width: 1380, height: 900, minWidth: 800, minHeight: 600, title: 'UniDesk', icon: ICON, autoHideMenuBar: true, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, enableBlinkFeatures: 'AudioVideoTracks', preload: path.join(__dirname, 'preload.cjs') } });
  win.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== ORIGIN) { event.preventDefault(); if (/^https?:/.test(url)) void shell.openExternal(url); }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`blob:${ORIGIN}/`) || url.startsWith(`${ORIGIN}/`)) return { action: 'allow', overrideBrowserWindowOptions: { icon: ICON, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } } };
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow = win;
  win.on('close', createCloseGuard({ window: () => win, isQuitting: () => background.isQuitting(), fromTaskbar: () => win.isMinimized() || !win.isVisible(), onClose: event => background.onClose(event) }));
  // Minimise and restore-down go to the open file first; the app only follows when nothing is open.
  const windowGuard = createWindowGuard({ window: () => win });
  // The media player can pause itself when the window is out of sight.
  win.on('minimize', async () => { if (!(await windowGuard.minimize()) && !win.isDestroyed()) win.webContents.send('window-hidden'); });
  win.on('hide', () => win.webContents.send('window-hidden'));
  win.on('unmaximize', () => { void windowGuard.restoreDown(); });
  win.on('closed', () => { mainWindow = null; app.quit(); });
  // Windows shutting down or signing out must not be blocked by the tray.
  win.on('query-session-end', () => background.allowQuit());
  win.on('session-end', () => background.allowQuit());
  win.loadURL(ORIGIN);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => background?.open()); // also brings a hidden window back
  app.on('before-quit', () => background?.allowQuit());
  app.on('will-quit', () => background?.destroy());
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    if (process.platform === 'win32') {
      // Windows toast notifications need the same identity on the Start shortcut.
      for (const shortcut of [path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'UniDesk', 'UniDesk.lnk'), path.join(app.getPath('desktop'), 'UniDesk.lnk')]) {
        if (fs.existsSync(shortcut)) shell.writeShortcutLink(shortcut, 'update', { appUserModelId: 'UniDesk', icon: process.execPath, iconIndex: 0 });
      }
    }
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => callback(['notifications', 'fullscreen', 'speaker-selection'].includes(permission)));
    const drive = createDrive({ file: path.join(app.getPath('userData'), 'google-drive.bin'), builtin: path.join(__dirname, 'google-client.json'), safeStorage, openExternal: url => shell.openExternal(url) });
    ipcMain.handle('drive', async (event, action, ...args) => {
      try {
        if (new URL(event.senderFrame.url).origin !== ORIGIN || !Object.hasOwn(drive, action)) throw new Error('Request blocked.');
        return { value: await drive[action](...args) };
      } catch (error) { return { error: error.message }; }
    });
    const startup = createStartup({ app });
    ipcMain.handle('startup', (event, action, on) => {
      try {
        if (new URL(event.senderFrame.url).origin !== ORIGIN || !['status', 'set'].includes(action)) throw new Error('Request blocked.');
        return { value: startup[action](on) };
      } catch (error) { return { error: error.message }; }
    });
    background = createBackground({ app, Tray, Menu, Notification, window: () => mainWindow,
      icon: nativeImage.createFromPath(ICON).resize({ width: 32, height: 32 }), file: path.join(app.getPath('userData'), 'background-mode.json') });
    background.start();
    ipcMain.handle('background', (event, action, on) => {
      try {
        if (new URL(event.senderFrame.url).origin !== ORIGIN || !['status', 'set'].includes(action)) throw new Error('Request blocked.');
        return { value: background[action](on) };
      } catch (error) { return { error: error.message }; }
    });
    const gemini = createGemini({ file: path.join(app.getPath('userData'), 'ai-settings.json'), keyFile: path.join(app.getPath('userData'), 'gemini-key.bin'), safeStorage });
    const AI_ACTIONS = ['status', 'setKey', 'clearKey', 'setEnabled', 'setModel', 'models', 'test', 'ask'];
    ipcMain.handle('ai', async (event, action, arg) => {
      try {
        if (new URL(event.senderFrame.url).origin !== ORIGIN || !AI_ACTIONS.includes(action)) throw new Error('Request blocked.');
        return { value: await gemini[action](arg) };
      } catch (error) { return { error: error.message }; }
    });
    const opener = createOpener({ dir: path.join(app.getPath('temp'), 'UniDesk-open'), shell });
    void opener.clean();
    ipcMain.handle('files:open', async (event, name, data) => {
      try {
        if (new URL(event.senderFrame.url).origin !== ORIGIN) throw new Error('Request blocked.');
        return { value: await opener.open(name, data) };
      } catch (error) { return { error: error.message }; }
    });
    ipcMain.handle('player:on-top', (event, on) => {
      if (new URL(event.senderFrame.url).origin !== ORIGIN || !mainWindow) return false;
      mainWindow.setAlwaysOnTop(on === true);
      return mainWindow.isAlwaysOnTop();
    });
    server.once('error', () => { dialog.showErrorBox('UniDesk', 'UniDesk could not start because its local port is already in use. Close other running copies and try again.'); app.quit(); });
    server.listen(PORT, '127.0.0.1', createWindow);
  });
}
// Background mode: when enabled, closing the main window hides it to the system tray.
const fs = require('node:fs');

function createBackground({ app, Tray, Menu, Notification, icon, file, window }) {
  let tray = null, quitting = false;
  const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  const save = data => fs.writeFileSync(file, JSON.stringify(data));

  const open = () => {
    const win = window();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };
  const destroy = () => { tray?.destroy(); tray = null; };
  const quit = () => { quitting = true; app.quit(); };
  function ensureTray() {
    if (tray) return;
    tray = new Tray(icon);
    tray.setToolTip('UniDesk');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open UniDesk', click: open }, { type: 'separator' }, { label: 'Quit UniDesk', click: quit }]));
    tray.on('click', open);
  }
  const status = () => ({ enabled: load().keepInTray === true });

  return {
    open, status, destroy,
    start() { if (status().enabled) ensureTray(); },
    set(on) {
      save({ ...load(), keepInTray: on === true });
      if (on === true) ensureTray(); else destroy();
      return status();
    },
    // Real exits (Quit, Windows shutting down) must never be turned into "hide".
    allowQuit() { quitting = true; },
    isQuitting: () => quitting,
    onClose(event) {
      if (quitting || !status().enabled) return;
      try { ensureTray(); } catch { return; } // no tray icon means no way back, so close normally
      event.preventDefault();
      window().hide();
      if (!load().notified) { // shown once only
        if (Notification.isSupported()) new Notification({ title: 'UniDesk is still running', body: 'Reminders and backups continue. Use the tray icon to open or quit.' }).show();
        save({ ...load(), notified: true });
      }
    },
  };
}

module.exports = { createBackground };

// The window's minimise and restore-down buttons act on the open file (PDF, image, video)
// first. Electron cannot cancel these two events, so the window is put straight back and
// the page minimises / restores the file instead. With nothing open they act on the app as before.
function createWindowGuard({ window, timeout = 1500 }) {
  let busy = false;
  const ask = (win, action) => new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), timeout); // a frozen page must not trap the window
    win.webContents.executeJavaScript(`document.querySelector('iframe')?.contentWindow?.unideskWindowAction?.(${JSON.stringify(action)}) === true`)
      .then(handled => handled === true, () => false)
      .then(handled => { clearTimeout(timer); resolve(handled); });
  });
  const handle = async (action, putBack) => {
    const win = window();
    if (!win || win.isDestroyed() || busy) return false;
    busy = true;
    try {
      const handled = await ask(win, action);
      if (handled && !win.isDestroyed()) putBack(win);
      return handled;
    } finally { busy = false; }
  };
  return {
    /** Resolves true when a file was minimised instead of the app. */
    minimize: () => handle('minimize', win => win.restore()),
    /** Resolves true when a file was restored down (or back up) instead of the app. */
    restoreDown: () => handle('restore', win => win.maximize()),
  };
}

module.exports = { createWindowGuard };

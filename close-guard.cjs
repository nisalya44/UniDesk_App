// Asks the page to close an open file first; only closes (or hides) the window if nothing was open.
function createCloseGuard({ window, isQuitting, onClose, timeout = 1500 }) {
  let asking = false, passThrough = false;
  const ask = win => new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), timeout); // a frozen page must not block closing
    win.webContents.executeJavaScript("document.querySelector('iframe')?.contentWindow?.unideskCloseTop?.() === true")
      .then(closed => closed === true, () => false)
      .then(closed => { clearTimeout(timer); resolve(closed); });
  });
  return async event => {
    // Quit from the tray and Windows shutting down go straight through.
    if (passThrough || isQuitting()) { passThrough = false; return onClose(event); }
    event.preventDefault();
    if (asking) return;
    asking = true;
    const win = window(), closed = await ask(win);
    asking = false;
    if (closed || win.isDestroyed()) return;
    passThrough = true;
    win.close();
  };
}

module.exports = { createCloseGuard };

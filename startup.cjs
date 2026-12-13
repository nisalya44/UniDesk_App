// "Launch when Windows starts" through Electron's login item API, which writes
// HKCU\Software\Microsoft\Windows\CurrentVersion\Run (current user only, no admin).
const NAME = 'UniDesk';

function createStartup({ app, platform = process.platform, exe = process.execPath }) {
  // A development run would register electron.exe, so only the installed app may do this.
  const supported = () => platform === 'win32' && app.isPackaged;
  const status = () => {
    if (!supported()) return { supported: false, enabled: false, blocked: false };
    const item = app.getLoginItemSettings({ path: exe, args: [] }).launchItems?.find(i => i.name === NAME);
    // "blocked" = registered, but switched off in Task Manager or Windows Settings.
    return { supported: true, enabled: !!item && item.enabled, blocked: !!item && !item.enabled };
  };
  return {
    status,
    set(on) {
      if (!supported()) throw new Error('Available only in the installed Windows app.');
      app.setLoginItemSettings({ openAtLogin: on === true, path: exe, args: [], name: NAME, enabled: true });
      const now = status();
      if (now.enabled !== (on === true)) throw new Error('Windows did not accept the change. Check Task Manager → Startup apps.');
      return now;
    },
  };
}

module.exports = { createStartup, NAME };

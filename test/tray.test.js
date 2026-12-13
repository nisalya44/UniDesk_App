import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackground } from '../tray.cjs';

test('close hides only when enabled; one tray, one notice, clean quit', () => {
  let trays = 0, notices = 0, hidden = 0, prevented = 0, menu;
  class Tray { constructor() { trays++; } setToolTip() {} setContextMenu() {} on() {} destroy() { trays--; } }
  class Notification { static isSupported() { return true; } show() { notices++; } }
  const bg = createBackground({ app: { quit() {} }, Tray, Notification, icon: null, Menu: { buildFromTemplate: m => (menu = m) },
    file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ud-')), 'tray.json'), window: () => ({ hide: () => hidden++ }) });
  const close = () => bg.onClose({ preventDefault: () => prevented++ });
  close();
  assert.equal(prevented, 0, 'off by default');
  bg.set(true); bg.set(true); close(); close();
  assert.deepEqual([trays, notices, hidden, prevented], [1, 1, 2, 2]);
  menu.at(-1).click(); close();
  assert.equal(prevented, 2, 'Quit really closes');
  bg.destroy();
  assert.equal(trays, 0);
});

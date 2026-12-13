import test from 'node:test';
import assert from 'node:assert/strict';
import { createStartup } from '../startup.cjs';

const fakeApp = (isPackaged = true) => {
  let item = null;
  return {
    isPackaged,
    taskManagerDisable: () => { item.enabled = false; },
    getLoginItemSettings: () => ({ launchItems: item ? [item] : [] }),
    setLoginItemSettings: s => { item = s.openAtLogin ? { name: s.name, enabled: s.enabled } : null; },
  };
};

test('enable, Task Manager disable, re-enable, disable', () => {
  const app = fakeApp(), startup = createStartup({ app, platform: 'win32' });
  assert.equal(startup.status().enabled, false);
  assert.equal(startup.set(true).enabled, true);
  app.taskManagerDisable();
  assert.deepEqual(startup.status(), { supported: true, enabled: false, blocked: true });
  assert.equal(startup.set(true).enabled, true);
  assert.deepEqual(startup.set(false), { supported: true, enabled: false, blocked: false });
});

test('development runs are never registered', () => {
  const startup = createStartup({ app: fakeApp(false), platform: 'win32' });
  assert.equal(startup.status().supported, false);
  assert.throws(() => startup.set(true), /installed/);
});

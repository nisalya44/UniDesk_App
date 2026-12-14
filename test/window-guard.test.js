import test from 'node:test';
import assert from 'node:assert/strict';
import guard from '../window-guard.cjs';

function setup(answer, { destroyed = false } = {}) {
  const log = [];
  const win = {
    isDestroyed: () => destroyed,
    restore: () => log.push('restore'),
    maximize: () => log.push('maximize'),
    webContents: { executeJavaScript: code => { log.push(code); return answer(); } },
  };
  return { log, g: guard.createWindowGuard({ window: () => win, timeout: 20 }) };
}

test('an open file is minimised and the window is put straight back', async () => {
  const { log, g } = setup(async () => true);
  assert.equal(await g.minimize(), true);
  assert.match(log[0], /unideskWindowAction\?\.\("minimize"\)/);
  assert.equal(log[1], 'restore');
});
test('an open file is restored down and the window stays maximised', async () => {
  const { log, g } = setup(async () => true);
  assert.equal(await g.restoreDown(), true);
  assert.match(log[0], /unideskWindowAction\?\.\("restore"\)/);
  assert.equal(log[1], 'maximize');
});
test('with nothing open the app is left alone', async () => {
  for (const answer of [async () => false, async () => { throw new Error('crashed'); }, () => new Promise(() => {})]) {
    const { log, g } = setup(answer);
    assert.equal(await g.minimize(), false);
    assert.equal(await g.restoreDown(), false);
    assert.ok(!log.includes('restore') && !log.includes('maximize'));
  }
});
test('a closed window is never touched', async () => {
  const { log, g } = setup(async () => true, { destroyed: true });
  assert.equal(await g.minimize(), false);
  assert.deepEqual(log, []);
});

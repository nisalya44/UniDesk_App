import test from 'node:test';
import assert from 'node:assert/strict';
import guard from '../close-guard.cjs';

function setup(answer, { quitting = false } = {}) {
  const log = [];
  let handler;
  const event = () => ({ preventDefault: () => log.push('prevented') });
  const win = {
    isDestroyed: () => false,
    webContents: { executeJavaScript: () => answer() },
    close: () => { log.push('close'); handler(event()); },
  };
  handler = guard.createCloseGuard({ window: () => win, isQuitting: () => quitting, onClose: () => log.push('onClose'), timeout: 20 });
  return { log, press: () => handler(event()) };
}

test('an open file is closed and the app stays', async () => {
  const { log, press } = setup(async () => true);
  await press();
  assert.deepEqual(log, ['prevented']);
});
test('with nothing open the window closes or hides as before', async () => {
  for (const answer of [async () => false, async () => { throw new Error('crashed'); }, () => new Promise(() => {})]) {
    const { log, press } = setup(answer);
    await press();
    assert.deepEqual(log, ['prevented', 'close', 'onClose']);
  }
});
test('quitting is never held back', async () => {
  const { log, press } = setup(async () => true, { quitting: true });
  await press();
  assert.deepEqual(log, ['onClose']);
});

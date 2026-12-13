// Regression: editing an exam after its old reminder was scheduled or fired.
import test from 'node:test';
import assert from 'node:assert/strict';
import { examReminderPlan, dueReminders, settlePastReminders, scheduleKey } from '../public/unidesk/exam-rules.js';

const exam = (date, time) => ({ id: 'e1', title: 'Maths', date, time, endTime: '', enabled: true });
const local = (date, hhmm) => new Date(`${date}T${hhmm}:00`).getTime();
const leads = { w1: false, d3: false, d1: false, h3: false, h1: true, m15: false, start: false, end: false, over: false };

/** One scheduler tick, the same way app.js runs it. Returns the keys that ring. */
function tick(entry, fired, now, L = leads, custom = []) {
  const { show, skip } = dueReminders(examReminderPlan([entry], L, custom), fired, now);
  for (const item of [...show, ...skip]) fired[item.key] = now;
  return show.map((i) => i.key);
}

test('rings again after a fired exam is moved later, once only', () => {
  const fired = {};
  assert.deepEqual(tick(exam('2026-12-14', '09:00'), fired, local('2026-12-14', '08:00')), ['ex:e1:h1']);
  const moved = exam('2026-12-14', '14:00');
  assert.deepEqual(tick(moved, fired, local('2026-12-14', '08:30')), []);
  assert.deepEqual(tick(moved, fired, local('2026-12-14', '13:00')), ['ex:e1:h1']);
  assert.deepEqual(tick(moved, fired, local('2026-12-14', '13:05')), []);
});

test('rings on the new date after the exam is moved to another day', () => {
  const fired = {};
  tick(exam('2026-12-14', '09:00'), fired, local('2026-12-14', '08:00'));
  assert.deepEqual(tick(exam('2026-12-21', '09:00'), fired, local('2026-12-21', '08:00')), ['ex:e1:h1']);
});

test('a not-yet-fired reminder follows the new time only', () => {
  const fired = {};
  const moved = exam('2026-12-14', '14:00');              // edited before 08:00
  assert.deepEqual(tick(moved, fired, local('2026-12-14', '08:00')), []);
  assert.deepEqual(tick(moved, fired, local('2026-12-14', '13:00')), ['ex:e1:h1']);
});

test('rings for an exam moved earlier but still ahead', () => {
  const fired = {};
  tick(exam('2026-12-21', '09:00'), fired, local('2026-12-21', '08:00'));
  delete fired['ex:e1:h1'];
  fired['ex:e1:h1'] = local('2026-12-01', '08:00');       // fired for an older, earlier date
  assert.deepEqual(tick(exam('2026-12-14', '09:00'), fired, local('2026-12-14', '08:00')), ['ex:e1:h1']);
});

test('saving without changing the time does not ring twice', () => {
  const fired = {};
  tick(exam('2026-12-14', '09:00'), fired, local('2026-12-14', '08:00'));
  assert.deepEqual(tick({ ...exam('2026-12-14', '09:00'), venue: 'Hall B' }, fired, local('2026-12-14', '08:01')), []);
});

test('custom lead and "all exams over" follow the new time too', () => {
  const fired = {};
  const L = { ...leads, h1: false, over: true }, custom = [{ id: 'c', amount: 2, unit: 'hour', enabled: true }];
  tick(exam('2026-12-14', '09:00'), fired, local('2026-12-14', '07:00'), L, custom);
  tick(exam('2026-12-14', '09:00'), fired, local('2026-12-14', '19:00'), L, custom);
  const moved = exam('2026-12-14', '22:00');
  assert.deepEqual(tick(moved, fired, local('2026-12-14', '20:00'), L, custom), ['ex:e1:c120']);
  assert.deepEqual(tick(moved, fired, local('2026-12-15', '00:00'), L, custom), ['ex:over:2026-12-14']);
});

test('changing reminder settings still settles a moved exam silently', () => {
  const fired = { 'ex:e1:h1': local('2026-12-01', '08:00') };
  const plan = examReminderPlan([exam('2026-12-14', '09:00')], leads);
  assert.equal(settlePastReminders(plan, fired, local('2026-12-14', '08:05')), 1);
  assert.deepEqual(dueReminders(plan, fired, local('2026-12-14', '08:06')).show, []);
});

test('ordinary reminder keys change when the date or time changes', () => {
  const item = { key: 'e:1', date: '2026-12-14', time: '09:00' };
  assert.equal(scheduleKey(item), scheduleKey({ ...item, title: 'renamed' }));
  assert.notEqual(scheduleKey(item), scheduleKey({ ...item, time: '10:00' }));
  assert.notEqual(scheduleKey(item), scheduleKey({ ...item, date: '2026-12-15' }));
});

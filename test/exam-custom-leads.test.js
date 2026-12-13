// Run with:  npm test      (Node 20+, no dependencies)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXAM_LEADS, MAX_CUSTOM_LEADS, MAX_CUSTOM_LEAD_MINUTES,
  leadMinutes, describeLead, validateCustomLead, normalizeCustomLeads,
  examReminderPlan, dueReminders, settlePastReminders, customGraceMs,
} from '../public/unidesk/exam-rules.js';

const exam = (over = {}) => ({ id: 'e1', title: 'Maths', date: '2026-12-20', time: '09:00', endTime: '11:00', venue: 'Hall A', enabled: true, ...over });
const local = (date, hhmm) => new Date(`${date}T${hhmm}:00`).getTime();
const lead = (amount, unit, extra = {}) => ({ id: `${amount}${unit}`, amount, unit, enabled: true, ...extra });
const custom = (plan) => plan.filter((p) => p.kind === 'custom');

/* ---------------- validation ---------------- */

test('accepts minutes, hours, days and weeks', () => {
  for (const unit of ['minute', 'hour', 'day', 'week']) {
    const r = validateCustomLead({ amount: 7, unit }, []);
    assert.equal(r.ok, true, unit);
    assert.deepEqual(r.lead, { amount: 7, unit });
  }
});

test('rejects zero, negative, fractional and non-numeric amounts and unknown units', () => {
  for (const amount of [0, -5, 1.5, 'abc', '', null, NaN]) assert.equal(validateCustomLead({ amount, unit: 'hour' }, []).ok, false, String(amount));
  assert.equal(validateCustomLead({ amount: 2, unit: 'month' }, []).ok, false);
  assert.equal(validateCustomLead({ amount: 2 }, []).ok, false);
});

test('amount typed as text from a form field is accepted', () => {
  assert.equal(validateCustomLead({ amount: '45', unit: 'minute' }, []).ok, true);
});

test('12 weeks is the longest allowed lead time', () => {
  assert.equal(validateCustomLead({ amount: 12, unit: 'week' }, []).ok, true);
  assert.equal(validateCustomLead({ amount: 13, unit: 'week' }, []).ok, false);
  assert.equal(validateCustomLead({ amount: MAX_CUSTOM_LEAD_MINUTES + 1, unit: 'minute' }, []).ok, false);
});

test('rejects a time that repeats a built-in reminder, in any unit', () => {
  assert.equal(validateCustomLead({ amount: 3, unit: 'hour' }, []).ok, false);
  assert.equal(validateCustomLead({ amount: 180, unit: 'minute' }, []).ok, false);
  assert.equal(validateCustomLead({ amount: 60, unit: 'minute' }, []).ok, false);
  assert.equal(validateCustomLead({ amount: 1, unit: 'hour' }, []).ok, false);
  assert.equal(validateCustomLead({ amount: 15, unit: 'minute' }, []).ok, false);
  assert.match(validateCustomLead({ amount: 1, unit: 'hour' }, []).error, /1 hour before/);
});

test('rejects a duplicate of another custom time even when written in a different unit', () => {
  const existing = [lead(2, 'hour')];
  assert.equal(validateCustomLead({ amount: 120, unit: 'minute' }, existing).ok, false);
  assert.equal(validateCustomLead({ amount: 2, unit: 'hour' }, existing).ok, false);
  assert.equal(validateCustomLead({ amount: 1, unit: 'day' }, [lead(24, 'hour')]).ok, false);
  assert.equal(validateCustomLead({ amount: 7, unit: 'day' }, [lead(1, 'week')]).ok, false);
});

test('editing a lead may keep its own value but not take another lead\'s value', () => {
  const existing = [lead(2, 'hour'), lead(3, 'day')];
  assert.equal(validateCustomLead({ amount: 2, unit: 'hour' }, existing, '2hour').ok, true);
  assert.equal(validateCustomLead({ amount: 120, unit: 'minute' }, existing, '2hour').ok, true);
  assert.equal(validateCustomLead({ amount: 3, unit: 'day' }, existing, '2hour').ok, false);
});

test('there is a limit on how many custom times can be kept', () => {
  const full = Array.from({ length: MAX_CUSTOM_LEADS }, (_, i) => lead(i + 2, 'day'));
  assert.equal(validateCustomLead({ amount: 5, unit: 'minute' }, full).ok, false);
  assert.equal(validateCustomLead({ amount: 2, unit: 'day' }, full, '2day').ok, true);   // editing is still fine
});

test('leadMinutes and describeLead', () => {
  assert.equal(leadMinutes({ amount: 2, unit: 'week' }), 20160);
  assert.ok(Number.isNaN(leadMinutes({ amount: 0, unit: 'hour' })));
  assert.equal(describeLead({ amount: 1, unit: 'hour' }), '1 hour before');
  assert.equal(describeLead({ amount: 90, unit: 'minute' }), '90 minutes before');
});

/* ---------------- stored data ---------------- */

test('normalizeCustomLeads drops bad data, collapses repeats and strips unknown (e.g. sound) fields', () => {
  const raw = [
    { id: 'a', amount: 45, unit: 'minute', enabled: true, ringSeconds: 120, durationSec: 30, sound: 'bell' },
    { id: 'b', amount: 0.75, unit: 'hour' },                // not a whole number
    { id: 'c', amount: 45, unit: 'minute' },                // same time as 'a'
    { id: 'd', amount: 2, unit: 'day', enabled: false },
    { id: 'e', amount: 99, unit: 'year' },
    null, 'junk',
  ].filter((x) => x !== null && typeof x === 'object');
  assert.deepEqual(normalizeCustomLeads(raw), [
    { id: 'a', amount: 45, unit: 'minute', enabled: true },
    { id: 'd', amount: 2, unit: 'day', enabled: false },
  ]);
  assert.deepEqual(normalizeCustomLeads(undefined), []);
  assert.deepEqual(normalizeCustomLeads('nope'), []);
});

test('normalizeCustomLeads gives an id to old data that has none and defaults enabled to true', () => {
  const [l] = normalizeCustomLeads([{ amount: 2, unit: 'hour' }]);
  assert.equal(l.id, 'c120');
  assert.equal(l.enabled, true);
});

/* ---------------- the reminder plan ---------------- */

test('without custom leads the plan is exactly what it was before', () => {
  const plan = examReminderPlan([exam()]);
  assert.equal(plan.length, EXAM_LEADS.length);                       // 8 per-exam reminders + the "all over" one
  assert.equal(custom(plan).length, 0);
  assert.deepEqual(plan, examReminderPlan([exam()], undefined, []));
});

test('a custom lead creates one reminder at the right moment for every unit', () => {
  const start = local('2026-12-20', '09:00');
  const cases = [[45, 'minute', start - 45 * 60000], [2, 'hour', start - 2 * 3600000], [4, 'day', local('2026-12-16', '09:00')], [2, 'week', local('2026-12-06', '09:00')]];
  for (const [amount, unit, at] of cases) {
    const found = custom(examReminderPlan([exam()], undefined, [lead(amount, unit)]));
    assert.equal(found.length, 1, unit);
    assert.equal(found[0].at, at, unit);
    assert.equal(found[0].entryId, 'e1');
  }
});

test('a custom reminder has readable text and a stable key based only on the time', () => {
  const [r] = custom(examReminderPlan([exam()], undefined, [lead(45, 'minute')]));
  assert.equal(r.title, 'Maths in 45 minutes');
  assert.match(r.body, /9:00 AM/);
  assert.match(r.body, /Hall A/);
  assert.equal(r.key, 'ex:e1:c45');
  // re-created under a different id (delete + add again): same key, so it cannot ring twice
  const [again] = custom(examReminderPlan([exam()], undefined, [{ id: 'new-id', amount: 45, unit: 'minute', enabled: true }]));
  assert.equal(again.key, r.key);
});

test('each switched-on exam gets its own custom reminder; switched-off exams get none', () => {
  const entries = [exam(), exam({ id: 'e2', title: 'Physics', date: '2026-12-22' }), exam({ id: 'e3', title: 'Off', date: '2026-12-23', enabled: false })];
  const found = custom(examReminderPlan(entries, undefined, [lead(2, 'day')]));
  assert.deepEqual(found.map((r) => r.entryId).sort(), ['e1', 'e2']);
  assert.equal(new Set(found.map((r) => r.key)).size, 2);
});

test('a disabled custom lead creates nothing and re-enabling it brings it back', () => {
  assert.equal(custom(examReminderPlan([exam()], undefined, [lead(2, 'day', { enabled: false })])).length, 0);
  assert.equal(custom(examReminderPlan([exam()], undefined, [lead(2, 'day', { enabled: true })])).length, 1);
});

test('editing a lead recalculates its reminders; deleting removes them', () => {
  const before = custom(examReminderPlan([exam()], undefined, [lead(2, 'day')]));
  const after = custom(examReminderPlan([exam()], undefined, [{ id: '2day', amount: 5, unit: 'day', enabled: true }]));
  assert.equal(before[0].at, local('2026-12-18', '09:00'));
  assert.equal(after[0].at, local('2026-12-15', '09:00'));
  assert.notEqual(before[0].key, after[0].key);
  assert.equal(custom(examReminderPlan([exam()], undefined, [])).length, 0);
});

test('the same moment never produces two reminders for one exam', () => {
  // 13 hours before 09:00 = 20:00 the evening before, exactly when the built-in "evening before" rings
  const withBuiltIn = examReminderPlan([exam()], undefined, [lead(13, 'hour')]);
  assert.equal(custom(withBuiltIn).length, 0);
  assert.equal(withBuiltIn.filter((p) => p.at === local('2026-12-19', '20:00')).length, 1);
  // with the built-in switched off the custom one is used instead
  const builtInOff = examReminderPlan([exam()], { d1: false }, [lead(13, 'hour')]);
  assert.equal(custom(builtInOff).length, 1);
  assert.equal(builtInOff.filter((p) => p.at === local('2026-12-19', '20:00')).length, 1);
});

test('a day/week lead that lands exactly on a built-in 9:00 reminder is not doubled up', () => {
  // exam at 09:00: "3 days before" and "1 week before" are the same moments as the built-in ones
  assert.equal(custom(examReminderPlan([exam()], undefined, [lead(3, 'day'), lead(1, 'week')])).length, 0);
  assert.equal(custom(examReminderPlan([exam()], { d3: false, w1: false }, [lead(3, 'day'), lead(1, 'week')])).length, 2);
  // exam at another time: they are different moments, so both are kept
  assert.equal(custom(examReminderPlan([exam({ time: '14:00', endTime: '16:00' })], undefined, [lead(3, 'day'), lead(1, 'week')])).length, 2);
});

test('duplicates that reach the plan (e.g. from an old backup) are collapsed', () => {
  const dup = [lead(1, 'day', { id: 'x' }), lead(24, 'hour', { id: 'y' }), lead(1, 'day', { id: 'z' })];
  assert.equal(custom(examReminderPlan([exam()], undefined, dup)).length, 1);
});

test('days and weeks keep the same clock time (clock changes do not shift them)', () => {
  const spring = exam({ date: '2026-03-09', time: '10:00', endTime: '12:00' });   // US clocks change on 8 March 2026
  for (const [amount, unit] of [[2, 'day'], [1, 'week']]) {
    const [r] = custom(examReminderPlan([spring], undefined, [lead(amount, unit)]));
    assert.equal(new Date(r.at).getHours(), 10, `${amount} ${unit}`);
  }
});

test('custom lead data has no link to alarm sound or ring length', () => {
  const noisy = { ...lead(2, 'day'), durationSec: 5, ringSeconds: 999, sound: 'bell', volume: 1 };
  const a = examReminderPlan([exam()], undefined, [noisy]);
  const b = examReminderPlan([exam()], undefined, [lead(2, 'day')]);
  assert.deepEqual(a, b);
  for (const item of a) for (const k of ['durationSec', 'ringSeconds', 'sound', 'volume']) assert.ok(!(k in item));
});

test('master leads switches do not affect custom reminders, and the plan is sorted by time', () => {
  const none = Object.fromEntries(EXAM_LEADS.map((l) => [l.key, false]));
  const plan = examReminderPlan([exam()], none, [lead(2, 'day'), lead(2, 'week')]);
  assert.deepEqual(plan.map((p) => p.kind), ['custom', 'custom']);
  assert.ok(plan[0].at < plan[1].at);
});

/* ---------------- what rings, and when ---------------- */

test('customGraceMs follows the same idea as the built-in reminders', () => {
  assert.equal(customGraceMs(10), 10 * 60000);
  assert.equal(customGraceMs(120), 20 * 60000);
  assert.equal(customGraceMs(1440), 6 * 3600000);
});

test('a due custom reminder rings once and never again', () => {
  const plan = examReminderPlan([exam()], undefined, [lead(45, 'minute')]);
  const at = custom(plan)[0].at;
  const fired = {};
  const first = dueReminders(plan, fired, at + 30000);
  assert.ok(first.show.some((p) => p.kind === 'custom'));
  for (const p of [...first.skip, ...first.show]) fired[p.key] = at;
  assert.equal(dueReminders(plan, fired, at + 60000).show.length, 0);
});

test('a custom reminder that is too late is skipped silently, not shown', () => {
  const plan = examReminderPlan([exam()], undefined, [lead(45, 'minute')]);
  const at = custom(plan)[0].at;
  const { show, skip } = dueReminders(plan, {}, at + 30 * 60000);       // 30 min late > 20 min grace
  assert.ok(!show.some((p) => p.kind === 'custom'));
  assert.ok(skip.some((p) => p.kind === 'custom'));
});

test('future reminders are not due yet', () => {
  const plan = examReminderPlan([exam()], undefined, [lead(2, 'day')]);
  const { show, skip } = dueReminders(plan, {}, local('2026-12-01', '08:00'));
  assert.equal(show.length + skip.length, 0);
});

test('adding a lead whose time has just passed does not ring; later ones still do', () => {
  const now = local('2026-12-19', '10:00');                              // 23 hours before the exam
  const fired = {};
  const plan = examReminderPlan([exam()], undefined, [lead(1, 'day'), lead(12, 'hour')]);   // 1 day = passed 1 h ago, 12 h = still ahead
  settlePastReminders(plan, fired, now);                                 // what the app does right after settings change
  assert.ok(fired['ex:e1:c1440']);
  assert.ok(!fired['ex:e1:c720']);
  assert.equal(dueReminders(plan, fired, now).show.filter((p) => p.kind === 'custom').length, 0);
  const later = custom(plan).find((p) => p.key === 'ex:e1:c720').at;
  assert.deepEqual(dueReminders(plan, fired, later + 1000).show.map((p) => p.key).filter((k) => k.includes(':c')), ['ex:e1:c720']);
});

test('settlePastReminders only adds missing keys and is safe to repeat', () => {
  const plan = examReminderPlan([exam()], undefined, [lead(2, 'day')]);
  const now = local('2026-12-19', '12:00');
  const fired = { 'ex:e1:w1': local('2026-12-13', '09:00') };
  const first = settlePastReminders(plan, fired, now);
  assert.ok(first > 0);
  assert.equal(fired['ex:e1:w1'], local('2026-12-13', '09:00'));                                  // untouched
  assert.equal(settlePastReminders(plan, fired, now), 0);
});

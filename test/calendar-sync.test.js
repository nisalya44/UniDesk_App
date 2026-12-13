import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarEntries, weekDates, hourRows } from '../public/unidesk/calendar-rules.js';

const FROM = '2026-12-01', TO = '2026-12-31';
const view = state => calendarEntries(state, FROM, TO);
const keys = state => view(state).map(e => e.key);

// collection, calendar type, how that item stores its title and date
const SOURCES = [
  ['exams', 'exam', 'name', 'date'],
  ['events', 'event', 'title', 'date'],
  ['sessions', 'study', 'title', 'date'],
  ['assignments', 'assignment', 'title', 'dueDate'],
  ['studyTasks', 'studyTask', 'title', 'deadline'],
  ['alarms', 'reminder', 'title', 'date'],
  ['countdowns', 'countdown', 'title', 'date'],
];
const make = (name, date, title) => ({ id: 'x', [name]: title, [date]: '2026-12-10', time: '09:00', enabled: true });

for (const [collection, type, name, date] of SOURCES) {
  test(`${type}: create, edit and delete stay in sync`, () => {
    const state = { [collection]: [] };
    assert.deepEqual(view(state), []);

    state[collection].push(make(name, date, 'Created'));
    assert.deepEqual(keys(state), [`${type}:x:2026-12-10`]);
    assert.equal(view(state)[0].title, 'Created');

    Object.assign(state[collection][0], { [name]: 'Edited', [date]: '2026-12-20' });
    assert.deepEqual(keys(state), [`${type}:x:2026-12-20`], 'moved, not copied');
    assert.equal(view(state)[0].title, 'Edited');

    state[collection] = [];
    assert.deepEqual(view(state), []);
  });
}

test('completing marks the entry done, clearing the date removes it', () => {
  const state = { studyTasks: [{ id: 't', title: 'Read', deadline: '2026-12-10' }] };
  state.studyTasks[0].completed = true;
  assert.equal(view(state)[0].done, true);
  state.studyTasks[0].deadline = '';
  assert.deepEqual(view(state), []);
});

test('repeating reminders follow edits and switching off', () => {
  const state = { alarms: [{ id: 'r', title: 'Gym', time: '06:30', repeat: [1], enabled: true }] };
  assert.deepEqual(view(state).map(e => e.date), ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
  state.alarms[0].repeat = [2];
  assert.equal(view(state)[0].date, '2026-12-01');
  state.alarms[0].enabled = false;
  assert.deepEqual(view(state), []);
});

test('a countdown linked to an item on the same day is not shown twice', () => {
  const state = { exams: [{ id: 'e', name: 'OOP', date: '2026-12-10' }], countdowns: [{ id: 'c', title: 'OOP', date: '2026-12-10', targetId: 'exam:e' }] };
  assert.deepEqual(keys(state), ['exam:e:2026-12-10']);
  state.countdowns[0].date = '2026-12-09';
  assert.equal(view(state).length, 2);
  state.exams = [];
  assert.deepEqual(keys(state), ['countdown:c:2026-12-09']);
});

test('week and hour helpers', () => {
  assert.deepEqual([weekDates('2026-12-13')[0], weekDates('2026-12-13')[6]], ['2026-12-07', '2026-12-13']);
  assert.equal(hourRows([]).length, 10);
  assert.deepEqual([hourRows([{ start: '06:30' }, { start: '20:00' }])[0], hourRows([{ start: '20:00' }]).at(-1)], ['06', '20']);
});

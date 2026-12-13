// Application history: entry building, de-duplication, cap, search/filter, delete and day grouping.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HISTORY_MAX, makeEntry, normalizeHistory, addEntry, removeEntry, filterHistory, groupByDay, dayLabel, sectionLabel } from '../public/unidesk/history-rules.js';

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();

test('an entry keeps the action, the item title and a known section', () => {
  const e = makeEntry({ section: 'assignments', action: 'Assignment created', item: 'Network lab report', at: 1000 });
  assert.equal(e.section, 'assignments');
  assert.equal(e.action, 'Assignment created');
  assert.equal(e.item, 'Network lab report');
  assert.equal(e.at, 1000);
  assert.ok(e.id);
});

test('nothing is recorded without an action, unknown sections fall back to general', () => {
  assert.equal(makeEntry({ section: 'notes', action: '   ' }), null);
  assert.equal(makeEntry({ section: 'made-up', action: 'Note created' }).section, 'general');
});

test('long text is clipped and secrets are hidden', () => {
  const long = makeEntry({ section: 'files', action: 'Resource removed', item: 'x'.repeat(300) });
  assert.ok(long.item.length <= 80);
  const secret = makeEntry({ section: 'settings', action: 'Settings changed', item: 'password: hunter2 saved' });
  assert.ok(!secret.item.includes('hunter2'));
});

test('the same event twice inside the window is one entry, later it is allowed again', () => {
  const first = makeEntry({ section: 'notes', action: 'Note edited', item: 'Maths', at: 1000 });
  let list = addEntry([], first);
  list = addEntry(list, makeEntry({ section: 'notes', action: 'Note edited', item: 'Maths', at: 2500 }));
  assert.equal(list.length, 1);
  list = addEntry(list, makeEntry({ section: 'notes', action: 'Note edited', item: 'Maths', at: 9000 }));
  assert.equal(list.length, 2);
  assert.equal(list[0].at, 9000);
});

test('the list is capped and the oldest entries fall off', () => {
  let list = [];
  for (let i = 0; i < HISTORY_MAX + 25; i++) list = addEntry(list, makeEntry({ section: 'notes', action: `Note ${i}`, at: 10000 + i * 10000 }));
  assert.equal(list.length, HISTORY_MAX);
  assert.equal(list[0].action, `Note ${HISTORY_MAX + 24}`);
});

test('old or damaged saved data is cleaned up safely', () => {
  assert.deepEqual(normalizeHistory(undefined), []);
  assert.deepEqual(normalizeHistory('nope'), []);
  const out = normalizeHistory([null, { id: 'a', action: 'Exam added', section: 'exams', at: 5 }, { id: 'a', action: 'dup', at: 6 }, { action: 'no id' }, { id: 'b', action: '', at: 7 }, { id: 'c', action: 'Note created', section: 'notes', at: 9 }]);
  assert.deepEqual(out.map(e => e.id), ['c', 'a']);
});

test('delete-one removes only that entry', () => {
  const a = makeEntry({ section: 'notes', action: 'Note created', id: 'a', at: 1 });
  const b = makeEntry({ section: 'exams', action: 'Exam created', id: 'b', at: 2 });
  assert.deepEqual(removeEntry([b, a], 'a').map(e => e.id), ['b']);
  assert.deepEqual(removeEntry(undefined, 'a'), []);
});

test('search matches action, item and section name; the section filter narrows it', () => {
  const list = [
    makeEntry({ section: 'assignments', action: 'Assignment created', item: 'Database ER diagram', at: 3 }),
    makeEntry({ section: 'notes', action: 'Note edited', item: 'Database normal forms', at: 2 }),
    makeEntry({ section: 'exams', action: 'Exam deleted', item: 'Maths', at: 1 }),
  ];
  assert.equal(filterHistory(list, { query: 'database' }).length, 2);
  assert.equal(filterHistory(list, { query: 'DATABASE', section: 'notes' }).length, 1);
  assert.equal(filterHistory(list, { query: 'exams' }).length, 1);
  assert.equal(filterHistory(list, { section: 'exams' }).length, 1);
  assert.equal(filterHistory(list).length, 3);
  assert.equal(filterHistory(list, { query: 'zzz' }).length, 0);
});

test('entries are grouped by day with Today and Yesterday labels', () => {
  const now = at(2026, 12, 13, 15);
  const list = [
    makeEntry({ section: 'notes', action: 'Note created', at: at(2026, 12, 13, 14) }),
    makeEntry({ section: 'notes', action: 'Note edited', at: at(2026, 12, 13, 9) }),
    makeEntry({ section: 'exams', action: 'Exam created', at: at(2026, 12, 12, 20) }),
    makeEntry({ section: 'files', action: 'Resource removed', at: at(2026, 12, 1, 8) }),
  ];
  const groups = groupByDay(list, now);
  assert.deepEqual(groups.map(g => g.items.length), [2, 1, 1]);
  assert.equal(groups[0].label, 'Today');
  assert.equal(groups[1].label, 'Yesterday');
  assert.notEqual(groups[2].label, 'Today');
  assert.equal(dayLabel(now, now), 'Today');
});

test('section names come from the activity sections', () => {
  assert.equal(sectionLabel('planner'), 'Study Planner');
  assert.equal(sectionLabel('unknown'), 'Other');
});

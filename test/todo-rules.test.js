import { test } from 'node:test';
import assert from 'node:assert/strict';
import { todoItems, filterTodos, sortTodos, todoProgress, toggleAssignment } from '../public/unidesk/todo-rules.js';

const items = todoItems(
  [{ id: 't1', title: 'Read', deadline: '2026-12-20', priority: 'Low' }, { id: 't2', title: 'Old', deadline: '2026-12-01' }, { id: 't3', title: 'Done', completed: true }],
  [{ id: 'a1', title: 'Report', dueDate: '2026-12-13', status: 'Not Started', priority: 'High' }, { id: 'a2', title: 'Sent', status: 'Submitted' }],
);
const ids = list => list.map(i => i.id);

test('tasks and assignments share one list', () => {
  assert.equal(items.length, 5);
  assert.equal(items.find(i => i.id === 'a1').category, 'Assignment');
  assert.equal(items.find(i => i.id === 't1').category, 'Other');
});

test('filters', () => {
  assert.deepEqual(ids(filterTodos(items, 'To do', '2026-12-13')), ['t1', 't2', 'a1']);
  assert.deepEqual(ids(filterTodos(items, 'Today', '2026-12-13')), ['a1']);
  assert.deepEqual(ids(filterTodos(items, 'Overdue', '2026-12-13')), ['t2']);
  assert.deepEqual(ids(filterTodos(items, 'Done', '2026-12-13')), ['t3', 'a2']);
});

test('sorting and progress', () => {
  assert.deepEqual(ids(sortTodos(items)).slice(0, 3), ['t2', 'a1', 't1']);
  assert.deepEqual(todoProgress(items), { done: 2, total: 5, percent: 40 });
  assert.equal(todoProgress([]).percent, 0);
});

test('un-ticking an assignment restores its status', () => {
  const done = toggleAssignment({ status: 'Not Started' });
  assert.equal(done.status, 'Completed');
  assert.deepEqual(toggleAssignment(done), { status: 'Not Started' });
  assert.equal(toggleAssignment({ status: 'Submitted' }).status, 'In Progress');
});

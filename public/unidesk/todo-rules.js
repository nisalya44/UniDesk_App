// Pure To-Do logic for the Study Planner. No DOM, no storage.
// The list is a view over study tasks and assignments: nothing is copied or stored twice.
export const CATEGORIES = [['Lecture', 'Complete lecture'], ['Exercises', 'Solve exercises'], ['Report', 'Prepare report'], ['Revision', 'Revise lesson'], ['Reading', 'Reading'], ['Personal', 'Personal'], ['Other', 'Other']];
export const FILTERS = ['To do', 'Today', 'Overdue', 'Done', 'All'];

const DONE = ['Completed', 'Submitted'];
const RANK = { High: 0, Medium: 1, Low: 2 };

export function todoItems(tasks = [], assignments = []) {
  return [
    ...tasks.map(t => ({ type: 'task', id: t.id, title: t.title, moduleId: t.moduleId || '', category: t.kind || 'Other', priority: t.priority || 'Medium', due: t.deadline || '', done: !!t.completed, notes: t.notes || '' })),
    ...assignments.map(a => ({ type: 'assignment', id: a.id, title: a.title, moduleId: a.moduleId || '', category: 'Assignment', priority: a.priority || 'Medium', due: a.dueDate || '', done: DONE.includes(a.status), notes: '' })),
  ];
}

export const isOverdue = (item, today) => !item.done && !!item.due && item.due < today;

const MATCH = {
  'To do': item => !item.done,
  Today: (item, today) => !item.done && item.due === today,
  Overdue: isOverdue,
  Done: item => item.done,
  All: () => true,
};

export const filterTodos = (items, filter, today) => items.filter(i => (MATCH[filter] || MATCH.All)(i, today));

// Open first, then earliest due date (undated last), then highest priority.
export const sortTodos = items => [...items].sort((a, b) =>
  Number(a.done) - Number(b.done)
  || (a.due || '9999').localeCompare(b.due || '9999')
  || (RANK[a.priority] ?? 1) - (RANK[b.priority] ?? 1)
  || String(a.title).localeCompare(String(b.title)));

export function todoProgress(items) {
  const done = items.filter(i => i.done).length;
  return { done, total: items.length, percent: items.length ? Math.round(done / items.length * 100) : 0 };
}

// Ticking an assignment remembers its old status, so un-ticking puts it back.
export function toggleAssignment(a) {
  if (DONE.includes(a.status)) {
    const { statusBeforeDone, ...rest } = a;
    return { ...rest, status: statusBeforeDone || 'In Progress' };
  }
  return { ...a, statusBeforeDone: a.status || 'Not Started', status: 'Completed' };
}

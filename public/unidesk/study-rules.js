/** @param {{ completions?: string[] }} lesson @param {string} at */
export function completeLesson(lesson, at) {
  return { ...lesson, status: 'Completed', completions: [...(lesson.completions || []), at] };
}
/** Current progress is independent of append-only completion history. */
export function lessonStatus(lesson) {
  return ['Not Started', 'In Progress', 'Completed'].includes(lesson.status)
    ? lesson.status : lesson.completions?.length ? 'Completed' : 'Not Started';
}
export function setLessonStatus(lesson, status, at) {
  if (status === 'Completed' && lessonStatus(lesson) !== 'Completed') return completeLesson(lesson, at);
  return { ...lesson, status: ['Not Started', 'In Progress', 'Completed'].includes(status) ? status : 'Not Started' };
}
export function resetLesson(lesson) {
  return { ...lesson, status: 'Not Started' };
}
export function clearCompletedLessons(lessons, ids) {
  return lessons.map(lesson => ids.includes(lesson.id) && lessonStatus(lesson) === 'Completed' ? resetLesson(lesson) : lesson);
}
/** @param {number} count @param {number} focus @param {number} short @param {number} long */
export function timerPhase(count, focus = 25, short = 5, long = 15) {
  return {
    phase: count === 0 ? "focus" : count % 4 === 0 ? "long" : "short",
    minutes: count === 0 ? focus : count % 4 === 0 ? long : short,
  };
}
/** @param {string[]} dates @param {string} today */
export function studyStreak(dates, today) {
  const set = new Set(dates);
  let day = new Date(today + "T12:00:00");
  let n = 0;
  if (!set.has(today)) day.setDate(day.getDate() - 1);
  while (set.has(localISO(day))) {
    n++;
    day.setDate(day.getDate() - 1);
  }
  return n;
}
/** @param {Date} date */
export function localISO(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
/** @param {Array<{id: string, title: string, moduleId: string}>} items @param {string} start @param {string} end @param {number[]} weekdays @param {number} capacity @param {Array<{date: string}>} existing */
export function smartDistribute(items, start, end, weekdays, capacity, existing = []) {
  const result = [];
  let i = 0;
  const d = new Date(start + "T12:00:00");
  const last = new Date(end + "T12:00:00");
  while (d <= last && i < items.length) {
    const date = localISO(d);
    if (weekdays.includes(d.getDay())) {
      const occupied = existing.filter((x) => x.date === date).length;
      for (let j = occupied; j < capacity && i < items.length; j++) {
        const item = items[i++];
        if (item) result.push({ ...item, date, slot: j });
      }
    }
    d.setDate(d.getDate() + 1);
  }
  return { scheduled: result, remaining: items.length - i };
}

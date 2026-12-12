export function completeLesson<T extends { completions?: string[] }>(
  lesson: T,
  at: string,
): Omit<T, 'status' | 'completions'> & { completions: string[]; status: 'Completed' };
export type LessonProgress = { status?: string; completions?: string[] };
export function lessonStatus(lesson: LessonProgress): string;
export function setLessonStatus<T extends LessonProgress>(lesson: T, status: string, at: string): Omit<T, 'status'> & { status: string };
export function resetLesson<T extends LessonProgress>(lesson: T): Omit<T, 'status'> & { status: 'Not Started' };
export function clearCompletedLessons<T extends LessonProgress & { id: string }>(lessons: T[], ids: string[]): T[];
export function timerPhase(
  count: number,
  focus?: number,
  short?: number,
  long?: number,
): { phase: string; minutes: number };
export function studyStreak(dates: string[], today: string): number;
export function localISO(date: Date): string;
export function smartDistribute(
  items: { id: string; title: string; moduleId: string }[],
  start: string,
  end: string,
  weekdays: number[],
  capacity: number,
  existing?: { date: string }[],
): {
  scheduled: { id: string; title: string; moduleId: string; date: string; slot: number }[];
  remaining: number;
};

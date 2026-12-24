// Pure helpers for the habit tracker: local calendar days, streaks and completion rates.
// Days are "YYYY-MM-DD" strings in the user's local time zone, so no UTC conversion happens here.

export function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function parseDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key, count) {
  const d = parseDay(key);
  d.setDate(d.getDate() + count);
  return dayKey(d);
}

// Monday of the week containing the given day.
export function weekStart(key) {
  const d = parseDay(key);
  const offset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - offset);
  return dayKey(d);
}

export function daysBetween(fromKey, toKey) {
  return Math.round((parseDay(toKey) - parseDay(fromKey)) / 86400000);
}

// The `count` days ending on `endKey`, oldest first.
export function lastDays(endKey, count) {
  return Array.from({ length: count }, (_, i) => addDays(endKey, i - count + 1));
}

// Weekly frequency: a week counts as complete when its done days reach the target.
function weekCount(doneSet, startOfWeek) {
  let n = 0;
  for (let i = 0; i < 7; i++) if (doneSet.has(addDays(startOfWeek, i))) n++;
  return n;
}

// Consecutive done days (daily) or complete weeks (weekly) ending today, or yesterday / last week if
// today is not done yet. A streak never reaches back before the habit's start date.
export function currentStreak(habit, doneSet, todayKey) {
  if (habit.frequency === 'weekly') {
    let start = weekStart(todayKey);
    if (weekCount(doneSet, start) < habit.target) start = addDays(start, -7);
    let streak = 0;
    while (daysBetween(habit.start_date, start) >= 0 && weekCount(doneSet, start) >= habit.target) {
      streak++;
      start = addDays(start, -7);
    }
    return streak;
  }
  let day = todayKey;
  if (!doneSet.has(day)) day = addDays(day, -1);
  let streak = 0;
  while (daysBetween(habit.start_date, day) >= 0 && doneSet.has(day)) {
    streak++;
    day = addDays(day, -1);
  }
  return streak;
}

// Longest run of consecutive done days (or complete weeks) from the start date up to today.
export function longestStreak(habit, doneSet, todayKey) {
  let best = 0;
  let run = 0;
  if (habit.frequency === 'weekly') {
    for (let start = weekStart(habit.start_date); daysBetween(start, todayKey) >= 0; start = addDays(start, 7)) {
      if (weekCount(doneSet, start) >= habit.target) { run++; best = Math.max(best, run); } else run = 0;
    }
    return best;
  }
  const span = daysBetween(habit.start_date, todayKey);
  for (let i = 0; i <= span; i++) {
    if (doneSet.has(addDays(habit.start_date, i))) { run++; best = Math.max(best, run); } else run = 0;
  }
  return best;
}

export function totalDone(doneSet) {
  return doneSet.size;
}

// Done days over expected days for the given habits within `dayList`. Only daily habits are rated;
// weekly habits are shown in streaks and totals, so they do not dilute the percentage.
export function completionRate(habits, daysByHabit, dayList) {
  let expected = 0;
  let done = 0;
  for (const habit of habits) {
    if (habit.archived || habit.frequency !== 'daily') continue;
    const doneSet = daysByHabit.get(habit.id) || new Set();
    for (const day of dayList) {
      if (daysBetween(habit.start_date, day) < 0) continue;
      expected++;
      if (doneSet.has(day)) done++;
    }
  }
  return expected === 0 ? null : Math.round((done / expected) * 100);
}

// Per-day completion for the given days (null when no daily habit was active that day).
export function dailyRates(habits, daysByHabit, dayList) {
  return dayList.map((day) => completionRate(habits, daysByHabit, [day]));
}

// Best weekly completion over the last `weeks` weeks, with the Monday of that week.
export function bestWeek(habits, daysByHabit, todayKey, weeks = 8) {
  let best = null;
  for (let i = 0; i < weeks; i++) {
    const start = addDays(weekStart(todayKey), -7 * i);
    const rate = completionRate(habits, daysByHabit, lastDays(addDays(start, 6), 7));
    if (rate !== null && (best === null || rate > best.rate)) best = { rate, weekStart: start };
  }
  return best;
}

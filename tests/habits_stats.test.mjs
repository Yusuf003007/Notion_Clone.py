import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../app/web/js/habits_stats.js';

const daily = (start_date, extra = {}) => ({ id: 'h', frequency: 'daily', target: 1, start_date, archived: false, ...extra });
const set = (...days) => new Set(days);

test('weekStart returns the Monday of the week', () => {
  assert.equal(S.weekStart('2026-12-24'), '2026-12-21'); // Thursday
  assert.equal(S.weekStart('2026-12-21'), '2026-12-21'); // Monday
  assert.equal(S.weekStart('2026-12-27'), '2026-12-21'); // Sunday
});

test('currentStreak counts back from today', () => {
  const h = daily('2026-12-01');
  assert.equal(S.currentStreak(h, set('2026-12-22', '2026-12-23', '2026-12-24'), '2026-12-24'), 3);
});

test('currentStreak keeps yesterday when today is not done yet', () => {
  const h = daily('2026-12-01');
  assert.equal(S.currentStreak(h, set('2026-12-22', '2026-12-23'), '2026-12-24'), 2);
});

test('currentStreak is zero after a missed day', () => {
  const h = daily('2026-12-01');
  assert.equal(S.currentStreak(h, set('2026-12-20', '2026-12-21'), '2026-12-24'), 0);
});

test('streaks never reach before the start date', () => {
  const h = daily('2026-12-23');
  assert.equal(S.currentStreak(h, set('2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'), '2026-12-24'), 2);
});

test('longestStreak finds the best historical run', () => {
  const h = daily('2026-12-01');
  const done = set('2026-12-02', '2026-12-03', '2026-12-04', '2026-12-10', '2026-12-11');
  assert.equal(S.longestStreak(h, done, '2026-12-24'), 3);
});

test('weekly habits count complete weeks', () => {
  const h = { id: 'w', frequency: 'weekly', target: 2, start_date: '2026-12-01', archived: false };
  // Week of Dec 7 (Mon) and Dec 14 (Mon) reach the target of 2; the current week (Dec 21) has 1 so far.
  const done = set('2026-12-07', '2026-12-08', '2026-12-14', '2026-12-16', '2026-12-21');
  assert.equal(S.currentStreak(h, done, '2026-12-24'), 2);
  assert.equal(S.longestStreak(h, done, '2026-12-24'), 2);
});

test('completionRate counts only daily habits over their active days', () => {
  const habits = [daily('2026-12-22'), { ...daily('2026-12-01'), id: 'x' }];
  const byHabit = new Map([['h', set('2026-12-22', '2026-12-23')], ['x', set('2026-12-23')]]);
  const range = ['2026-12-22', '2026-12-23'];
  // habit h: 2 of 2 days; habit x (started Dec 1): 1 of 2 days.
  assert.equal(S.completionRate(habits, byHabit, range), 75);
});

test('completionRate is null with no daily habits', () => {
  assert.equal(S.completionRate([], new Map(), ['2026-12-24']), null);
});

test('bestWeek returns the strongest recent week', () => {
  const habits = [daily('2026-11-01')];
  const byHabit = new Map([['h', set('2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13')]]);
  const best = S.bestWeek(habits, byHabit, '2026-12-24', 8);
  assert.equal(best.rate, 100);
  assert.equal(best.weekStart, '2026-12-07');
});

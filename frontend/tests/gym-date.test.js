import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GYM_TIME_ZONE, gymTodayIsoDate } from '../src/utils/gymDate.js';

test('the attendance page asks for the gym day in Hargeisa time', () => {
  assert.equal(GYM_TIME_ZONE, 'Africa/Mogadishu');
  assert.equal(gymTodayIsoDate(new Date('2026-12-27T22:30:00Z')), '2026-12-28');
  assert.equal(gymTodayIsoDate(new Date('2026-12-27T20:59:59Z')), '2026-12-27');
  const page = readFileSync(new URL('../src/pages/admin/Attendance.jsx', import.meta.url), 'utf8');
  assert.match(page, /date: gymTodayIsoDate\(\)/);
  assert.doesNotMatch(page, /toISOString\(\)\.slice\(0, 10\)/);
});

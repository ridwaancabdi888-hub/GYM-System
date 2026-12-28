import assert from 'node:assert/strict';
import { after, afterEach, describe, it, mock } from 'node:test';

process.env.SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-role-key';
process.env.JWT_SECRET ||= 'test-jwt-secret';

const { supabase } = await import('../src/config/supabase.js');
const { GYM_TIME_ZONE, gymTimeOfDay, todayIsoDate, addDaysToIsoDate } = await import('../src/utils/dates.js');
const { computeMemberStatus } = await import('../src/utils/memberStatus.js');
const { computePaymentStatus } = await import('../src/utils/paymentStatus.js');
const { checkIn } = await import('../src/controllers/attendance.controller.js');

// 22:30 UTC on 27 Dec is 01:30 on 28 Dec in Hargeisa (UTC+3).
const AFTER_MIDNIGHT_IN_HARGEISA = new Date('2026-12-27T22:30:00Z');

function atTime(date) {
  mock.timers.enable({ apis: ['Date'], now: date });
}
afterEach(() => mock.timers.reset());

describe('the gym day follows Hargeisa time, not the server clock', () => {
  it('uses East Africa Time', () => {
    assert.equal(GYM_TIME_ZONE, 'Africa/Mogadishu');
    assert.equal(todayIsoDate(AFTER_MIDNIGHT_IN_HARGEISA), '2026-12-28');
    assert.equal(gymTimeOfDay(AFTER_MIDNIGHT_IN_HARGEISA), '01:30:00');
    assert.equal(todayIsoDate(new Date('2026-12-27T20:59:59Z')), '2026-12-27');
    assert.equal(gymTimeOfDay(new Date('2026-12-27T20:59:59Z')), '23:59:59');
    assert.equal(addDaysToIsoDate('2026-12-28', 30), '2027-01-27');
  });

  it('expires a membership after its last day ends in Hargeisa', () => {
    atTime(AFTER_MIDNIGHT_IN_HARGEISA);
    assert.equal(computeMemberStatus('2026-12-27', 'active'), 'expired');
    assert.equal(computeMemberStatus('2026-12-28', 'active'), 'active');
    assert.equal(computePaymentStatus(50, 0, '2026-12-28'), 'unpaid');
    assert.equal(computePaymentStatus(50, 0, '2026-12-29'), 'pending');
  });
});

describe('check-in', () => {
  let inserted;
  let dayQueried;
  const member = { id: 'm1', full_name: 'Asha Ali', member_code: 'GYM-1', status: 'active', expiry_date: '2027-06-01' };

  function query(table) {
    let action = 'select';
    let payload;
    const builder = {
      select() { return builder; },
      eq(column, value) { if (table === 'attendance' && column === 'check_in_date') dayQueried = value; return builder; },
      order() { return builder; },
      limit() { return builder; },
      insert(values) { action = 'insert'; payload = values; return builder; },
      maybeSingle() { return builder; },
      single() { return builder; },
      then(resolve, reject) {
        let result = { data: [], error: null };
        if (table === 'members') result = { data: member, error: null };
        if (action === 'insert' && table === 'attendance') { inserted = payload; result = { data: { id: 'a1', ...payload }, error: null }; }
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return builder;
  }
  const originalFrom = supabase.from;
  supabase.from = (table) => query(table);
  after(() => { supabase.from = originalFrom; });

  it('files a 01:30 visit under the new day with the local time', async () => {
    atTime(AFTER_MIDNIGHT_IN_HARGEISA);
    const status = await new Promise((resolve) => {
      const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json() { resolve(this.statusCode); return this; } };
      checkIn({ body: { memberId: 'm1' }, gymId: 'g1', auth: { id: 'staff-1' } }, res, (error) => resolve(error));
    });
    assert.ok(status === 200 || status === 201, `unexpected result: ${status}`);
    assert.equal(dayQueried, '2026-12-28', '"already checked in today" looks at the Hargeisa day');
    assert.equal(inserted.check_in_date, '2026-12-28');
    assert.equal(inserted.check_in_time, '01:30:00');
  });
});

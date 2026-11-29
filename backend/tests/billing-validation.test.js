import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

import { addDaysToIsoDate, isIsoDate } from '../src/utils/dates.js';
import {
  parseMoney,
  parseOptionalIsoDate,
  parsePagination,
  parsePositiveInteger,
  ValidationError,
} from '../src/utils/validate.js';

// The controllers import the shared Supabase client, which needs these to
// exist. No request ever leaves the process: `supabase.from` is replaced
// below with an in-memory query builder.
process.env.SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-role-key';
process.env.JWT_SECRET ||= 'test-jwt-secret';

const { supabase } = await import('../src/config/supabase.js');
const { createPayment, listPayments } = await import('../src/controllers/payments.controller.js');
const { createPlan, updatePlan } = await import('../src/controllers/plans.controller.js');
const { createSubscription } = await import('../src/controllers/subscriptions.controller.js');
const { attachPaymentStatus } = await import('../src/services/subscriptionStatus.js');

// ---------------------------------------------------------------------------
// In-memory stand-in for the subset of the supabase-js query builder these
// controllers use.
// ---------------------------------------------------------------------------
let db;
let calls;

function createQuery(table) {
  const filters = [];
  let action = 'select';
  let payload;
  let single = null;
  let range = null;
  let limit = null;

  const rows = () => db[table].filter((row) => filters.every((f) => f(row)));

  function run() {
    calls.push({ table, action, payload, range });
    if (action === 'insert') {
      const inserted = { id: `${table}-${db[table].length + 1}`, ...payload };
      db[table].push(inserted);
      return { data: inserted, error: null };
    }
    if (action === 'update') {
      const matched = rows();
      matched.forEach((row) => Object.assign(row, payload));
      return { data: single ? matched[0] || null : matched, error: null };
    }
    let result = rows();
    if (range) result = result.slice(range[0], range[1] + 1);
    if (limit !== null) result = result.slice(0, limit);
    if (single) return { data: result[0] || null, error: null, count: result.length };
    return { data: result, error: null, count: rows().length };
  }

  const builder = {
    select() { return builder; },
    insert(values) { action = 'insert'; payload = values; return builder; },
    update(values) { action = 'update'; payload = values; return builder; },
    eq(column, value) { filters.push((row) => row[column] === value); return builder; },
    in(column, values) { filters.push((row) => values.includes(row[column])); return builder; },
    gte(column, value) { filters.push((row) => row[column] >= value); return builder; },
    lte(column, value) { filters.push((row) => row[column] <= value); return builder; },
    order() { return builder; },
    limit(n) { limit = n; return builder; },
    range(from, to) { range = [from, to]; return builder; },
    maybeSingle() { single = true; return builder; },
    single() { single = true; return builder; },
    then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); },
  };
  return builder;
}

const originalFrom = supabase.from;
supabase.from = (table) => createQuery(table);
after(() => { supabase.from = originalFrom; });

beforeEach(() => {
  calls = [];
  db = {
    members: [
      { id: 'm-a', gym_id: 'gym-a', full_name: 'Farah Hassan' },
      { id: 'm-b', gym_id: 'gym-b', full_name: 'Other Gym Member' },
    ],
    subscriptions: [
      { id: 'sub-a', gym_id: 'gym-a', member_id: 'm-a', amount_due: 25, end_date: '2099-01-01', created_at: '2026-11-01' },
      { id: 'sub-b', gym_id: 'gym-b', member_id: 'm-b', amount_due: 25, end_date: '2099-01-01', created_at: '2026-11-01' },
    ],
    membership_plans: [
      { id: 'plan-a', gym_id: 'gym-a', name: 'Monthly', duration_days: 30, price: 25, status: 'active' },
    ],
    payments: [],
    activity_logs: [],
  };
});

// Calls an asyncHandler-wrapped controller and resolves with either the
// response or the error passed to next().
function call(handler, { body = {}, query = {}, params = {} } = {}) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); return this; },
    };
    const req = { body, query, params, gymId: 'gym-a', auth: { id: 'staff-1' } };
    handler(req, res, (error) => resolve({ error }));
  });
}

function assertValidationError(result, pattern) {
  assert.ok(result.error instanceof ValidationError, `expected a ValidationError, got ${result.error ?? JSON.stringify(result.body)}`);
  assert.equal(result.error.status, 400);
  assert.match(result.error.message, pattern);
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------
describe('date helpers', () => {
  it('accepts only real YYYY-MM-DD calendar dates', () => {
    assert.equal(isIsoDate('2026-11-29'), true);
    assert.equal(isIsoDate('2028-02-29'), true);
    assert.equal(isIsoDate('2026-02-29'), false);
    assert.equal(isIsoDate('2026-13-01'), false);
    assert.equal(isIsoDate('29/11/2026'), false);
    assert.equal(isIsoDate('2026-11-29T00:00:00Z'), false);
    assert.equal(isIsoDate(20261129), false);
  });

  it('adds days across month, year and leap-day boundaries', () => {
    assert.equal(addDaysToIsoDate('2026-11-29', 30), '2026-12-29');
    assert.equal(addDaysToIsoDate('2026-12-15', 30), '2027-01-14');
    assert.equal(addDaysToIsoDate('2028-02-01', 29), '2028-03-01');
    assert.equal(addDaysToIsoDate('2026-03-01', 365), '2027-03-01');
  });
});

describe('number and pagination helpers', () => {
  it('parses money from numbers and numeric strings', () => {
    assert.equal(parseMoney(25, 'price'), 25);
    assert.equal(parseMoney(' 12.50 ', 'price'), 12.5);
    assert.equal(parseMoney('0', 'price'), 0);
    assert.equal(parseMoney('0.1', 'price'), 0.1);
  });

  it('rejects money the numeric(10,2) column would refuse or round', () => {
    assert.throws(() => parseMoney('abc', 'amount'), /amount must be a number/);
    assert.throws(() => parseMoney('', 'amount'), /amount must be a number/);
    assert.throws(() => parseMoney(true, 'amount'), /amount must be a number/);
    assert.throws(() => parseMoney([5], 'amount'), /amount must be a number/);
    assert.throws(() => parseMoney('Infinity', 'amount'), /amount must be a number/);
    assert.throws(() => parseMoney(-1, 'amount'), /zero or positive/);
    assert.throws(() => parseMoney(0, 'amount', { allowZero: false }), /greater than zero/);
    assert.throws(() => parseMoney(100000000, 'amount'), /at most/);
    assert.throws(() => parseMoney('10.005', 'amount'), /2 decimal places/);
  });

  it('parses whole positive numbers within a maximum', () => {
    assert.equal(parsePositiveInteger('30', 'durationDays'), 30);
    assert.throws(() => parsePositiveInteger('0', 'durationDays'), /at least 1/);
    assert.throws(() => parsePositiveInteger('1.5', 'durationDays'), /whole number/);
    assert.throws(() => parsePositiveInteger('abc', 'durationDays'), /whole number/);
    assert.throws(() => parsePositiveInteger(4000, 'durationDays', { max: 3650 }), /at most 3650/);
  });

  it('treats blank optional dates as omitted and rejects invalid ones', () => {
    assert.equal(parseOptionalIsoDate(undefined, 'from'), undefined);
    assert.equal(parseOptionalIsoDate('', 'from'), undefined);
    assert.equal(parseOptionalIsoDate('2026-11-01', 'from'), '2026-11-01');
    assert.throws(() => parseOptionalIsoDate('yesterday', 'from'), /from must be a valid date/);
  });

  it('clamps pagination instead of building a NaN range', () => {
    assert.deepEqual(parsePagination({}), { page: 1, pageSize: 20 });
    assert.deepEqual(parsePagination({ page: '3', pageSize: '10' }), { page: 3, pageSize: 10 });
    assert.deepEqual(parsePagination({ page: 'x', pageSize: '-5' }), { page: 1, pageSize: 20 });
    assert.deepEqual(parsePagination({ page: '0', pageSize: '100000' }), { page: 1, pageSize: 100 });
  });
});

// ---------------------------------------------------------------------------
// Controllers
// ---------------------------------------------------------------------------
describe('POST /payments', () => {
  it('records a valid payment against the member\'s current subscription', async () => {
    const result = await call(createPayment, { body: { memberId: 'm-a', amount: '15.50', method: 'zaad', notes: '  first half  ' } });
    assert.equal(result.status, 201);
    assert.equal(db.payments.length, 1);
    assert.equal(db.payments[0].subscription_id, 'sub-a');
    assert.equal(db.payments[0].amount, 15.5);
    assert.equal(db.payments[0].notes, 'first half');
    assert.match(db.payments[0].payment_date, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(db.activity_logs[0].action, /Received \$15\.50 payment from Farah Hassan/);
  });

  it('refuses to credit a subscription that belongs to another gym\'s member', async () => {
    const result = await call(createPayment, { body: { memberId: 'm-a', amount: 25, method: 'cash', subscriptionId: 'sub-b' } });
    assertValidationError(result, /subscriptionId does not belong to this member/);
    assert.equal(db.payments.length, 0);
  });

  it('accepts an explicit subscription that belongs to the member', async () => {
    const result = await call(createPayment, { body: { memberId: 'm-a', amount: 25, method: 'cash', subscriptionId: 'sub-a' } });
    assert.equal(result.status, 201);
    assert.equal(db.payments[0].subscription_id, 'sub-a');
  });

  it('rejects non-numeric, zero and over-precise amounts and bad dates before writing', async () => {
    for (const [body, pattern] of [
      [{ amount: 'abc' }, /amount must be a number/],
      [{ amount: 0 }, /amount must be greater than zero/],
      [{ amount: '1.999' }, /2 decimal places/],
      [{ amount: 10, paymentDate: '2026-02-30' }, /paymentDate must be a valid date/],
    ]) {
      const result = await call(createPayment, { body: { memberId: 'm-a', method: 'cash', ...body } });
      assertValidationError(result, pattern);
    }
    assert.equal(db.payments.length, 0);
    assert.equal(db.activity_logs.length, 0);
  });
});

describe('GET /payments', () => {
  it('caps page size and rejects malformed date filters', async () => {
    const ok = await call(listPayments, { query: { page: 'oops', pageSize: '5000' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.page, 1);
    assert.equal(ok.body.pageSize, 100);
    assert.deepEqual(calls.at(-1).range, [0, 99]);

    const bad = await call(listPayments, { query: { from: 'last week' } });
    assertValidationError(bad, /from must be a valid date/);
  });
});

describe('membership plans', () => {
  it('validates new plans and trims the name', async () => {
    const created = await call(createPlan, { body: { name: '  Quarterly ', durationDays: '90', price: '60' } });
    assert.equal(created.status, 201);
    assert.deepEqual(
      { name: created.body.plan.name, duration_days: created.body.plan.duration_days, price: created.body.plan.price, status: created.body.plan.status },
      { name: 'Quarterly', duration_days: 90, price: 60, status: 'active' },
    );

    assertValidationError(await call(createPlan, { body: { name: 'X', durationDays: 'abc', price: 10 } }), /durationDays must be a whole number/);
    assertValidationError(await call(createPlan, { body: { name: 'X', durationDays: 30, price: 'free' } }), /price must be a number/);
    assertValidationError(await call(createPlan, { body: { name: 'X', durationDays: 30, price: 10, status: 'archived' } }), /status must be one of/);
  });

  it('applies the same rules when editing a plan', async () => {
    const params = { id: 'plan-a' };
    assertValidationError(await call(updatePlan, { params, body: { price: -5 } }), /price must be zero or positive/);
    assertValidationError(await call(updatePlan, { params, body: { durationDays: 0 } }), /durationDays must be a whole number of at least 1/);
    assertValidationError(await call(updatePlan, { params, body: { name: '   ' } }), /name must be non-empty text/);
    assertValidationError(await call(updatePlan, { params, body: {} }), /At least one plan field/);
    assert.equal(db.membership_plans[0].price, 25);

    const updated = await call(updatePlan, { params, body: { price: '30', durationDays: '31' } });
    assert.equal(updated.status, 200);
    assert.equal(db.membership_plans[0].price, 30);
    assert.equal(db.membership_plans[0].duration_days, 31);
  });
});

describe('POST /subscriptions', () => {
  it('computes the end date from the start date in calendar days', async () => {
    const result = await call(createSubscription, { body: { memberId: 'm-a', planId: 'plan-a', startDate: '2026-12-15' } });
    assert.equal(result.status, 201);
    assert.equal(result.body.subscription.start_date, '2026-12-15');
    assert.equal(result.body.subscription.end_date, '2027-01-14');
  });

  it('returns 400 for an invalid start date instead of crashing', async () => {
    const result = await call(createSubscription, { body: { memberId: 'm-a', planId: 'plan-a', startDate: 'next monday' } });
    assertValidationError(result, /startDate must be a valid date/);
    assert.equal(db.subscriptions.length, 2);
  });
});

describe('attachPaymentStatus', () => {
  it('ignores payments recorded against a subscription by a different member or gym', async () => {
    db.payments.push(
      { subscription_id: 'sub-a', member_id: 'm-a', gym_id: 'gym-a', amount: 10 },
      { subscription_id: 'sub-a', member_id: 'm-b', gym_id: 'gym-b', amount: 15 },
    );
    const [sub] = await attachPaymentStatus([db.subscriptions[0]]);
    assert.equal(sub.amountPaid, 10);
    assert.equal(sub.balance, 15);
    assert.equal(sub.paymentStatus, 'partially_paid');
  });
});

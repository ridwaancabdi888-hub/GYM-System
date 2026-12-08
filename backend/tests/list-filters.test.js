import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

import {
  buildIlikeSearchFilter,
  MAX_SEARCH_LENGTH,
  memberSearchFilter,
  normalizeSearchTerm,
} from '../src/utils/search.js';
import { parseOptionalUuid, ValidationError } from '../src/utils/validate.js';

// The controllers import the shared Supabase client, which needs these to
// exist. No request ever leaves the process: `supabase.from` is replaced
// below with a query builder that records every call.
process.env.SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-role-key';
process.env.JWT_SECRET ||= 'test-jwt-secret';

const { supabase } = await import('../src/config/supabase.js');
const { listMembers } = await import('../src/controllers/members.controller.js');
const { listAttendance, lookupMembers: attendanceLookup } = await import('../src/controllers/attendance.controller.js');
const { lookupMembers: paymentsLookup } = await import('../src/controllers/payments.controller.js');
const { listActivityLogs } = await import('../src/controllers/activityLogs.controller.js');

const MEMBER_ID = '6f1c2a9e-3b4d-4e5f-8a7b-9c0d1e2f3a4b';

// ---------------------------------------------------------------------------
// How PostgREST reads an `or` filter: conditions are separated by top-level
// commas, and each one is `column.operator.value`. Unquoted values may not
// contain , ( ) " or \ — that is what used to break the member search.
// ---------------------------------------------------------------------------
function parseOrFilter(filter) {
  return filter.split(',').map((condition) => {
    const match = /^([a-z_]+)\.ilike\.(.*)$/.exec(condition);
    assert.ok(match, `not a column.ilike.value condition: ${condition}`);
    assert.doesNotMatch(match[2], /[,()"\\]/, `reserved character left in ${condition}`);
    return { column: match[1], pattern: match[2] };
  });
}

// ILIKE semantics: % = any run of characters, _ = exactly one character.
function ilikeMatches(pattern, value) {
  const source = pattern
    .split('')
    .map((ch) => (ch === '%' ? '.*' : ch === '_' ? '.' : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${source}$`, 'is').test(value);
}

function memberMatches(filter, member) {
  return parseOrFilter(filter).some(({ column, pattern }) => member[column] != null && ilikeMatches(pattern, member[column]));
}

// ---------------------------------------------------------------------------
// Recording stand-in for the supabase-js query builder.
// ---------------------------------------------------------------------------
let queries;
let result;

function createQuery(table) {
  const query = { table, calls: [] };
  queries.push(query);
  const builder = new Proxy(
    {},
    {
      get(_, method) {
        if (method === 'then') {
          return (resolve, reject) => Promise.resolve(result).then(resolve, reject);
        }
        return (...args) => {
          query.calls.push([method, ...args]);
          return builder;
        };
      },
    },
  );
  return builder;
}

const callsOf = (table, method) =>
  queries.filter((q) => q.table === table).flatMap((q) => q.calls.filter(([m]) => m === method).map(([, ...args]) => args));

const originalFrom = supabase.from;
supabase.from = (table) => createQuery(table);
after(() => { supabase.from = originalFrom; });

beforeEach(() => {
  queries = [];
  result = { data: [], error: null, count: 0 };
});

function call(handler, { query = {} } = {}) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); return this; },
    };
    const req = { body: {}, query, params: {}, gymId: 'gym-a', auth: { id: 'staff-1' } };
    handler(req, res, (error) => resolve({ error }));
  });
}

function assertValidationError(outcome, pattern) {
  assert.ok(outcome.error instanceof ValidationError, `expected a ValidationError, got ${outcome.error ?? JSON.stringify(outcome.body)}`);
  assert.equal(outcome.error.status, 400);
  assert.match(outcome.error.message, pattern);
}

// ---------------------------------------------------------------------------
// Search helpers
// ---------------------------------------------------------------------------
describe('member search filter', () => {
  it('builds a contains search over name, member ID and phone', () => {
    assert.equal(
      memberSearchFilter('farah'),
      'full_name.ilike.%farah%,member_code.ilike.%farah%,phone.ilike.%farah%',
    );
  });

  it('returns null for a blank search', () => {
    assert.equal(memberSearchFilter(undefined), null);
    assert.equal(memberSearchFilter(''), null);
    assert.equal(memberSearchFilter('   '), null);
  });

  it('trims, collapses whitespace and caps the length', () => {
    assert.equal(normalizeSearchTerm('  Farah    Hassan  '), 'Farah Hassan');
    assert.equal(normalizeSearchTerm('x'.repeat(500)).length, MAX_SEARCH_LENGTH);
  });

  it('rejects a repeated search parameter instead of joining it into the filter', () => {
    assert.throws(() => memberSearchFilter(['a', 'b']), ValidationError);
    assert.throws(() => memberSearchFilter({ evil: 1 }), /search must be text/);
  });

  it('keeps reserved characters from splitting or breaking the PostgREST filter', () => {
    for (const search of ['Hassan, Farah', '(061) 555', 'a.b:c', 'say "hi"', 'back\\slash', 'x,phone.eq.1)']) {
      const conditions = parseOrFilter(memberSearchFilter(search));
      assert.deepEqual(conditions.map((c) => c.column), ['full_name', 'member_code', 'phone'], search);
    }
  });

  it('still finds the member whose data contains those characters', () => {
    const members = [
      { full_name: 'Hassan, Farah', member_code: 'M001', phone: null },
      { full_name: 'Amina Ali', member_code: 'M002', phone: '(061) 555-0101' },
      { full_name: 'Dr. Abdi', member_code: 'M003', phone: '+252611100003' },
      { full_name: 'Farah Hassan', member_code: 'M004', phone: '+252611100004' },
    ];
    const found = (search) => members.filter((m) => memberMatches(memberSearchFilter(search), m)).map((m) => m.member_code);

    assert.deepEqual(found('hassan, farah'), ['M001']);
    assert.deepEqual(found('(061)'), ['M002']);
    assert.deepEqual(found('Dr. Abdi'), ['M003']);
    assert.deepEqual(found('farah'), ['M001', 'M004']);
    assert.deepEqual(found('m004'), ['M004']);
    assert.deepEqual(found('+2526111'), ['M003', 'M004']);
  });

  it('works for any column list', () => {
    assert.equal(buildIlikeSearchFilter('a,b', ['name']), 'name.ilike.%a_b%');
  });
});

describe('optional id filters', () => {
  it('accepts a UUID and treats blank as omitted', () => {
    assert.equal(parseOptionalUuid(MEMBER_ID, 'memberId'), MEMBER_ID);
    assert.equal(parseOptionalUuid(MEMBER_ID.toUpperCase(), 'memberId'), MEMBER_ID.toUpperCase());
    assert.equal(parseOptionalUuid(undefined, 'memberId'), undefined);
    assert.equal(parseOptionalUuid('', 'memberId'), undefined);
  });

  it('rejects anything Postgres would refuse as a uuid', () => {
    assert.throws(() => parseOptionalUuid('123', 'memberId'), /memberId must be a valid id/);
    assert.throws(() => parseOptionalUuid([MEMBER_ID], 'memberId'), /memberId must be a valid id/);
  });
});

// ---------------------------------------------------------------------------
// Controllers
// ---------------------------------------------------------------------------
describe('GET /members', () => {
  it('pages with a stable order and reports page, pageSize and total', async () => {
    result = { data: [{ id: 'm1' }], error: null, count: 45 };
    const outcome = await call(listMembers, { query: { page: '3', pageSize: '20' } });

    assert.equal(outcome.status, 200);
    assert.deepEqual(outcome.body, { members: [{ id: 'm1' }], total: 45, page: 3, pageSize: 20 });
    assert.deepEqual(callsOf('members', 'range'), [[40, 59]]);
    assert.deepEqual(callsOf('members', 'order'), [['created_at', { ascending: false }], ['id', { ascending: true }]]);
  });

  it('falls back to valid paging instead of a NaN range or an unbounded page', async () => {
    await call(listMembers, { query: { page: 'abc', pageSize: '100000' } });
    assert.deepEqual(callsOf('members', 'range'), [[0, 99]]);
  });

  it('passes a search with a comma as one safe filter', async () => {
    await call(listMembers, { query: { search: 'Hassan, Farah' } });
    const [[filter]] = callsOf('members', 'or');
    assert.equal(parseOrFilter(filter).length, 3);
    assert.match(filter, /^full_name\.ilike\.%Hassan_ Farah%,/);
  });

  it('rejects an unknown status with 400 instead of a database error', async () => {
    assertValidationError(await call(listMembers, { query: { status: 'gold' } }), /status must be one of: active, expired, inactive/);
  });

  it('filters by a known status', async () => {
    await call(listMembers, { query: { status: 'expired' } });
    assert.deepEqual(callsOf('members', 'eq').filter(([column]) => column === 'status').at(-1), ['status', 'expired']);
  });
});

describe('member lookups for check-in and payments', () => {
  for (const [name, handler] of [['attendance', attendanceLookup], ['payments', paymentsLookup]]) {
    it(`${name}: escapes the search and stays limited to 10 results`, async () => {
      await call(handler, { query: { search: '(061) 555' } });
      const [[filter]] = callsOf('members', 'or');
      assert.deepEqual(parseOrFilter(filter).map((c) => c.pattern), ['%_061_ 555%', '%_061_ 555%', '%_061_ 555%']);
      assert.deepEqual(callsOf('members', 'limit'), [[10]]);
    });

    it(`${name}: skips the filter for a blank search`, async () => {
      await call(handler, { query: { search: '  ' } });
      assert.deepEqual(callsOf('members', 'or'), []);
    });
  }
});

describe('GET /attendance', () => {
  it('pages the day\'s check-ins and reports page info', async () => {
    result = { data: [], error: null, count: 61 };
    const outcome = await call(listAttendance, { query: { date: '2026-12-08', page: '2' } });

    assert.deepEqual(outcome.body, { attendance: [], total: 61, page: 2, pageSize: 30 });
    assert.deepEqual(callsOf('attendance', 'range'), [[30, 59]]);
    assert.ok(callsOf('attendance', 'eq').some(([column, value]) => column === 'check_in_date' && value === '2026-12-08'));
  });

  it('rejects an impossible date or a malformed member id with 400', async () => {
    assertValidationError(await call(listAttendance, { query: { date: '2026-02-30' } }), /date must be a valid date/);
    assertValidationError(await call(listAttendance, { query: { memberId: 'not-a-uuid' } }), /memberId must be a valid id/);
  });
});

describe('GET /activity-logs', () => {
  it('covers the whole selected day, including its last second', async () => {
    await call(listActivityLogs, { query: { date: '2026-12-31' } });
    assert.deepEqual(callsOf('activity_logs', 'gte'), [['created_at', '2026-12-31T00:00:00']]);
    assert.deepEqual(callsOf('activity_logs', 'lt'), [['created_at', '2027-01-01T00:00:00']]);
    assert.deepEqual(callsOf('activity_logs', 'lte'), []);
  });

  it('pages and reports page info', async () => {
    result = { data: [], error: null, count: 95 };
    const outcome = await call(listActivityLogs, { query: { page: '4', pageSize: '30' } });
    assert.deepEqual(outcome.body, { activityLogs: [], total: 95, page: 4, pageSize: 30 });
    assert.deepEqual(callsOf('activity_logs', 'range'), [[90, 119]]);
  });

  it('rejects bad date and user filters with 400', async () => {
    assertValidationError(await call(listActivityLogs, { query: { date: 'today' } }), /date must be a valid date/);
    assertValidationError(await call(listActivityLogs, { query: { userId: '42' } }), /userId must be a valid id/);
  });
});

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

import { ValidationError } from '../src/utils/validate.js';

// As in billing-validation.test.js: the shared Supabase client needs these,
// and `supabase.from` is replaced with an in-memory query builder below.
process.env.SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-role-key';
process.env.JWT_SECRET ||= 'test-jwt-secret';

const { supabase } = await import('../src/config/supabase.js');
const {
  createAnnouncement,
  updateAnnouncement,
  deleteAnnouncement,
  parseAnnouncementInput,
} = await import('../src/controllers/announcements.controller.js');

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

let db;
let calls;

function createQuery(table) {
  const filters = [];
  let action = 'select';
  let payload;
  let single = false;
  const rows = () => db[table].filter((row) => filters.every((f) => f(row)));

  function run() {
    calls.push({ table, action, payload });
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
    if (action === 'delete') {
      const matched = rows();
      db[table] = db[table].filter((row) => !matched.includes(row));
      return { data: matched.map((row) => ({ id: row.id })), error: null };
    }
    const result = rows();
    return { data: single ? result[0] || null : result, error: null };
  }

  const builder = {
    select() { return builder; },
    insert(values) { action = 'insert'; payload = values; return builder; },
    update(values) { action = 'update'; payload = values; return builder; },
    delete() { action = 'delete'; return builder; },
    eq(column, value) { filters.push((row) => row[column] === value); return builder; },
    order() { return builder; },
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
    announcements: [
      { id: ID_A, gym_id: 'gym-a', title: 'Closed Friday', message: 'Holiday', status: 'published', updated_at: '2026-12-01T00:00:00.000Z' },
      { id: ID_B, gym_id: 'gym-b', title: 'Other gym', message: 'Not ours', status: 'published', updated_at: '2026-12-01T00:00:00.000Z' },
    ],
    activity_logs: [],
  };
});

function call(handler, { body = {}, params = {} } = {}) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); return this; },
    };
    handler({ body, params, query: {}, gymId: 'gym-a', auth: { id: 'staff-1' } }, res, (error) => resolve({ error }));
  });
}

function assertValidationError(result, pattern) {
  assert.ok(result.error instanceof ValidationError, `expected a ValidationError, got ${result.error ?? JSON.stringify(result.body)}`);
  assert.equal(result.error.status, 400);
  assert.match(result.error.message, pattern);
}

const writes = () => calls.filter((c) => c.action !== 'select');

describe('parseAnnouncementInput', () => {
  it('trims the text, defaults new announcements to published, and keeps only editable fields', () => {
    assert.deepEqual(parseAnnouncementInput({ title: '  Gym closed Friday ', message: ' Holiday hours ', gym_id: 'gym-x', created_by: 'x' }),
      { title: 'Gym closed Friday', message: 'Holiday hours', status: 'published' });
    assert.deepEqual(parseAnnouncementInput({ status: 'draft' }, { partial: true }), { status: 'draft' });
  });

  it('refuses blank text, unknown statuses, overlong titles and empty updates', () => {
    assert.throws(() => parseAnnouncementInput({ title: '   ', message: 'x' }), /title must be non-empty text/);
    assert.throws(() => parseAnnouncementInput({ title: 'x', message: '\n\t' }), /message must be non-empty text/);
    assert.throws(() => parseAnnouncementInput({ title: 'x', message: 'y', status: 'archived' }), /status must be one of: published, draft/);
    assert.throws(() => parseAnnouncementInput({ title: 't'.repeat(201), message: 'y' }), /title must be at most 200 characters/);
    assert.throws(() => parseAnnouncementInput({}, { partial: true }), /Send at least one of/);
    assert.throws(() => parseAnnouncementInput({ title: 42, message: 'y' }), /title must be non-empty text/);
  });
});

describe('announcement endpoints', () => {
  it('creates a draft and logs it as a draft, not as published', async () => {
    const result = await call(createAnnouncement, { body: { title: ' Pool maintenance ', message: 'Next week', status: 'draft' } });
    assert.equal(result.status, 201);
    assert.equal(result.body.announcement.title, 'Pool maintenance');
    assert.equal(result.body.announcement.status, 'draft');
    assert.equal(result.body.announcement.gym_id, 'gym-a');
    assert.match(db.activity_logs[0].action, /^Saved draft announcement "Pool maintenance"$/);
  });

  it('rejects a whitespace-only title or unknown status before writing anything', async () => {
    assertValidationError(await call(createAnnouncement, { body: { title: '   ', message: 'x' } }), /title must be non-empty text/);
    assertValidationError(await call(createAnnouncement, { body: { title: 'x', message: 'y', status: 'Published' } }), /status must be one of/);
    assert.equal(writes().length, 0);
  });

  it('updates an announcement and refreshes updated_at', async () => {
    const result = await call(updateAnnouncement, { params: { id: ID_A }, body: { title: 'Closed Saturday', message: 'Holiday', status: 'published' } });
    assert.equal(result.status, 200);
    assert.equal(db.announcements[0].title, 'Closed Saturday');
    assert.notEqual(db.announcements[0].updated_at, '2026-12-01T00:00:00.000Z');
  });

  it("refuses a malformed id, an empty update and another gym's announcement", async () => {
    assertValidationError(await call(updateAnnouncement, { params: { id: 'abc' }, body: { title: 'x' } }), /id must be a valid id/);
    assertValidationError(await call(updateAnnouncement, { params: { id: ID_A }, body: {} }), /Send at least one of/);
    const other = await call(updateAnnouncement, { params: { id: ID_B }, body: { title: 'Hijack' } });
    assert.equal(other.status, 404);
    assert.equal(db.announcements[1].title, 'Other gym');
  });

  it('deleting reports not found for a missing, repeated or other-gym delete', async () => {
    assert.deepEqual(await call(deleteAnnouncement, { params: { id: ID_A } }), { status: 200, body: { success: true } });
    assert.deepEqual(await call(deleteAnnouncement, { params: { id: ID_A } }), { status: 404, body: { error: 'Announcement not found' } });
    assert.deepEqual(await call(deleteAnnouncement, { params: { id: ID_B } }), { status: 404, body: { error: 'Announcement not found' } });
    assert.equal(db.announcements.length, 1);
    assertValidationError(await call(deleteAnnouncement, { params: { id: 'not-a-uuid' } }), /id must be a valid id/);
  });
});

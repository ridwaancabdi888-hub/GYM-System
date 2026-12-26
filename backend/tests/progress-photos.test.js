import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

import { ValidationError } from '../src/utils/validate.js';

// As in billing-validation.test.js: the shared Supabase client needs these,
// and both `supabase.from` and `supabase.storage` are replaced in memory.
process.env.SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-role-key';
process.env.JWT_SECRET ||= 'test-jwt-secret';

const { supabase } = await import('../src/config/supabase.js');
const { uploadMyProgressPhoto, deleteMyProgressPhoto, PHOTO_NOTE_MAX } = await import('../src/controllers/memberSelf.controller.js');

let db;
let files;
let failures;

function createQuery(table) {
  const filters = [];
  let action = 'select';
  let payload;
  let single = false;
  const rows = () => db[table].filter((row) => filters.every((f) => f(row)));
  function run() {
    if (failures[`${table}.${action}`]) return { data: null, error: { message: `${table} ${action} failed` } };
    if (action === 'insert') {
      const inserted = { id: `photo-${db[table].length + 1}`, ...payload };
      db[table].push(inserted);
      return { data: inserted, error: null };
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
    delete() { action = 'delete'; return builder; },
    eq(column, value) { filters.push((row) => row[column] === value); return builder; },
    order() { return builder; },
    maybeSingle() { single = true; return builder; },
    single() { single = true; return builder; },
    then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); },
  };
  return builder;
}

const fakeStorage = {
  from() {
    return {
      async upload(path) {
        if (failures['storage.upload']) return { error: { message: 'upload failed' } };
        files.add(path);
        return { error: null };
      },
      async remove(paths) {
        if (failures['storage.remove']) return { error: { message: 'remove failed' } };
        paths.forEach((path) => files.delete(path));
        return { error: null };
      },
      async createSignedUrls(paths) {
        return { data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}` })), error: null };
      },
    };
  },
};

const originalFrom = supabase.from;
const originalStorage = Object.getOwnPropertyDescriptor(supabase, 'storage');
supabase.from = (table) => createQuery(table);
Object.defineProperty(supabase, 'storage', { value: fakeStorage, configurable: true, writable: true });
after(() => {
  supabase.from = originalFrom;
  if (originalStorage) Object.defineProperty(supabase, 'storage', originalStorage);
  else delete supabase.storage;
});

beforeEach(() => {
  db = { progress_photos: [] };
  files = new Set();
  failures = {};
});

const auth = { id: 'member-1', gymId: 'gym-a' };
const photoFile = { buffer: Buffer.from('jpeg'), mimetype: 'image/jpeg' };

function call(handler, { body = {}, params = {}, file } = {}) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); return this; },
    };
    handler({ body, params, file, auth }, res, (error) => resolve({ error }));
  });
}

describe('uploading a progress photo', () => {
  it('stores the file and its row, with a trimmed note', async () => {
    const result = await call(uploadMyProgressPhoto, { file: photoFile, body: { photoType: 'before', note: '  Week 1  ' } });
    assert.equal(result.status, 201);
    assert.equal(db.progress_photos.length, 1);
    assert.equal(db.progress_photos[0].note, 'Week 1');
    assert.equal(files.size, 1);
    assert.ok(files.has(db.progress_photos[0].storage_path));
  });

  it('removes the uploaded file when its row cannot be saved, so no orphaned photo is left', async () => {
    failures['progress_photos.insert'] = true;
    const result = await call(uploadMyProgressPhoto, { file: photoFile, body: { photoType: 'progress' } });
    assert.ok(result.error, 'the insert error is passed on');
    assert.equal(db.progress_photos.length, 0);
    assert.equal(files.size, 0);
  });

  it('refuses an overlong note before uploading anything', async () => {
    const result = await call(uploadMyProgressPhoto, { file: photoFile, body: { photoType: 'after', note: 'n'.repeat(PHOTO_NOTE_MAX + 1) } });
    assert.ok(result.error instanceof ValidationError);
    assert.match(result.error.message, /note must be at most 500 characters/);
    assert.equal(files.size, 0);
  });
});

describe('deleting a progress photo', () => {
  const seed = (overrides = {}) => {
    const photo = { id: 'p1', member_id: 'member-1', storage_path: 'member-1/a.jpg', ...overrides };
    db.progress_photos.push(photo);
    files.add(photo.storage_path);
    return photo;
  };

  it('removes the row and the file', async () => {
    seed();
    assert.deepEqual(await call(deleteMyProgressPhoto, { params: { id: 'p1' } }), { status: 200, body: { success: true } });
    assert.equal(db.progress_photos.length, 0);
    assert.equal(files.size, 0);
  });

  it('keeps the photo, file included, when the row delete fails', async () => {
    seed();
    failures['progress_photos.delete'] = true;
    const result = await call(deleteMyProgressPhoto, { params: { id: 'p1' } });
    assert.ok(result.error);
    assert.equal(db.progress_photos.length, 1);
    assert.ok(files.has('member-1/a.jpg'), 'the gallery entry still has its image');
  });

  it('still reports success when only the storage clean-up fails', async () => {
    seed();
    failures['storage.remove'] = true;
    assert.deepEqual(await call(deleteMyProgressPhoto, { params: { id: 'p1' } }), { status: 200, body: { success: true } });
    assert.equal(db.progress_photos.length, 0);
  });

  it("cannot delete another member's photo", async () => {
    seed({ member_id: 'member-2' });
    assert.deepEqual(await call(deleteMyProgressPhoto, { params: { id: 'p1' } }), { status: 404, body: { error: 'Photo not found' } });
    assert.equal(db.progress_photos.length, 1);
  });
});

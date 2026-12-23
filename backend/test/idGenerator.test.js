import assert from 'node:assert/strict';
import test from 'node:test';
import { createIdGenerator } from '../src/idGenerator.js';

function createCounterDatabase({
  initialValues = {},
  resultFormat = 'document',
  operationError
} = {}) {
  const counters = new Map(Object.entries(initialValues));
  const calls = [];
  const database = {
    collection(name) {
      calls.push({ type: 'collection', name });
      return {
        async findOneAndUpdate(filter, update, options) {
          calls.push({ type: 'findOneAndUpdate', filter, update, options });
          if (operationError) throw operationError;

          const sequence = (counters.get(filter._id) || 0) + update.$inc.sequence;
          counters.set(filter._id, sequence);
          const document = { _id: filter._id, sequence };
          if (resultFormat === 'metadata') {
            return { value: document, ok: 1, lastErrorObject: { updatedExisting: true } };
          }
          return document;
        }
      };
    }
  };

  return { database, calls, counters };
}

function createGenerator(database, calls = []) {
  return createIdGenerator({
    connect: async () => { calls.push('connect'); },
    getDatabase: () => {
      calls.push('getDatabase');
      return database;
    }
  });
}

test('allocates sequential IDs independently for each application collection', async () => {
  const { database, calls } = createCounterDatabase();
  const generateId = createGenerator(database);

  assert.equal(await generateId('users'), 1);
  assert.equal(await generateId('tournaments'), 1);
  assert.equal(await generateId('users'), 2);
  assert.equal(await generateId('pending_registrations'), 1);
  assert.equal(await generateId('password_reset_tokens'), 1);
  assert.equal(await generateId('admin_invitations'), 1);
  assert.equal(await generateId('tournament_assets'), 1);
  assert.equal(await generateId('registrations'), 1);
  assert.equal(await generateId('registration_documents'), 1);
  assert.equal(await generateId('parent_child_relationships'), 1);
  assert.equal(await generateId('staff_appointments'), 1);
  assert.equal(await generateId('rounds'), 1);
  assert.equal(await generateId('round_scores'), 1);
  assert.equal(await generateId('standings_snapshots'), 1);
  assert.equal(await generateId('notifications'), 1);
  assert.equal(await generateId('announcements'), 1);
  assert.equal(await generateId('queries'), 1);
  assert.equal(await generateId('audit_logs'), 1);
  assert.equal(await generateId('retention_jobs'), 1);
  assert.equal(await generateId('staff_requests'), 1);

  const operations = calls.filter((call) => call.type === 'findOneAndUpdate');
  assert.deepEqual(operations.map((call) => call.filter._id), [
    'users',
    'tournaments',
    'users',
    'pending_registrations',
    'password_reset_tokens',
    'admin_invitations',
    'tournament_assets',
    'registrations',
    'registration_documents',
    'parent_child_relationships',
    'staff_appointments',
    'rounds',
    'round_scores',
    'standings_snapshots',
    'notifications',
    'announcements',
    'queries',
    'audit_logs',
    'retention_jobs',
    'staff_requests'
  ]);
  assert.ok(calls.filter((call) => call.type === 'collection').every((call) => call.name === 'id_counters'));
  assert.ok(operations.every((call) => (
    call.update.$inc.sequence === 1 &&
    call.options.upsert === true &&
    call.options.returnDocument === 'after' &&
    call.options.includeResultMetadata === false
  )));
});

test('handles both MongoDB document and legacy ModifyResult return values', async () => {
  const directResult = createCounterDatabase();
  const generateDirectId = createGenerator(directResult.database);
  assert.equal(await generateDirectId('users'), 1);

  const metadataResult = createCounterDatabase({ resultFormat: 'metadata' });
  const generateMetadataId = createGenerator(metadataResult.database);
  assert.equal(await generateMetadataId('users'), 1);
});

test('allocates unique sequential IDs under concurrent calls', async () => {
  const { database } = createCounterDatabase();
  const generateId = createGenerator(database);

  const ids = await Promise.all(Array.from({ length: 100 }, () => generateId('tournaments')));

  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids.sort((first, second) => first - second), Array.from({ length: 100 }, (_, index) => index + 1));
});

test('rejects unsupported sequence names before connecting', async () => {
  let connectCalls = 0;
  const generateId = createIdGenerator({
    connect: async () => { connectCalls += 1; },
    getDatabase: () => ({})
  });

  await assert.rejects(generateId('unknown'), /Unsupported MongoDB ID sequence/);
  assert.equal(connectCalls, 0);
});

test('rejects invalid and unsafe counter values', async () => {
  for (const sequence of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1', null, NaN]) {
    const database = {
      collection: () => ({
        findOneAndUpdate: async () => ({ _id: 'users', sequence })
      })
    };
    const generateId = createGenerator(database);

    await assert.rejects(generateId('users'), /positive safe integer/);
  }
});

test('accepts the largest safe ID and rejects the next value', async () => {
  const { database } = createCounterDatabase({ initialValues: { users: Number.MAX_SAFE_INTEGER - 1 } });
  const generateId = createGenerator(database);

  assert.equal(await generateId('users'), Number.MAX_SAFE_INTEGER);
  await assert.rejects(generateId('users'), /positive safe integer/);
});

test('sanitizes counter operation failures', async () => {
  const { database } = createCounterDatabase({
    operationError: new Error('driver failure containing private connection data')
  });
  const generateId = createGenerator(database);

  await assert.rejects(generateId('users'), (error) => {
    assert.match(error.message, /allocation failed for sequence "users"/);
    assert.doesNotMatch(error.message, /private connection data/);
    return true;
  });
});

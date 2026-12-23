import assert from 'node:assert/strict';
import test from 'node:test';
import { createMongoInitializer } from '../src/initializeMongo.js';

const expectedIndexes = [
  ['users', { email: 1 }, { unique: true, name: 'uq_users_email' }],
  ['pending_registrations', { email: 1 }, { unique: true, name: 'uq_pending_registrations_email' }],
  ['password_reset_tokens', { tokenHash: 1 }, { unique: true, name: 'uq_reset_token_hash' }],
  ['password_reset_tokens', { userId: 1 }, { name: 'idx_reset_user' }],
  ['admin_invitations', { tokenHash: 1 }, { unique: true, name: 'uq_invitation_token_hash' }],
  ['admin_invitations', { invitedEmail: 1 }, { name: 'idx_invitation_email' }],
  ['admin_invitations', { invitedBy: 1 }, { name: 'idx_invitation_inviter' }],
  ['tournaments', { startsAt: 1 }, { name: 'idx_tournament_start' }],
  ['tournaments', { createdBy: 1 }, { name: 'idx_tournament_creator' }],
  ['tournament_assets', { tournamentId: 1, _id: 1 }, { name: 'idx_assets_tournament_order' }],
  ['registrations', { tournamentId: 1, playerId: 1 }, { unique: true, name: 'uq_registration_tournament_player' }],
  ['registrations', { tournamentId: 1, status: 1 }, { name: 'idx_registration_tournament_status' }],
  ['registrations', { playerId: 1, createdAt: -1 }, { name: 'idx_registration_player_created' }],
  ['registration_documents', { registrationId: 1, _id: 1 }, { name: 'idx_registration_documents' }],
  ['parent_child_relationships', { parentId: 1, childId: 1, status: 1 }, { name: 'uq_parent_child_active_state', unique: true, partialFilterExpression: { status: { $in: ['PENDING', 'ACTIVE'] } } }],
  ['parent_child_relationships', { parentId: 1, updatedAt: -1 }, { name: 'idx_parent_relationships' }],
  ['parent_child_relationships', { childId: 1, updatedAt: -1 }, { name: 'idx_child_relationships' }],
  ['staff_appointments', { tournamentId: 1, accountId: 1, status: 1 }, { name: 'uq_staff_active_account', unique: true, partialFilterExpression: { status: 'ACTIVE' } }],
  ['staff_appointments', { accountId: 1, status: 1, appointedAt: -1 }, { name: 'idx_staff_account_status' }],
  ['rounds', { tournamentId: 1, roundNumber: 1 }, { unique: true, name: 'uq_round_tournament_number' }],
  ['round_scores', { tournamentId: 1, participantId: 1, roundNumber: 1 }, { unique: true, name: 'uq_round_score_participant_round' }],
  ['round_scores', { tournamentId: 1, roundNumber: 1 }, { name: 'idx_round_scores_round' }],
  ['standings_snapshots', { tournamentId: 1, version: 1 }, { unique: true, name: 'uq_standings_snapshot_version' }],
  ['standings_snapshots', { tournamentId: 1, publishedAt: -1 }, { name: 'idx_standings_published' }],
  ['notifications', { recipientId: 1, isRead: 1, createdAt: -1 }, { name: 'idx_notifications_recipient_read' }],
  ['notifications', { recipientId: 1, eventKey: 1 }, { unique: true, name: 'uq_notification_recipient_event', partialFilterExpression: { eventKey: { $type: 'string' } } }],
  ['announcements', { tournamentId: 1, createdAt: -1 }, { name: 'idx_announcements_tournament' }],
  ['queries', { tournamentId: 1, playerId: 1, createdAt: -1 }, { name: 'idx_queries_tournament_player' }],
  ['audit_logs', { tournamentId: 1, timestamp: -1 }, { name: 'idx_audit_tournament_time' }],
  ['audit_logs', { tournamentId: 1, actionType: 1, timestamp: -1 }, { name: 'idx_audit_tournament_action' }],
  ['retention_jobs', { tournamentId: 1 }, { unique: true, name: 'uq_retention_tournament' }],
  ['retention_jobs', { status: 1, updatedAt: -1 }, { name: 'idx_retention_status' }],
  ['staff_requests', { tournamentId: 1, accountId: 1, kind: 1, status: 1 }, { name: 'uq_staff_request_pending', unique: true, partialFilterExpression: { status: 'PENDING' } }],
  ['staff_requests', { accountId: 1, status: 1, createdAt: -1 }, { name: 'idx_staff_requests_account' }]
];

function createDatabase({ failIndex } = {}) {
  const collections = new Set();
  const collectionCreations = [];
  const indexCreations = [];
  const roleMigrations = [];
  const destructiveCalls = [];
  const database = {
    async createCollection(name) {
      collectionCreations.push(name);
      if (collections.has(name)) {
        const error = new Error('Namespace already exists.');
        error.code = 48;
        throw error;
      }
      collections.add(name);
    },
    collection(name) {
      return {
        async createIndex(key, options) {
          indexCreations.push([name, key, options]);
          if (options.name === failIndex) {
            const error = new Error('duplicate key in registrations');
            error.code = 11000;
            error.codeName = 'DuplicateKey';
            throw error;
          }
          return options.name;
        },
        async updateMany(filter, update) {
          roleMigrations.push([name, filter, update]);
          return { matchedCount: 0, modifiedCount: 0 };
        },
        async drop() { destructiveCalls.push(`${name}.drop`); },
        async dropIndex() { destructiveCalls.push(`${name}.dropIndex`); },
        async insertOne() { destructiveCalls.push(`${name}.insertOne`); },
        async deleteOne() { destructiveCalls.push(`${name}.deleteOne`); }
      };
    },
    async dropDatabase() { destructiveCalls.push('dropDatabase'); }
  };

  return { database, collectionCreations, indexCreations, roleMigrations, destructiveCalls };
}

test('creates all application collections and the expected indexes through the manager', async () => {
  const { database, collectionCreations, indexCreations, roleMigrations } = createDatabase();
  const calls = [];
  const initializeMongo = createMongoInitializer({
    connect: async () => { calls.push('connect'); },
    getDatabase: () => {
      calls.push('getDatabase');
      return database;
    }
  });

  await initializeMongo();

  assert.deepEqual(calls, ['connect', 'getDatabase']);
  assert.deepEqual(collectionCreations, [
    'users',
    'pending_registrations',
    'password_reset_tokens',
    'admin_invitations',
    'tournaments',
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
  assert.deepEqual(indexCreations, expectedIndexes);
  assert.deepEqual(roleMigrations, [
    ['users', { role: 'CHIEF_ARBITOR' }, { $set: { role: 'CHIEF_ARBITER' } }],
    ['pending_registrations', { role: 'CHIEF_ARBITOR' }, { $set: { role: 'CHIEF_ARBITER' } }]
  ]);
});

test('treats MongoDB error code 48 as an existing collection', async () => {
  const { database, collectionCreations, indexCreations } = createDatabase();
  const createCollection = database.createCollection.bind(database);
  database.createCollection = async (name) => {
    if (name === 'users') {
      collectionCreations.push(name);
      const error = new Error('Namespace already exists.');
      error.code = 48;
      throw error;
    }
    return createCollection(name);
  };
  const initializeMongo = createMongoInitializer({
    connect: async () => {},
    getDatabase: () => database
  });

  await initializeMongo();

  assert.deepEqual(collectionCreations, [
    'users',
    'pending_registrations',
    'password_reset_tokens',
    'admin_invitations',
    'tournaments',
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
  assert.deepEqual(indexCreations, expectedIndexes);
});

test('does not ignore NamespaceExists code name with a different numeric code', async () => {
  const { database } = createDatabase();
  database.createCollection = async () => {
    const error = new Error('Unexpected collection creation failure.');
    error.code = 123;
    error.codeName = 'NamespaceExists';
    throw error;
  };
  const initializeMongo = createMongoInitializer({
    connect: async () => {},
    getDatabase: () => database
  });

  await assert.rejects(initializeMongo(), /creating collection "users"/);
});

test('propagates unrelated collection creation errors', async () => {
  const { database } = createDatabase();
  database.createCollection = async () => {
    const error = new Error('Unexpected collection creation failure.');
    error.code = 123;
    error.codeName = 'Unauthorized';
    throw error;
  };
  const initializeMongo = createMongoInitializer({
    connect: async () => {},
    getDatabase: () => database
  });

  await assert.rejects(initializeMongo(), /creating collection "users"/);
});

test('repeated initialization tolerates existing collections and reapplies indexes idempotently', async () => {
  const { database, collectionCreations, indexCreations } = createDatabase();
  const initializeMongo = createMongoInitializer({
    connect: async () => {},
    getDatabase: () => database
  });

  await initializeMongo();
  await initializeMongo();

  assert.equal(collectionCreations.length, 38);
  assert.deepEqual(collectionCreations.slice(19), collectionCreations.slice(0, 19));
  assert.equal(indexCreations.length, expectedIndexes.length * 2);
  assert.deepEqual(indexCreations.slice(expectedIndexes.length), expectedIndexes);
});

test('preserves safe index creation diagnostics and the original cause', async () => {
  const { database } = createDatabase({ failIndex: 'uq_users_email' });
  const initializeMongo = createMongoInitializer({
    connect: async () => {},
    getDatabase: () => database
  });

  await assert.rejects(initializeMongo(), (error) => {
    assert.match(error.message, /uq_users_email/);
    assert.match(error.message, /users/);
    assert.match(error.message, /duplicate key in registrations/);
    assert.match(error.message, /code=11000/);
    assert.match(error.message, /codeName=DuplicateKey/);
    assert.equal(error.cause?.code, 11000);
    assert.equal(error.cause?.codeName, 'DuplicateKey');
    return true;
  });
});

test('does not drop collections or indexes, delete records, or insert documents', async () => {
  const { database, destructiveCalls } = createDatabase();
  const initializeMongo = createMongoInitializer({
    connect: async () => {},
    getDatabase: () => database
  });

  await initializeMongo();

  assert.deepEqual(destructiveCalls, []);
});

test('does not obtain the database if manager connection fails', async () => {
  let databaseAccesses = 0;
  const initializeMongo = createMongoInitializer({
    connect: async () => { throw new Error('private connection data'); },
    getDatabase: () => {
      databaseAccesses += 1;
      return {};
    }
  });

  await assert.rejects(initializeMongo(), (error) => {
    assert.match(error.message, /Check MONGODB_URI and Atlas network access/);
    assert.doesNotMatch(error.message, /private connection data/);
    return true;
  });
  assert.equal(databaseAccesses, 0);
});

test('preserves clear MongoDB configuration errors without exposing other connection details', async () => {
  for (const message of [
    'MONGODB_URI is required to use MongoDB.',
    'MONGODB_URI is invalid. Unable to create MongoDB client.'
  ]) {
    const initializeMongo = createMongoInitializer({
      connect: async () => { throw new Error(message); },
      getDatabase: () => { throw new Error('should not access database'); }
    });
    await assert.rejects(initializeMongo(), (error) => {
      assert.equal(error.message, message);
      return true;
    });
  }

  const initializeMongo = createMongoInitializer({
    connect: async () => { throw new Error('driver detail contained private data'); },
    getDatabase: () => { throw new Error('should not access database'); }
  });
  await assert.rejects(initializeMongo(), (error) => {
    assert.match(error.message, /Check MONGODB_URI and Atlas network access/);
    assert.doesNotMatch(error.message, /private data/);
    return true;
  });
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createAccountsRepository } from '../src/repositories/accounts.js';

const collectionNames = [
  'users',
  'pending_registrations',
  'password_reset_tokens',
  'admin_invitations'
];

function matches(document, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (expected && typeof expected === 'object') {
      if ('$gt' in expected) return document[key] > expected.$gt;
      if ('$gte' in expected) return document[key] >= expected.$gte;
      if ('$lt' in expected) return document[key] < expected.$lt;
    }
    if (expected === null) return document[key] === null || document[key] === undefined;
    return document[key] === expected;
  });
}

function applyUpdate(document, update) {
  Object.assign(document, update.$set || {});
  for (const [key, increment] of Object.entries(update.$inc || {})) {
    document[key] = (document[key] || 0) + increment;
  }
}

function createFakeMongo({ seed = {}, transactionError } = {}) {
  const state = Object.fromEntries(collectionNames.map((name) => [name, [...(seed[name] || [])]]));
  const calls = { operations: [], transactions: 0, endedSessions: 0 };
  let nextId = 100;
  const database = {
    collection(name) {
      const documents = state[name];
      return {
        async findOne(filter, options) {
          calls.operations.push({ name, method: 'findOne', filter, options });
          return documents.find((document) => matches(document, filter)) || null;
        },
        async insertOne(document, options) {
          calls.operations.push({ name, method: 'insertOne', document, options });
          const duplicate = documents.some((existing) => (
            existing._id === document._id ||
            (['users', 'pending_registrations'].includes(name) && existing.email === document.email) ||
            (['password_reset_tokens', 'admin_invitations'].includes(name) && existing.tokenHash === document.tokenHash)
          ));
          if (duplicate) {
            const error = new Error('Duplicate key.');
            error.code = 11000;
            error.keyPattern = documents.some((existing) => existing.email === document.email)
              ? { email: 1 }
              : { _id: 1 };
            throw error;
          }
          documents.push(document);
          return { insertedId: document._id };
        },
        async updateOne(filter, update, options) {
          calls.operations.push({ name, method: 'updateOne', filter, update, options });
          let document = documents.find((item) => matches(item, filter));
          if (document) {
            applyUpdate(document, update);
            return { matchedCount: 1, modifiedCount: 1 };
          }
          if (!options?.upsert) return { matchedCount: 0, modifiedCount: 0 };

          document = {};
          for (const [key, value] of Object.entries(filter)) {
            if (!value || typeof value !== 'object') document[key] = value;
          }
          Object.assign(document, update.$setOnInsert || {});
          applyUpdate(document, update);
          documents.push(document);
          return { matchedCount: 0, modifiedCount: 0, upsertedId: document._id };
        },
        async updateMany(filter, update, options) {
          calls.operations.push({ name, method: 'updateMany', filter, update, options });
          const matched = documents.filter((document) => matches(document, filter));
          for (const document of matched) applyUpdate(document, update);
          return { matchedCount: matched.length, modifiedCount: matched.length };
        },
        async deleteOne(filter, options) {
          calls.operations.push({ name, method: 'deleteOne', filter, options });
          const index = documents.findIndex((document) => matches(document, filter));
          if (index < 0) return { deletedCount: 0 };
          documents.splice(index, 1);
          return { deletedCount: 1 };
        }
      };
    }
  };
  const client = {
    startSession() {
      const session = {
        async withTransaction(callback) {
          calls.transactions += 1;
          if (transactionError) throw transactionError;
          return callback(session);
        },
        async endSession() { calls.endedSessions += 1; }
      };
      return session;
    }
  };
  const repository = createAccountsRepository({
    getDatabase: () => database,
    getClient: () => client,
    allocateId: async () => nextId++,
    now: () => new Date('2026-01-02T03:04:05.000Z')
  });

  return { repository, state, calls };
}

test('upserts pending registration with a generated numeric ID and reset attempts', async () => {
  const { repository, state, calls } = createFakeMongo({
    seed: { pending_registrations: [{ _id: 7, email: 'member@example.com', verificationAttempts: 4 }] }
  });

  await repository.upsertPendingRegistration({
    name: 'Member',
    email: 'member@example.com',
    passwordHash: 'bcrypt-hash',
    role: 'PLAYER',
    verificationCodeHash: 'code-hash',
    verificationExpiresAt: new Date('2026-01-02T03:19:05.000Z'),
    lastCodeSentAt: new Date('2026-01-02T03:04:05.000Z'),
    createdAt: new Date('2026-01-02T03:04:05.000Z')
  });

  assert.equal(state.pending_registrations.length, 1);
  assert.equal(state.pending_registrations[0]._id, 7);
  assert.equal(state.pending_registrations[0].verificationAttempts, 0);
  assert.equal(calls.operations[0].update.$setOnInsert._id, 100);
  assert.equal(calls.operations[0].options.upsert, true);
});

test('verifies a pending registration inside one transaction', async () => {
  const pending = {
    _id: 8,
    name: 'Member',
    email: 'member@example.com',
    passwordHash: 'bcrypt-hash',
    role: 'PLAYER',
    verificationCodeHash: 'code-hash',
    verificationExpiresAt: new Date('2026-01-02T03:04:05.000Z'),
    verificationAttempts: 0
  };
  const { repository, state, calls } = createFakeMongo({
    seed: { pending_registrations: [pending] }
  });

  assert.equal(await repository.createVerifiedUser(pending, 'code-hash'), true);

  assert.equal(calls.transactions, 1);
  assert.equal(calls.endedSessions, 1);
  assert.equal(state.users[0]._id, 100);
  assert.equal(state.users[0].email, pending.email);
  assert.equal(state.users[0].tokenVersion, 0);
  assert.ok(state.users[0].emailVerifiedAt instanceof Date);
  assert.equal(state.pending_registrations.length, 0);
  const writes = calls.operations.filter((operation) => ['insertOne', 'deleteOne'].includes(operation.method));
  assert.strictEqual(writes[0].options.session, writes[1].options.session);
});

test('does not fall back to nontransactional verification when transactions fail', async () => {
  const pending = {
    _id: 9,
    email: 'member@example.com',
    role: 'PLAYER',
    verificationCodeHash: 'code-hash',
    verificationExpiresAt: new Date('2026-01-02T03:04:05.000Z'),
    verificationAttempts: 0
  };
  const { repository, state, calls } = createFakeMongo({
    seed: { pending_registrations: [pending] },
    transactionError: new Error('Transactions are unavailable.')
  });

  await assert.rejects(repository.createVerifiedUser(pending, 'code-hash'), /Transactions are unavailable/);
  assert.equal(calls.transactions, 1);
  assert.equal(state.users.length, 0);
  assert.equal(state.pending_registrations.length, 1);
  assert.equal(calls.operations.length, 0);
});

test('maps duplicate verified-user email errors without deleting the pending registration', async () => {
  const pending = {
    _id: 9,
    email: 'member@example.com',
    role: 'PLAYER',
    verificationCodeHash: 'code-hash',
    verificationExpiresAt: new Date('2026-01-02T03:04:05.000Z'),
    verificationAttempts: 0
  };
  const { repository, state } = createFakeMongo({
    seed: {
      users: [{ _id: 8, email: 'member@example.com' }],
      pending_registrations: [pending]
    }
  });

  await assert.rejects(repository.createVerifiedUser(pending, 'code-hash'), (error) => {
    assert.equal(error.code, 'DUPLICATE_EMAIL');
    return true;
  });
  assert.equal(state.pending_registrations.length, 1);
});

test('issues and consumes password reset tokens once within transactions', async () => {
  const user = { _id: 1, email: 'member@example.com', passwordHash: 'old-hash' };
  const previousToken = { _id: 2, userId: 1, tokenHash: 'old-token-hash', usedAt: null };
  const { repository, state, calls } = createFakeMongo({
    seed: { users: [user], password_reset_tokens: [previousToken] }
  });

  const issued = await repository.issuePasswordReset(
    user.email,
    'new-token-hash',
    new Date('2026-01-02T03:34:05.000Z')
  );
  assert.equal(issued._id, user._id);
  assert.ok(previousToken.usedAt instanceof Date);
  assert.equal(state.password_reset_tokens.length, 2);
  assert.ok(calls.transactions >= 1);

  assert.equal(await repository.isPasswordResetValid('new-token-hash'), true);
  assert.equal(await repository.consumePasswordReset('new-token-hash', 'new-password-hash'), true);
  assert.equal(await repository.consumePasswordReset('new-token-hash', 'replay-hash'), false);
  assert.equal(state.users[0].passwordHash, 'new-password-hash');
  assert.equal(state.users[0].tokenVersion, 1);
  assert.ok(state.password_reset_tokens[1].usedAt instanceof Date);
});

test('rejects expired password reset tokens without changing the user', async () => {
  const user = { _id: 14, email: 'member@example.com', passwordHash: 'old-hash' };
  const token = {
    _id: 15,
    userId: user._id,
    tokenHash: 'expired-token-hash',
    expiresAt: new Date('2026-01-02T03:04:04.000Z'),
    usedAt: null
  };
  const { repository, state } = createFakeMongo({
    seed: { users: [user], password_reset_tokens: [token] }
  });

  assert.equal(await repository.isPasswordResetValid(token.tokenHash), false);
  assert.equal(await repository.consumePasswordReset(token.tokenHash, 'replacement-hash'), false);
  assert.equal(user.passwordHash, 'old-hash');
  assert.equal(token.usedAt, null);
  assert.equal(state.password_reset_tokens.length, 1);
});

test('increments token version when changing a password', async () => {
  const { repository, state } = createFakeMongo({
    seed: { users: [{ _id: 30, passwordHash: 'old-hash', tokenVersion: 4 }] }
  });

  assert.equal(await repository.updateUserPassword(30, 'new-hash'), true);
  assert.equal(state.users[0].passwordHash, 'new-hash');
  assert.equal(state.users[0].tokenVersion, 5);
});

test('creates invitations transactionally and accepts each invitation once', async () => {
  const existing = { _id: 10, invitedEmail: 'member@example.com', tokenHash: 'old-hash', acceptedAt: null };
  const { repository, state, calls } = createFakeMongo({
    seed: {
      users: [{ _id: 1, email: 'admin@example.com', role: 'ADMIN' }, { _id: 2, email: 'member@example.com', role: 'PLAYER' }],
      admin_invitations: [existing]
    }
  });

  await repository.createInvitation({
    invitedEmail: 'member@example.com',
    invitedBy: 1,
    tokenHash: 'new-hash',
    expiresAt: new Date('2026-01-05T03:04:05.000Z')
  });
  assert.ok(existing.acceptedAt instanceof Date);
  assert.equal(state.admin_invitations.length, 2);

  assert.equal(await repository.acceptInvitation('new-hash', 'member@example.com', 2), true);
  assert.equal(state.users[1].role, 'ADMIN');
  assert.ok(state.admin_invitations[1].acceptedAt instanceof Date);
  assert.equal(await repository.acceptInvitation('new-hash', 'member@example.com', 2), false);
  assert.ok(calls.transactions >= 2);
});

test('does not accept an expired administrator invitation', async () => {
  const user = { _id: 21, email: 'member@example.com', role: 'PLAYER' };
  const invitation = {
    _id: 22,
    invitedEmail: user.email,
    tokenHash: 'expired-invitation-hash',
    expiresAt: new Date('2026-01-02T03:04:04.000Z'),
    acceptedAt: null
  };
  const { repository } = createFakeMongo({
    seed: { users: [user], admin_invitations: [invitation] }
  });

  assert.equal(
    await repository.acceptInvitation(invitation.tokenHash, user.email, user._id),
    false
  );
  assert.equal(user.role, 'PLAYER');
  assert.equal(invitation.acceptedAt, null);
});

test('organizer initialization is idempotent and preserves an existing password', async () => {
  const { repository, state } = createFakeMongo();
  let hashCalls = 0;
  const organizer = {
    email: 'organizer@example.com',
    name: 'Organizer',
    createPasswordHash: async () => {
      hashCalls += 1;
      return 'seed-password-hash';
    }
  };

  await repository.ensureOrganizer(organizer);
  await repository.ensureOrganizer(organizer);

  assert.equal(state.users.length, 1);
  assert.equal(state.users[0]._id, 100);
  assert.equal(state.users[0].role, 'ORGANIZER');
  assert.equal(state.users[0].passwordHash, 'seed-password-hash');
  assert.equal(hashCalls, 1);
});

test('does not rewrite an already initialized organizer on startup', async () => {
  const { repository, state, calls } = createFakeMongo({
    seed: {
      users: [{
        _id: 42,
        email: 'organizer@example.com',
        role: 'ORGANIZER',
        emailVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z')
      }]
    }
  });

  await repository.ensureOrganizer({
    email: 'organizer@example.com',
    name: 'Organizer',
    createPasswordHash: async () => 'must-not-be-called'
  });

  assert.equal(state.users[0].updatedAt.toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(calls.operations.filter((operation) => operation.method === 'updateOne').length, 0);
});

test('does not promote a non-organizer account during organizer initialization', async () => {
  const { repository, state, calls } = createFakeMongo({
    seed: {
      users: [{
        _id: 43,
        email: 'organizer@example.com',
        role: 'PLAYER',
        emailVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z')
      }]
    }
  });

  await repository.ensureOrganizer({
    email: 'organizer@example.com',
    name: 'Organizer',
    createPasswordHash: async () => 'must-not-be-called'
  });

  assert.equal(state.users[0].role, 'PLAYER');
  assert.equal(calls.operations.filter((operation) => operation.method === 'updateOne').length, 0);
});

test('propagates account database operation failures', async () => {
  const database = {
    collection() {
      return { findOne: async () => { throw new Error('database operation failed'); } };
    }
  };
  const repository = createAccountsRepository({ getDatabase: () => database });

  await assert.rejects(repository.findUserByEmail('member@example.com'), /database operation failed/);
});

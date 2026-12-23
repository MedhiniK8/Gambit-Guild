import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { ACCOUNT_ROLES } from '../src/auth/roles.js';
import { createIdGenerator } from '../src/idGenerator.js';
import {
  APPOINTMENT_ROLES,
  APPOINTMENT_STATUS,
  RELATIONSHIP_STATUS,
  createPhase4Repository
} from '../src/repositories/phase4.js';
import { createRegistrationsRepository } from '../src/repositories/registrations.js';
import { createPhase4Router } from '../src/routes/phase4.js';

function matchesFilter(doc, filter = {}) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return condition.some((branch) => matchesFilter(doc, branch));
    const value = doc[key];
    if (condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof Date)) {
      if ('$in' in condition) return condition.$in.includes(value);
      if ('$ne' in condition) return value !== condition.$ne;
    }
    return value === condition;
  });
}

function createInMemoryPhase4Db({
  relationships = [],
  appointments = [],
  registrations = [],
  failInsertOnCollection = null,
  failInsertWithCode = null
} = {}) {
  const store = {
    parent_child_relationships: relationships.map((doc) => ({ ...doc })),
    staff_appointments: appointments.map((doc) => ({ ...doc })),
    staff_requests: [],
    registrations: registrations.map((doc) => ({ ...doc }))
  };
  let insertAttempt = 0;

  const sortDocs = (docs, sortSpec = {}) => {
    const entries = Object.entries(sortSpec);
    return [...docs].sort((a, b) => {
      for (const [field, direction] of entries) {
        const av = a[field] instanceof Date ? a[field].getTime() : a[field];
        const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
        if (av === bv) continue;
        if (av === undefined || av === null) return 1;
        if (bv === undefined || bv === null) return -1;
        return (av < bv ? -1 : 1) * direction;
      }
      return 0;
    });
  };

  const targetStore = (options) => options?.session?._txStore || store;

  const collection = (name) => ({
    async findOne(filter, options) {
      const match = (targetStore(options)[name] || []).find((doc) => matchesFilter(doc, filter));
      return match ? { ...match } : null;
    },
    find(filter, options) {
      let result = (targetStore(options)[name] || []).filter((doc) => matchesFilter(doc, filter));
      return {
        sort(spec) {
          result = sortDocs(result, spec);
          return this;
        },
        async toArray() {
          return result.map((doc) => ({ ...doc }));
        }
      };
    },
    async insertOne(doc, options) {
      insertAttempt += 1;
      if (failInsertOnCollection && name === failInsertOnCollection) {
        const error = new Error('Simulated insert failure');
        if (failInsertWithCode !== null) error.code = failInsertWithCode;
        throw error;
      }
      const list = targetStore(options)[name];
      list.push({ ...doc });
      return { insertedId: doc._id };
    },
    async updateOne(filter, update, options) {
      const list = targetStore(options)[name];
      const index = list.findIndex((doc) => matchesFilter(doc, filter));
      if (index === -1) return { matchedCount: 0, modifiedCount: 0 };
      list[index] = { ...list[index], ...(update.$set || {}) };
      return { matchedCount: 1, modifiedCount: 1 };
    }
  });

  const client = {
    startSession() {
      return {
        _txStore: null,
        async withTransaction(fn) {
          const snapshot = {
            parent_child_relationships: store.parent_child_relationships.map((doc) => ({ ...doc })),
            staff_appointments: store.staff_appointments.map((doc) => ({ ...doc })),
            staff_requests: store.staff_requests.map((doc) => ({ ...doc })),
            registrations: store.registrations.map((doc) => ({ ...doc }))
          };
          this._txStore = snapshot;
          try {
            const result = await fn(this);
            store.parent_child_relationships = snapshot.parent_child_relationships;
            store.staff_appointments = snapshot.staff_appointments;
            store.staff_requests = snapshot.staff_requests;
            store.registrations = snapshot.registrations;
            return result;
          } finally {
            this._txStore = null;
          }
        },
        async endSession() {}
      };
    }
  };

  const database = { collection };
  let nextId = 1;
  const allocateId = async () => nextId++;

  return { store, database, client, allocateId, getInsertAttempt: () => insertAttempt };
}

function createRouteHarness({
  users = [],
  tournamentsList = [],
  initialRelationships = [],
  initialAppointments = [],
  initialRegistrations = [],
  failInsertOnCollection = null,
  failInsertWithCode = null
} = {}) {
  const db = createInMemoryPhase4Db({
    relationships: initialRelationships,
    appointments: initialAppointments,
    registrations: initialRegistrations,
    failInsertOnCollection,
    failInsertWithCode
  });
  const now = () => new Date('2026-12-23T00:00:00.000Z');
  const phase4 = createPhase4Repository({
    getDatabase: () => db.database,
    getClient: () => db.client,
    allocateId: db.allocateId,
    now
  });
  const registrations = createRegistrationsRepository({
    getDatabase: () => db.database,
    getClient: () => db.client,
    allocateId: db.allocateId,
    now
  });
  const accounts = {
    async findUserByEmail(email) {
      return users.find((user) => user.email === email) || null;
    },
    async findUserById(id) {
      const user = users.find((entry) => entry._id === id);
      return user
        ? { _id: user._id, name: user.name, email: user.email, role: user.role, emailVerifiedAt: user.emailVerifiedAt }
        : null;
    }
  };
  const tournaments = {
    async findTournamentOwner(id) {
      const t = tournamentsList.find((entry) => entry.id === id);
      return t ? { id: t.id, createdBy: t.createdBy } : null;
    },
    async getTournament(id) {
      return tournamentsList.find((entry) => entry.id === id) || null;
    }
  };
  const auth = (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const user = users.find((entry) => entry.token === token);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });
    req.user = { id: user._id, name: user.name, email: user.email, role: user.role };
    next();
  };

  const app = express();
  app.use(express.json());
  app.use('/api', createPhase4Router({ phase4, accounts, tournaments, registrations, auth }));
  app.use((error, req, res, next) => res.status(500).json({ error: 'Unexpected error.' }));

  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        store: db.store,
        phase4,
        registrations,
        async request(path, options = {}) {
          const response = await fetch(`http://127.0.0.1:${port}/api${path}`, {
            method: options.method || 'GET',
            headers: {
              'Content-Type': 'application/json',
              ...(options.token ? { Authorization: `Bearer ${options.token}` } : {})
            },
            body: options.body !== undefined ? JSON.stringify(options.body) : undefined
          });
          return { status: response.status, data: await response.json() };
        },
        close() {
          return new Promise((done, fail) => server.close((error) => error ? fail(error) : done()));
        }
      });
    });
    server.once('error', reject);
  });
}

const sampleUsers = [
  { _id: 1, name: 'Parent One', email: 'parent@example.com', role: ACCOUNT_ROLES.PARENT, token: 'parent', passwordHash: 'secret-hash' },
  { _id: 2, name: 'Parent Two', email: 'parent2@example.com', role: ACCOUNT_ROLES.PARENT, token: 'parent2', passwordHash: 'secret-hash' },
  { _id: 3, name: 'Player One', email: 'player@example.com', role: ACCOUNT_ROLES.PLAYER, token: 'player', passwordHash: 'secret-hash' },
  { _id: 4, name: 'Player Two', email: 'player2@example.com', role: ACCOUNT_ROLES.PLAYER, token: 'player2', passwordHash: 'secret-hash' },
  { _id: 5, name: 'Organizer One', email: 'org@example.com', role: ACCOUNT_ROLES.ORGANIZER, token: 'organizer', passwordHash: 'secret-hash' },
  { _id: 6, name: 'Arbiter One', email: 'arbiter@example.com', role: ACCOUNT_ROLES.ARBITER, token: 'arbiter', passwordHash: 'secret-hash' },
  { _id: 7, name: 'Chief One', email: 'chief@example.com', role: ACCOUNT_ROLES.CHIEF_ARBITER, token: 'chief', passwordHash: 'secret-hash' },
  { _id: 8, name: 'Legacy Admin', email: 'admin@example.com', role: 'ADMIN', token: 'admin', passwordHash: 'secret-hash' }
];

const sampleTournaments = [
  { id: 10, name: 'Autumn Open', venue: 'Bengaluru', startsAt: '2026-12-30T09:00:00Z', endsAt: '2026-12-31T18:00:00Z', published: true, createdBy: 5 },
  { id: 20, name: 'Winter Rapid', venue: 'Mysuru', startsAt: '2027-01-10T09:00:00Z', endsAt: null, published: true, createdBy: 5 }
];

test('idGenerator supports parent_child_relationships and staff_appointments sequences', async () => {
  const counters = new Map();
  const database = {
    collection(name) {
      assert.equal(name, 'id_counters');
      return {
        async findOneAndUpdate(filter, update) {
          const next = (counters.get(filter._id) || 0) + update.$inc.sequence;
          counters.set(filter._id, next);
          return { _id: filter._id, sequence: next };
        }
      };
    }
  };
  const generateId = createIdGenerator({
    connect: async () => {},
    getDatabase: () => database
  });

  assert.equal(await generateId('parent_child_relationships'), 1);
  assert.equal(await generateId('parent_child_relationships'), 2);
  assert.equal(await generateId('staff_appointments'), 1);
  assert.equal(await generateId('staff_appointments'), 2);
});

test('relationship lifecycle supports creation, duplicate rejection, accept, reject, and mutual revocation with history', async (t) => {
  const h = await createRouteHarness({ users: sampleUsers, tournamentsList: sampleTournaments });
  t.after(() => h.close());

  // Only PARENT may request; missing or non-PLAYER email returns 404
  assert.equal((await h.request('/parent/relationships', { method: 'POST', token: 'player', body: { email: 'player2@example.com' } })).status, 403);
  assert.equal((await h.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'missing@example.com' } })).status, 404);
  assert.equal((await h.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'org@example.com' } })).status, 404);
  assert.equal((await h.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'parent2@example.com' } })).status, 404);

  // Create PENDING link and reject duplicates
  const created = await h.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'player@example.com' } });
  assert.equal(created.status, 201);
  assert.equal(created.data.status, RELATIONSHIP_STATUS.PENDING);
  assert.equal((await h.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'player@example.com' } })).status, 409);

  // Self-linking rejected at repository layer
  const selfLink = await h.phase4.requestRelationship(3, 3);
  assert.match(selfLink.error, /itself/);

  // Wrong player cannot decide
  assert.equal((await h.request(`/player/relationships/${created.data.id}`, { method: 'PATCH', token: 'player2', body: { status: 'ACTIVE' } })).status, 404);
  // Invalid status rejected with 400
  assert.equal((await h.request(`/player/relationships/${created.data.id}`, { method: 'PATCH', token: 'player', body: { status: 'REVOKED' } })).status, 400);

  // Target player accepts
  assert.equal((await h.request(`/player/relationships/${created.data.id}`, { method: 'PATCH', token: 'player', body: { status: 'ACTIVE' } })).status, 200);
  // Already-decided link cannot be re-decided
  assert.equal((await h.request(`/player/relationships/${created.data.id}`, { method: 'PATCH', token: 'player', body: { status: 'REJECTED' } })).status, 404);
  // Active link prevents duplicate request
  assert.equal((await h.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'player@example.com' } })).status, 409);

  // Unrelated parent cannot revoke
  assert.equal((await h.request(`/parent/relationships/${created.data.id}/revoke`, { method: 'POST', token: 'parent2' })).status, 404);
  // Parent revokes; history preserved
  assert.equal((await h.request(`/parent/relationships/${created.data.id}/revoke`, { method: 'POST', token: 'parent' })).status, 200);
  assert.equal(h.store.parent_child_relationships.length, 1);
  assert.equal(h.store.parent_child_relationships[0].status, RELATIONSHIP_STATUS.REVOKED);
  assert.equal(h.store.parent_child_relationships[0].revokedBy, 1);
  // Already revoked cannot be revoked again
  assert.equal((await h.request(`/player/relationships/${created.data.id}/revoke`, { method: 'POST', token: 'player' })).status, 404);

  // New request can be created after revocation; player rejects it, then creates and revokes from player side
  const second = await h.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'player@example.com' } });
  assert.equal(second.status, 201);
  assert.equal((await h.request(`/player/relationships/${second.data.id}`, { method: 'PATCH', token: 'player', body: { status: 'REJECTED' } })).status, 200);
  assert.equal(h.store.parent_child_relationships[1].status, RELATIONSHIP_STATUS.REJECTED);

  const third = await h.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'player@example.com' } });
  assert.equal(third.status, 201);
  assert.equal((await h.request(`/player/relationships/${third.data.id}`, { method: 'PATCH', token: 'player', body: { status: 'ACTIVE' } })).status, 200);
  assert.equal((await h.request(`/player/relationships/${third.data.id}/revoke`, { method: 'POST', token: 'player' })).status, 200);
  assert.equal(h.store.parent_child_relationships[2].status, RELATIONSHIP_STATUS.REVOKED);
  assert.equal(h.store.parent_child_relationships[2].revokedBy, 3);
});

test('requestRelationship blocks PENDING/ACTIVE duplicates and allows new request after REJECTED/REVOKED history', async (t) => {
  const pendingHarness = await createRouteHarness({
    users: sampleUsers,
    tournamentsList: sampleTournaments,
    initialRelationships: [{
      _id: 1,
      parentId: 1,
      childId: 3,
      status: RELATIONSHIP_STATUS.PENDING
    }]
  });
  t.after(() => pendingHarness.close());
  assert.equal((await pendingHarness.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'player@example.com' } })).status, 409);

  const activeHarness = await createRouteHarness({
    users: sampleUsers,
    tournamentsList: sampleTournaments,
    initialRelationships: [{
      _id: 2,
      parentId: 1,
      childId: 3,
      status: RELATIONSHIP_STATUS.ACTIVE
    }]
  });
  t.after(() => activeHarness.close());
  assert.equal((await activeHarness.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'player@example.com' } })).status, 409);

  const historyHarness = await createRouteHarness({
    users: sampleUsers,
    tournamentsList: sampleTournaments,
    initialRelationships: [
      { _id: 3, parentId: 1, childId: 3, status: RELATIONSHIP_STATUS.REJECTED },
      { _id: 4, parentId: 1, childId: 3, status: RELATIONSHIP_STATUS.REVOKED }
    ]
  });
  t.after(() => historyHarness.close());
  const created = await historyHarness.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'player@example.com' } });
  assert.equal(created.status, 201);
  assert.equal(created.data.status, RELATIONSHIP_STATUS.PENDING);
  assert.equal(historyHarness.store.parent_child_relationships.length, 3);
});

test('requestRelationship maps MongoDB duplicate-key error 11000 to conflict', async (t) => {
  const h = await createRouteHarness({
    users: sampleUsers,
    tournamentsList: sampleTournaments,
    failInsertOnCollection: 'parent_child_relationships',
    failInsertWithCode: 11000
  });
  t.after(() => h.close());

  const [first, second] = await Promise.all([
    h.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'player@example.com' } }),
    h.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'player@example.com' } })
  ]);
  assert.equal(first.status, 409);
  assert.equal(second.status, 409);
});

test('parent activity endpoint requires ACTIVE link and excludes all sensitive fields', async (t) => {
  const sensitiveRegistration = {
    _id: 99,
    tournamentId: 10,
    tournamentName: 'Autumn Open',
    playerId: 3,
    status: 'VERIFIED',
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-02T10:00:00Z'),
    aadhaarNumber: '1234-5678-9012',
    senderUpiVpa: 'secret@upi',
    upiTransactionId: 'TXN-SECRET',
    refundDetails: 'ACCT-SECRET',
    amountPaid: 500,
    address: 'Private Home Address',
    mobile: '9999999999',
    dob: '2012-01-01',
    documents: [{ id: 1, kind: 'AADHAAR', name: 'aadhaar.pdf' }],
    reviewReason: 'Internal note',
    statusHistory: [{ action: 'VERIFY' }]
  };
  const h = await createRouteHarness({
    users: sampleUsers,
    tournamentsList: sampleTournaments,
    initialRegistrations: [sensitiveRegistration]
  });
  t.after(() => h.close());

  // Non-PARENT accounts denied
  for (const token of ['player', 'organizer', 'arbiter', 'chief', 'admin']) {
    assert.equal((await h.request('/parent/children/3/activity', { token })).status, 403);
  }

  // No link -> 404
  assert.equal((await h.request('/parent/children/3/activity', { token: 'parent' })).status, 404);

  // PENDING link -> 404
  const rel = await h.request('/parent/relationships', { method: 'POST', token: 'parent', body: { email: 'player@example.com' } });
  assert.equal((await h.request('/parent/children/3/activity', { token: 'parent' })).status, 404);

  // ACTIVE link -> sanitized payload only
  await h.request(`/player/relationships/${rel.data.id}`, { method: 'PATCH', token: 'player', body: { status: 'ACTIVE' } });
  const activity = await h.request('/parent/children/3/activity', { token: 'parent' });
  assert.equal(activity.status, 200);
  assert.deepEqual(activity.data, {
    activity: [{
      id: 99,
      tournamentId: 10,
      tournamentName: 'Autumn Open',
      status: 'Verified',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-02T10:00:00.000Z'
    }]
  });

  // Unrelated parent still denied
  assert.equal((await h.request('/parent/children/3/activity', { token: 'parent2' })).status, 404);

  // Revoked link -> immediately 404 again
  await h.request(`/player/relationships/${rel.data.id}/revoke`, { method: 'POST', token: 'player' });
  assert.equal((await h.request('/parent/children/3/activity', { token: 'parent' })).status, 404);
});

test('staff lookup, eligibility, creation, validation, revocation, history, and tournament scoping', async (t) => {
  const h = await createRouteHarness({ users: sampleUsers, tournamentsList: sampleTournaments });
  t.after(() => h.close());

  // Non-organizers denied lookup & management
  for (const token of ['player', 'parent', 'arbiter', 'chief', 'admin']) {
    assert.equal((await h.request('/organizer/staff/lookup?email=player@example.com', { token })).status, 403);
    assert.equal((await h.request('/organizer/tournaments/10/staff', { token })).status, 403);
  }

  // Lookup returns minimal account info only (no passwordHash or token)
  const lookup = await h.request('/organizer/staff/lookup?email=player@example.com', { token: 'organizer' });
  assert.equal(lookup.status, 200);
  assert.deepEqual(lookup.data, {
    account: { id: 3, name: 'Player One', email: 'player@example.com', role: 'PLAYER' }
  });
  assert.equal((await h.request('/organizer/staff/lookup?email=parent@example.com', { token: 'organizer' })).status, 400);
  assert.equal((await h.request('/organizer/staff/lookup?email=admin@example.com', { token: 'organizer' })).status, 400);
  assert.equal((await h.request('/organizer/staff/lookup?email=missing@example.com', { token: 'organizer' })).status, 404);
  assert.equal((await h.request('/organizer/staff/lookup?email=not-an-email', { token: 'organizer' })).status, 400);

  // Missing tournament returns 404
  assert.equal((await h.request('/organizer/tournaments/999/staff', { method: 'POST', token: 'organizer', body: { accountId: 3, role: 'ARBITER' } })).status, 404);

  // Invalid accountId (0, negative, empty, float) and invalid role return 400
  for (const badId of [0, -1, '', 'abc', 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal((await h.request('/organizer/tournaments/10/staff', { method: 'POST', token: 'organizer', body: { accountId: badId, role: 'ARBITER' } })).status, 400);
  }
  assert.equal((await h.request('/organizer/tournaments/10/staff', { method: 'POST', token: 'organizer', body: { accountId: 3, role: 'ORGANIZER' } })).status, 400);

  // Ineligible roles rejected (PARENT, ORGANIZER, ADMIN)
  for (const ineligibleId of [1, 5, 8]) {
    assert.equal((await h.request('/organizer/tournaments/10/staff', { method: 'POST', token: 'organizer', body: { accountId: ineligibleId, role: 'ARBITER' } })).status, 400);
  }

  // Valid appointments for PLAYER, ARBITER, CHIEF_ARBITER; duplicate active in same tournament rejected
  const playerAppt = await h.request('/organizer/tournaments/10/staff', { method: 'POST', token: 'organizer', body: { accountId: 3, role: 'ARBITER' } });
  assert.equal(playerAppt.status, 201);
  assert.equal((await h.request('/organizer/tournaments/10/staff', { method: 'POST', token: 'organizer', body: { accountId: 3, role: 'CHIEF_ARBITER' } })).status, 409);

  // Same account can hold a different role in another tournament
  const otherTournamentAppt = await h.request('/organizer/tournaments/20/staff', { method: 'POST', token: 'organizer', body: { accountId: 3, role: 'CHIEF_ARBITER' } });
  assert.equal(otherTournamentAppt.status, 201);

  // Official endpoint lists only active appointments enriched with tournament info
  const officialView = await h.request('/official/tournaments', { token: 'player' });
  assert.equal(officialView.status, 200);
  assert.equal(officialView.data.appointments.length, 2);
  assert.equal(officialView.data.appointments[0].tournament.name, 'Autumn Open');

  // Revoking via the wrong tournament ID must NOT succeed
  assert.equal((await h.request(`/organizer/tournaments/20/staff/${playerAppt.data.id}/revoke`, { method: 'PATCH', token: 'organizer' })).status, 404);
  assert.equal(h.store.staff_appointments.find((a) => a._id === playerAppt.data.id).status, APPOINTMENT_STATUS.ACTIVE);

  // Revoking with the matching tournament ID succeeds and retains history
  assert.equal((await h.request(`/organizer/tournaments/10/staff/${playerAppt.data.id}/revoke`, { method: 'PATCH', token: 'organizer' })).status, 200);
  assert.equal(h.store.staff_appointments.find((a) => a._id === playerAppt.data.id).status, APPOINTMENT_STATUS.REVOKED);
  assert.equal(h.store.staff_appointments.find((a) => a._id === playerAppt.data.id).revokedBy, 5);

  const list = await h.request('/organizer/tournaments/10/staff', { token: 'organizer' });
  assert.equal(list.status, 200);
  assert.equal(list.data.appointments.length, 1);
  assert.equal(list.data.appointments[0].status, APPOINTMENT_STATUS.REVOKED);
  assert.deepEqual(list.data.appointments[0].account, { id: 3, name: 'Player One', email: 'player@example.com', role: 'PLAYER' });

  // Official view excludes revoked appointment
  const afterRevoke = await h.request('/official/tournaments', { token: 'player' });
  assert.equal(afterRevoke.data.appointments.length, 1);
  assert.equal(afterRevoke.data.appointments[0].tournamentId, 20);
});

test('appoint maps MongoDB duplicate-key error 11000 to conflict', async (t) => {
  const h = await createRouteHarness({
    users: sampleUsers,
    tournamentsList: sampleTournaments,
    failInsertOnCollection: 'staff_appointments',
    failInsertWithCode: 11000
  });
  t.after(() => h.close());

  const res = await h.request('/organizer/tournaments/10/staff', { method: 'POST', token: 'organizer', body: { accountId: 3, role: 'ARBITER' } });
  assert.equal(res.status, 409);
});

test('changeAppointment replaces transactionally and rolls back on failure', async (t) => {
  const h = await createRouteHarness({ users: sampleUsers, tournamentsList: sampleTournaments });
  t.after(() => h.close());

  const first = await h.request('/organizer/tournaments/10/staff', { method: 'POST', token: 'organizer', body: { accountId: 6, role: 'ARBITER' } });
  const second = await h.request('/organizer/tournaments/10/staff', { method: 'POST', token: 'organizer', body: { accountId: 7, role: 'CHIEF_ARBITER' } });

  // Invalid role returns 400 and invalid accountId returns 400
  assert.equal((await h.request(`/organizer/tournaments/10/staff/${first.data.id}/change`, { method: 'PATCH', token: 'organizer', body: { accountId: 6, role: 'BAD_ROLE' } })).status, 400);
  assert.equal((await h.request(`/organizer/tournaments/10/staff/${first.data.id}/change`, { method: 'PATCH', token: 'organizer', body: { accountId: 0, role: 'CHIEF_ARBITER' } })).status, 400);

  // Replacing into an account that already has another active appointment in the same tournament returns 409
  assert.equal((await h.request(`/organizer/tournaments/10/staff/${first.data.id}/change`, { method: 'PATCH', token: 'organizer', body: { accountId: 7, role: 'ARBITER' } })).status, 409);
  assert.equal(h.store.staff_appointments.find((a) => a._id === first.data.id).status, APPOINTMENT_STATUS.ACTIVE);
  assert.equal(h.store.staff_appointments.find((a) => a._id === second.data.id).status, APPOINTMENT_STATUS.ACTIVE);

  // Valid replacement revokes old and creates new atomically
  const replaced = await h.request(`/organizer/tournaments/10/staff/${first.data.id}/change`, { method: 'PATCH', token: 'organizer', body: { accountId: 6, role: 'CHIEF_ARBITER' } });
  assert.equal(replaced.status, 200);
  assert.equal(h.store.staff_appointments.find((a) => a._id === first.data.id).status, APPOINTMENT_STATUS.REVOKED);
  assert.equal(h.store.staff_appointments.find((a) => a._id === replaced.data.id).status, APPOINTMENT_STATUS.ACTIVE);
  assert.equal(h.store.staff_appointments.find((a) => a._id === replaced.data.id).role, APPOINTMENT_ROLES.CHIEF_ARBITER);

  // Rollback when replacement insert fails inside transaction
  const failingDb = createRouteHarness({
    users: sampleUsers,
    tournamentsList: sampleTournaments,
    initialAppointments: [{
      _id: 50,
      tournamentId: 10,
      accountId: 6,
      role: APPOINTMENT_ROLES.ARBITER,
      status: APPOINTMENT_STATUS.ACTIVE,
      appointedBy: 5,
      appointedAt: new Date('2026-12-20T00:00:00Z'),
      revokedBy: null,
      revokedAt: null
    }],
    failInsertOnCollection: 'staff_appointments'
  });
  const fh = await failingDb;
  t.after(() => fh.close());

  const failed = await fh.request('/organizer/tournaments/10/staff/50/change', { method: 'PATCH', token: 'organizer', body: { accountId: 6, role: 'CHIEF_ARBITER' } });
  assert.equal(failed.status, 500);
  assert.equal(fh.store.staff_appointments.length, 1);
  assert.equal(fh.store.staff_appointments[0].status, APPOINTMENT_STATUS.ACTIVE);
});

test('assertOfficialMayScoreParticipant enforces active appointment, role, participant existence, and self-scoring prevention', async (t) => {
  const h = await createRouteHarness({
    users: sampleUsers,
    tournamentsList: sampleTournaments,
    initialAppointments: [
      { _id: 1, tournamentId: 10, accountId: 3, role: APPOINTMENT_ROLES.ARBITER, status: APPOINTMENT_STATUS.ACTIVE },
      { _id: 2, tournamentId: 10, accountId: 7, role: APPOINTMENT_ROLES.CHIEF_ARBITER, status: APPOINTMENT_STATUS.ACTIVE },
      { _id: 3, tournamentId: 10, accountId: 6, role: APPOINTMENT_ROLES.ARBITER, status: APPOINTMENT_STATUS.REVOKED }
    ],
    initialRegistrations: [
      { _id: 101, tournamentId: 10, playerId: 3, status: 'VERIFIED' },
      { _id: 102, tournamentId: 10, playerId: 4, status: 'VERIFIED' },
      { _id: 103, tournamentId: 10, playerId: 9, status: 'PENDING_VERIFICATION' }
    ]
  });
  t.after(() => h.close());

  // Unsupported role rejected
  assert.equal((await h.phase4.assertOfficialMayScoreParticipant({ tournamentId: 10, accountId: 7, participantId: 4, role: 'ORGANIZER', registrations: h.registrations })).error, 'Unsupported appointment role.');

  // Revoked or unappointed official denied
  assert.equal((await h.phase4.assertOfficialMayScoreParticipant({ tournamentId: 10, accountId: 6, participantId: 4, registrations: h.registrations })).error, 'Active tournament staff appointment required.');
  assert.equal((await h.phase4.assertOfficialMayScoreParticipant({ tournamentId: 20, accountId: 3, participantId: 4, registrations: h.registrations })).error, 'Active tournament staff appointment required.');

  // Arbiter cannot satisfy Chief Arbiter requirement
  assert.equal((await h.phase4.assertOfficialMayScoreParticipant({ tournamentId: 10, accountId: 3, participantId: 4, role: APPOINTMENT_ROLES.CHIEF_ARBITER, registrations: h.registrations })).error, 'Active tournament staff appointment required.');

  // Self-scoring denied
  assert.equal((await h.phase4.assertOfficialMayScoreParticipant({ tournamentId: 10, accountId: 3, participantId: 3, registrations: h.registrations })).error, 'An official cannot score their own participation.');

  // Unverified / missing participant denied
  assert.equal((await h.phase4.assertOfficialMayScoreParticipant({ tournamentId: 10, accountId: 3, participantId: 9, registrations: h.registrations })).error, 'Participant not found.');

  // Valid Arbiter and Chief Arbiter scoring allowed
  assert.deepEqual(await h.phase4.assertOfficialMayScoreParticipant({ tournamentId: 10, accountId: 3, participantId: 4, registrations: h.registrations }), { ok: true });
  assert.deepEqual(await h.phase4.assertOfficialMayScoreParticipant({ tournamentId: 10, accountId: 7, participantId: 4, role: APPOINTMENT_ROLES.CHIEF_ARBITER, registrations: h.registrations }), { ok: true });
});

test('staff applications and invitations create appointments transactionally with strict Organizer authorization', async (t) => {
  const h = await createRouteHarness({ users: sampleUsers, tournamentsList: sampleTournaments });
  t.after(() => h.close());

  // Parent cannot apply; Player can apply for ARBITER
  assert.equal((await h.request('/tournaments/10/staff-applications', { method: 'POST', token: 'parent', body: { role: 'ARBITER' } })).status, 403);
  const appRes = await h.request('/tournaments/10/staff-applications', { method: 'POST', token: 'player', body: { role: 'ARBITER' } });
  assert.equal(appRes.status, 201);

  // Chief Arbiter cannot approve staff applications or send invitations
  assert.equal((await h.request(`/organizer/tournaments/10/staff-applications/${appRes.data.id}`, { method: 'PATCH', token: 'chief', body: { decision: 'ACCEPTED' } })).status, 403);
  assert.equal((await h.request('/organizer/tournaments/10/staff-invitations', { method: 'POST', token: 'chief', body: { email: 'arbiter@example.com', role: 'ARBITER' } })).status, 403);

  // Organizer approves application -> ACTIVE appointment created
  const approved = await h.request(`/organizer/tournaments/10/staff-applications/${appRes.data.id}`, { method: 'PATCH', token: 'organizer', body: { decision: 'ACCEPTED' } });
  assert.equal(approved.status, 200);
  assert.equal(h.store.staff_appointments.length, 1);
  assert.equal(h.store.staff_appointments[0].source, 'APPLICATION');

  // Organizer invites another eligible user; invitee sees & accepts
  const inv = await h.request('/organizer/tournaments/10/staff-invitations', { method: 'POST', token: 'organizer', body: { email: 'chief@example.com', role: 'CHIEF_ARBITER' } });
  assert.equal(inv.status, 201);
  const myReqs = await h.request('/official/staff-requests', { token: 'chief' });
  assert.equal(myReqs.data.invitations.length, 1);
  const accepted = await h.request(`/official/staff-invitations/${inv.data.id}`, { method: 'PATCH', token: 'chief', body: { decision: 'ACCEPTED' } });
  assert.equal(accepted.status, 200);
  assert.equal(h.store.staff_appointments.length, 2);
  assert.equal(h.store.staff_appointments[1].source, 'INVITATION');
});

test('FR-19A: revoking a staff appointment notifies the affected official once with tournament context', async (t) => {
  const sent = [];
  const h = await createRouteHarness({ users: sampleUsers, tournamentsList: sampleTournaments });
  // Mount a router wired with notifications on the same store to test notification emission
  const { createPhase4Router } = await import('../src/routes/phase4.js');
  const notifications = {
    async createNotification(doc) {
      if (sent.some((n) => n.eventKey && n.eventKey === doc.eventKey)) return { duplicate: true };
      sent.push(doc);
      return { id: sent.length };
    }
  };
  const routerApp = express();
  routerApp.use(express.json());
  routerApp.use('/api', createPhase4Router({
    phase4: h.phase4,
    accounts: { findUserById: async (id) => sampleUsers.find((u) => u._id === id) || null },
    tournaments: { findTournamentOwner: async (id) => sampleTournaments.find((x) => x.id === id) || null },
    registrations: {},
    auth: (req, res, next) => { req.user = { id: 5, name: 'Org', role: ACCOUNT_ROLES.ORGANIZER }; next(); },
    notifications
  }));
  const srv = await new Promise((resolve) => { const s = routerApp.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => Promise.all([h.close(), new Promise((done) => srv.close(done))]));

  const appointRes = await fetch(`http://127.0.0.1:${srv.address().port}/api/organizer/tournaments/10/staff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId: 4, role: APPOINTMENT_ROLES.ARBITER })
  });
  assert.equal(appointRes.status, 201);
  const { id: apptId } = await appointRes.json();

  const revokeRes = await fetch(`http://127.0.0.1:${srv.address().port}/api/organizer/tournaments/10/staff/${apptId}/revoke`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  });
  assert.equal(revokeRes.status, 200);
  const revokeNotif = sent.find((n) => n.type === 'STAFF_APPOINTMENT_REVOKED');
  assert.ok(revokeNotif);
  assert.equal(revokeNotif.recipientId, 4);
  assert.equal(revokeNotif.relatedEntityType, 'tournament');
  assert.equal(revokeNotif.relatedEntityId, 10);
});

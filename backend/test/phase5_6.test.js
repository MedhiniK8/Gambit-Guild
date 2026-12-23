import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { ACCOUNT_ROLES } from '../src/auth/roles.js';
import { APPOINTMENT_ROLES, APPOINTMENT_STATUS, RELATIONSHIP_STATUS, createPhase4Repository } from '../src/repositories/phase4.js';
import { REGISTRATION_STATUS, createRegistrationsRepository } from '../src/repositories/registrations.js';
import { createAuditLogsRepository } from '../src/repositories/auditLogs.js';
import { createNotificationsRepository } from '../src/repositories/notifications.js';
import { createCommunicationsRepository } from '../src/repositories/communications.js';
import { STANDINGS_STATUS, createScoringRepository } from '../src/repositories/scoring.js';
import { RETENTION_STATUS, addOneMonth, createRetentionRepository } from '../src/repositories/retention.js';
import { createRetentionScheduler } from '../src/retentionScheduler.js';
import { createPhase56Router } from '../src/routes/phase5_6.js';

function matchesFilter(doc, filter = {}) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return condition.some((b) => matchesFilter(doc, b));
    const value = doc[key];
    if (condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof Date)) {
      if ('$in' in condition) return condition.$in.includes(value);
      if ('$ne' in condition) return value !== condition.$ne;
    }
    return value === condition;
  });
}

function createMemoryDb(seed = {}) {
  const store = {
    tournaments: (seed.tournaments || []).map((d) => ({ ...d })),
    registrations: (seed.registrations || []).map((d) => ({ ...d })),
    registration_documents: (seed.registration_documents || []).map((d) => ({ ...d })),
    parent_child_relationships: (seed.parent_child_relationships || []).map((d) => ({ ...d })),
    staff_appointments: (seed.staff_appointments || []).map((d) => ({ ...d })),
    rounds: [],
    round_scores: [],
    standings_snapshots: [],
    notifications: [],
    announcements: [],
    queries: [],
    audit_logs: [],
    retention_jobs: []
  };
  let failDeleteOnce = Boolean(seed.failDeleteOnce);
  let nextId = 100;
  const allocateId = async () => nextId++;

  const sortDocs = (docs, spec = {}) => {
    const entries = Object.entries(spec);
    return [...docs].sort((a, b) => {
      for (const [k, dir] of entries) {
        const av = a[k] instanceof Date ? a[k].getTime() : a[k];
        const bv = b[k] instanceof Date ? b[k].getTime() : b[k];
        if (av === bv) continue;
        return (av < bv ? -1 : 1) * dir;
      }
      return 0;
    });
  };

  const db = {
    collection: (name) => ({
      async findOne(filter) {
        const hit = (store[name] || []).find((d) => matchesFilter(d, filter));
        return hit ? structuredClone(hit) : null;
      },
      find(filter) {
        let res = (store[name] || []).filter((d) => matchesFilter(d, filter));
        return {
          sort(spec) { res = sortDocs(res, spec); return this; },
          limit(n) { res = res.slice(0, n); return this; },
          async toArray() { return res.map((d) => structuredClone(d)); }
        };
      },
      async countDocuments(filter) {
        return (store[name] || []).filter((d) => matchesFilter(d, filter)).length;
      },
      async insertOne(doc) {
        store[name].push(structuredClone(doc));
        return { insertedId: doc._id };
      },
      async updateOne(filter, update) {
        const idx = (store[name] || []).findIndex((d) => matchesFilter(d, filter));
        if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
        const curr = structuredClone(store[name][idx]);
        if (update.$set) Object.assign(curr, update.$set);
        if (update.$inc) {
          for (const [k, v] of Object.entries(update.$inc)) curr[k] = (curr[k] || 0) + v;
        }
        if (update.$push) {
          for (const [k, v] of Object.entries(update.$push)) curr[k] = [...(curr[k] || []), v];
        }
        store[name][idx] = curr;
        return { matchedCount: 1, modifiedCount: 1 };
      },
      async updateMany(filter, update) {
        let count = 0;
        store[name] = (store[name] || []).map((doc) => {
          if (!matchesFilter(doc, filter)) return doc;
          count += 1;
          return { ...doc, ...(update.$set || {}) };
        });
        return { matchedCount: count, modifiedCount: count };
      },
      async deleteMany(filter) {
        if (name === 'registration_documents' && failDeleteOnce) {
          failDeleteOnce = false;
          throw new Error('Simulated storage failure');
        }
        const before = store[name].length;
        store[name] = store[name].filter((d) => !matchesFilter(d, filter));
        return { deletedCount: before - store[name].length };
      }
    })
  };

  const client = {
    startSession: () => ({
      async withTransaction(fn) { return fn({}); },
      async endSession() {}
    })
  };

  return { store, db, client, allocateId };
}

function buildHarness(seed = {}, nowDate = new Date('2026-12-23T00:00:00Z')) {
  let currentNow = nowDate;
  const now = () => currentNow;
  const mem = createMemoryDb(seed);
  const phase4 = createPhase4Repository({ getDatabase: () => mem.db, getClient: () => mem.client, allocateId: mem.allocateId, now });
  const registrations = createRegistrationsRepository({ getDatabase: () => mem.db, getClient: () => mem.client, allocateId: mem.allocateId, now });
  const auditLogs = createAuditLogsRepository({ getDatabase: () => mem.db, allocateId: mem.allocateId, now });
  const notifications = createNotificationsRepository({ getDatabase: () => mem.db, allocateId: mem.allocateId, now });
  const communications = createCommunicationsRepository({ getDatabase: () => mem.db, allocateId: mem.allocateId, now });
  const scoring = createScoringRepository({ getDatabase: () => mem.db, getClient: () => mem.client, allocateId: mem.allocateId, now });
  const retention = createRetentionRepository({ getDatabase: () => mem.db, allocateId: mem.allocateId, now, auditLogs });

  const users = [
    { _id: 1, name: 'Organizer', role: ACCOUNT_ROLES.ORGANIZER, token: 'organizer' },
    { _id: 2, name: 'Chief', role: ACCOUNT_ROLES.CHIEF_ARBITER, token: 'chief' },
    { _id: 3, name: 'Arbiter', role: ACCOUNT_ROLES.ARBITER, token: 'arbiter' },
    { _id: 4, name: 'Player One', role: ACCOUNT_ROLES.PLAYER, token: 'player1' },
    { _id: 5, name: 'Player Two', role: ACCOUNT_ROLES.PLAYER, token: 'player2' },
    { _id: 6, name: 'Parent One', role: ACCOUNT_ROLES.PARENT, token: 'parent1' },
    { _id: 7, name: 'Rejected Player', role: ACCOUNT_ROLES.PLAYER, token: 'rejected' }
  ];
  const accounts = {
    async findUserById(id) { return users.find((u) => u._id === id) || null; },
    async listOrganizerIds() { return [1]; }
  };
  const tournaments = {
    async getTournament(id) { return mem.store.tournaments.find((t) => t._id === id) || null; },
    async findTournamentOwner(id) { const t = mem.store.tournaments.find((x) => x._id === id); return t ? { id: t._id, createdBy: 1 } : null; }
  };
  const auth = (req, res, next) => {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    const user = users.find((u) => u.token === token);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });
    req.user = { id: user._id, name: user.name, role: user.role };
    next();
  };

  const app = express();
  app.use(express.json());
  app.use('/api', createPhase56Router({ scoring, notifications, communications, auditLogs, retention, tournaments, registrations, phase4, accounts, auth }));
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve({
      store: mem.store,
      setNow: (d) => { currentNow = d; },
      registrations,
      async req(path, { method = 'GET', token, body } = {}) {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
          method,
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined
        });
        return { status: res.status, data: await res.json() };
      },
      close: () => new Promise((done) => server.close(done))
    }));
  });
}

const baseSeed = () => ({
  tournaments: [{ _id: 10, name: 'Grand Open', published: true, totalRounds: 2, roundsLocked: false, startsAt: new Date('2026-12-01T09:00:00Z'), endsAt: new Date('2026-12-02T18:00:00Z') }],
  registrations: [
    { _id: 11, tournamentId: 10, tournamentName: 'Grand Open', playerId: 4, fullName: 'Player One', ageCategory: 'U14', status: REGISTRATION_STATUS.VERIFIED },
    { _id: 12, tournamentId: 10, tournamentName: 'Grand Open', playerId: 5, fullName: 'Player Two', ageCategory: 'U14', status: REGISTRATION_STATUS.VERIFIED },
    { _id: 13, tournamentId: 10, tournamentName: 'Grand Open', playerId: 7, fullName: 'Rejected Player', ageCategory: 'U14', status: REGISTRATION_STATUS.REJECTED }
  ],
  parent_child_relationships: [
    { _id: 21, parentId: 6, childId: 4, status: RELATIONSHIP_STATUS.ACTIVE }
  ],
  staff_appointments: [
    { _id: 31, tournamentId: 10, accountId: 2, role: APPOINTMENT_ROLES.CHIEF_ARBITER, status: APPOINTMENT_STATUS.ACTIVE },
    { _id: 32, tournamentId: 10, accountId: 3, role: APPOINTMENT_ROLES.ARBITER, status: APPOINTMENT_STATUS.ACTIVE }
  ]
});

test('Phase 5 & 6: rounds, scoring, tie-breaks, immutable publication, and parent/player views', async (t) => {
  const h = await buildHarness(baseSeed());
  t.after(() => h.close());

  // Arbiter cannot open round; Chief Arbiter opens Round 1 -> locks totalRounds
  assert.equal((await h.req('/tournaments/10/rounds/1/open', { method: 'POST', token: 'arbiter' })).status, 403);
  const openR1 = await h.req('/tournaments/10/rounds/1/open', { method: 'POST', token: 'chief' });
  assert.equal(openR1.status, 200);
  assert.equal(h.store.tournaments[0].roundsLocked, true);

  // Arbiter enters valid scores for Round 1; invalid score rejected
  assert.equal((await h.req('/tournaments/10/rounds/1/scores', { method: 'PUT', token: 'arbiter', body: { participantId: 4, score: 2 } })).status, 400);
  assert.equal((await h.req('/tournaments/10/rounds/1/scores', { method: 'PUT', token: 'arbiter', body: { participantId: 4, score: 1 } })).status, 200);
  assert.equal((await h.req('/tournaments/10/rounds/1/scores', { method: 'PUT', token: 'arbiter', body: { participantId: 5, score: 1 } })).status, 200);

  // Finalize R1, open R2, enter tied scores (both 1.5 total), finalize R2 -> PENDING_FINAL_REVIEW
  assert.equal((await h.req('/tournaments/10/rounds/1/finalize', { method: 'POST', token: 'chief' })).status, 200);
  assert.equal((await h.req('/tournaments/10/rounds/2/open', { method: 'POST', token: 'organizer' })).status, 200);
  assert.equal((await h.req('/tournaments/10/rounds/2/scores', { method: 'PUT', token: 'arbiter', body: { participantId: 4, score: 0.5 } })).status, 200);
  assert.equal((await h.req('/tournaments/10/rounds/2/scores', { method: 'PUT', token: 'arbiter', body: { participantId: 5, score: 0.5 } })).status, 200);

  // Before final round finalized, publication is rejected
  assert.equal((await h.req('/tournaments/10/publish-standings', { method: 'POST', token: 'chief', body: {} })).status, 400);

  const finR2 = await h.req('/tournaments/10/rounds/2/finalize', { method: 'POST', token: 'chief' });
  assert.equal(finR2.status, 200);
  assert.equal(h.store.tournaments[0].standingsStatus, STANDINGS_STATUS.PENDING_FINAL_REVIEW);

  // Live standings detect tie
  const live = await h.req('/tournaments/10/standings?ageCategory=U14');
  assert.equal(live.status, 200);
  assert.equal(live.data.standings.length, 2);
  assert.equal(live.data.standings[0].isTied, true);
  assert.equal(live.data.standings[0].totalPoints, 1.5);

  // Arbiter cannot adjust tie-breaks or publish; Chief Arbiter can
  assert.equal((await h.req('/tournaments/10/tie-breaks', { method: 'PUT', token: 'arbiter', body: { rankings: [{ participantId: 5, manualFinalRank: 1 }, { participantId: 4, manualFinalRank: 2 }], reason: 'Tie-break' } })).status, 403);
  assert.equal((await h.req('/tournaments/10/publish-standings', { method: 'POST', token: 'arbiter', body: {} })).status, 403);

  const tieRes = await h.req('/tournaments/10/tie-breaks', {
    method: 'PUT',
    token: 'chief',
    body: { rankings: [{ participantId: 5, manualFinalRank: 1 }, { participantId: 4, manualFinalRank: 2 }], reason: 'Manual tie-break decision' }
  });
  assert.equal(tieRes.status, 200);

  // Points & round scores unaltered after tie-break
  const liveAfterTie = await h.req('/tournaments/10/standings');
  assert.equal(liveAfterTie.data.standings[0].participantId, 5);
  assert.equal(liveAfterTie.data.standings[0].totalPoints, 1.5);

  // Publish final standings v1; duplicate without republish rejected (409)
  const pub1 = await h.req('/tournaments/10/publish-standings', { method: 'POST', token: 'chief', body: {} });
  assert.equal(pub1.status, 201);
  assert.equal(pub1.data.snapshot.version, 1);
  assert.equal((await h.req('/tournaments/10/publish-standings', { method: 'POST', token: 'organizer', body: {} })).status, 409);

  // Subsequent score correction by Organizer does not mutate v1 snapshot
  assert.equal((await h.req('/tournaments/10/rounds/2/scores', { method: 'PUT', token: 'organizer', body: { participantId: 4, score: 1, reason: 'Result sheet correction' } })).status, 200);
  const pubGet = await h.req('/tournaments/10/standings/published');
  assert.equal(pubGet.data.snapshot.standings.find((s) => s.participantId === 4).totalPoints, 1.5);

  // Parent views linked child's published result
  const parentPub = await h.req('/parent/children/4/tournaments/10/published', { token: 'parent1' });
  assert.equal(parentPub.status, 200);
  assert.equal(parentPub.data.childStanding.participantId, 4);
});

test('Phase 6: notifications isolation, parent targeting, rejected exclusion, announcements, queries, and audit logs', async (t) => {
  const h = await buildHarness(baseSeed());
  t.after(() => h.close());

  // Only Organizer can create announcements
  assert.equal((await h.req('/tournaments/10/announcements', { method: 'POST', token: 'chief', body: { title: 'Hi', body: 'Test' } })).status, 403);
  const ann = await h.req('/tournaments/10/announcements', { method: 'POST', token: 'organizer', body: { title: 'Schedule', body: 'Round 1 at 9 AM' } });
  assert.equal(ann.status, 201);

  // Verified player & active parent receive notifications; rejected player does NOT
  const p1Notifs = await h.req('/notifications', { token: 'player1' });
  const parentNotifs = await h.req('/notifications', { token: 'parent1' });
  const rejNotifs = await h.req('/notifications', { token: 'rejected' });
  assert.equal(p1Notifs.data.unreadCount, 1);
  assert.equal(parentNotifs.data.unreadCount, 1);
  assert.equal(rejNotifs.data.unreadCount, 0);

  // Cross-user notification markRead denied (404)
  const notifId = p1Notifs.data.notifications[0]._id;
  assert.equal((await h.req(`/notifications/${notifId}/read`, { method: 'PATCH', token: 'player2' })).status, 404);
  assert.equal((await h.req(`/notifications/${notifId}/read`, { method: 'PATCH', token: 'player1' })).status, 200);
  assert.equal((await h.req('/notifications/read-all', { method: 'POST', token: 'parent1' })).status, 200);
  assert.equal((await h.req('/notifications', { token: 'parent1' })).data.unreadCount, 0);

  // Ask Queries: Player submits, isolated from other player, Organizer replies
  const q = await h.req('/tournaments/10/queries', { method: 'POST', token: 'player1', body: { subject: 'Parking', message: 'Is parking available?' } });
  assert.equal(q.status, 201);
  assert.equal((await h.req('/tournaments/10/queries', { token: 'player2' })).data.queries.length, 0);
  assert.equal((await h.req(`/tournaments/10/queries/${q.data.query._id}/reply`, { method: 'POST', token: 'organizer', body: { reply: 'Yes, Gate 2.' } })).status, 200);

  // Audit logs: Organizer & Chief Arbiter allowed; Arbiter/Player/Parent denied (403)
  assert.equal((await h.req('/tournaments/10/audit-logs', { token: 'organizer' })).status, 200);
  assert.equal((await h.req('/tournaments/10/audit-logs', { token: 'chief' })).status, 200);
  assert.equal((await h.req('/tournaments/10/audit-logs', { token: 'arbiter' })).status, 403);
  assert.equal((await h.req('/tournaments/10/audit-logs', { token: 'player1' })).status, 403);
  assert.equal((await h.req('/tournaments/10/audit-logs', { token: 'parent1' })).status, 403);
});

test('Phase 6: 1-month document retention eligibility, failure retry, idempotency, and record preservation', async (t) => {
  const seed = {
    ...baseSeed(),
    tournaments: [
      { _id: 10, name: 'Old Event', published: true, startsAt: new Date('2026-10-01T09:00:00Z'), endsAt: new Date('2026-10-02T18:00:00Z') },
      { _id: 20, name: 'Recent Event', published: true, startsAt: new Date('2026-12-10T09:00:00Z'), endsAt: new Date('2026-12-11T18:00:00Z') }
    ],
    registration_documents: [
      { _id: 501, registrationId: 11, tournamentId: 10, kind: 'AADHAAR', content: Buffer.from('secret') },
      { _id: 502, registrationId: 99, tournamentId: 20, kind: 'AADHAAR', content: Buffer.from('recent') }
    ],
    failDeleteOnce: true
  };
  const h = await buildHarness(seed, new Date('2026-12-23T00:00:00Z'));
  t.after(() => h.close());

  // First run hits simulated failure -> job marked FAILED
  const firstRun = await h.req('/organizer/retention/run', { method: 'POST', token: 'organizer', body: { tournamentId: 10 } });
  assert.equal(firstRun.status, 200);
  assert.equal(h.store.retention_jobs[0].status, RETENTION_STATUS.FAILED);
  assert.equal(h.store.registration_documents.length, 2);

  // Retry succeeds -> deletes tournament 10 docs only, preserves tournament 20 docs & registration records
  const retryRun = await h.req('/organizer/retention/run', { method: 'POST', token: 'organizer', body: { tournamentId: 10 } });
  assert.equal(retryRun.status, 200);
  assert.equal(h.store.retention_jobs[0].status, RETENTION_STATUS.COMPLETED);
  assert.equal(h.store.registration_documents.length, 1);
  assert.equal(h.store.registration_documents[0].tournamentId, 20);
  assert.equal(h.store.registrations.length, 3);
  assert.ok(h.store.registrations.find((r) => r._id === 11).documentsPurgedAt);

  // Idempotent repeat run -> skipped as already_completed
  const repeat = await h.req('/organizer/retention/run', { method: 'POST', token: 'organizer' });
  assert.equal(repeat.data.results[0].skipped, true);
  assert.equal(repeat.data.results[0].reason, 'already_completed');
  // Completion audit log recorded without sensitive content
  assert.ok(h.store.audit_logs.some((l) => l.actionType === 'DOCUMENT_RETENTION_COMPLETED' && l.tournamentId === 10));
});

test('Phase 6: automatic retention scheduler, month-end/leap-year dates, and stale lock recovery', async () => {
  // Month-end and leap-year arithmetic
  assert.equal(addOneMonth(new Date('2024-01-31T00:00:00Z')).toISOString().slice(0, 10), '2024-02-29');
  assert.equal(addOneMonth(new Date('2025-01-31T00:00:00Z')).toISOString().slice(0, 10), '2025-02-28');

  // Stale RUNNING job recovered after restart by scheduler
  const mem = createMemoryDb({
    tournaments: [{ _id: 10, name: 'Stale Event', startsAt: new Date('2026-10-01T00:00:00Z'), endsAt: new Date('2026-10-02T00:00:00Z') }],
    registration_documents: [{ _id: 700, registrationId: 11, tournamentId: 10, kind: 'AADHAAR', content: Buffer.from('abc') }]
  });
  mem.store.retention_jobs.push({
    _id: 90,
    tournamentId: 10,
    status: RETENTION_STATUS.RUNNING,
    attempts: 1,
    lockedAt: new Date('2026-12-22T00:00:00Z')
  });
  const now = () => new Date('2026-12-23T00:00:00Z');
  const auditLogs = createAuditLogsRepository({ getDatabase: () => mem.db, allocateId: mem.allocateId, now });
  const retention = createRetentionRepository({ getDatabase: () => mem.db, allocateId: mem.allocateId, now, auditLogs });
  const scheduler = createRetentionScheduler({ retention, intervalMs: 60_000 });
  scheduler.start();
  await new Promise((r) => setTimeout(r, 20));
  scheduler.stop();
  assert.equal(mem.store.retention_jobs[0].status, RETENTION_STATUS.COMPLETED);
  assert.equal(mem.store.registration_documents.length, 0);
});

test('FR-10 & FR-19B: withdrawal, disqualification, history preservation, duplicate protection, and withdrawal notifications', async (t) => {
  const seed = baseSeed();
  seed.registrations[0].fullName = 'Player One';
  seed.registrations.push({ _id: 14, tournamentId: 10, tournamentName: 'Grand Open', playerId: 5, fullName: 'Player Two', ageCategory: 'U14', status: REGISTRATION_STATUS.PENDING });
  const h = await buildHarness(seed);
  t.after(() => h.close());

  // Open Round 1 and record a score for Player One (#4), then Player One withdraws
  assert.equal((await h.req('/tournaments/10/rounds/1/open', { method: 'POST', token: 'organizer' })).status, 200);
  assert.equal((await h.req('/tournaments/10/rounds/1/scores', { method: 'PUT', token: 'arbiter', body: { participantId: 4, score: 1 } })).status, 200);

  // Unauthorized withdrawal checks (Parent 403, other player 404, non-verified 409)
  assert.equal((await h.req('/my/registrations/11/withdraw', { method: 'POST', token: 'parent1', body: {} })).status, 403);
  assert.equal((await h.req('/my/registrations/11/withdraw', { method: 'POST', token: 'player2', body: {} })).status, 404);
  assert.equal((await h.req('/my/registrations/14/withdraw', { method: 'POST', token: 'player2', body: {} })).status, 409);

  // Valid withdrawal -> WITHDRAWN, historical score & registration preserved, Organizer notified once, audit logged
  const w1 = await h.req('/my/registrations/11/withdraw', { method: 'POST', token: 'player1', body: { reason: 'Personal scheduling' } });
  assert.equal(w1.status, 200);
  assert.equal(w1.data.status, REGISTRATION_STATUS.WITHDRAWN);
  assert.equal(h.store.registrations.find((r) => r._id === 11).status, REGISTRATION_STATUS.WITHDRAWN);
  assert.equal(h.store.round_scores.length, 1);
  assert.ok(h.store.audit_logs.some((l) => l.actionType === 'PARTICIPANT_WITHDRAWN' && l.targetEntity.id === 11));
  const orgWithdrawNotifs = h.store.notifications.filter((n) => n.recipientId === 1 && n.type === 'PARTICIPANT_WITHDRAWN');
  assert.equal(orgWithdrawNotifs.length, 1);

  // Duplicate retry returns 409 and creates zero duplicate notifications
  assert.equal((await h.req('/my/registrations/11/withdraw', { method: 'POST', token: 'player1', body: {} })).status, 409);
  assert.equal(h.store.notifications.filter((n) => n.recipientId === 1 && n.type === 'PARTICIPANT_WITHDRAWN').length, 1);

  // Disqualification authorization, validation, and preservation
  assert.equal((await h.req('/organizer/registrations/12/disqualify', { method: 'PATCH', token: 'chief', body: { reason: 'Rule breach' } })).status, 403);
  assert.equal((await h.req('/organizer/registrations/12/disqualify', { method: 'PATCH', token: 'organizer', body: { reason: 'no' } })).status, 400);
  const dq = await h.req('/organizer/registrations/12/disqualify', { method: 'PATCH', token: 'organizer', body: { reason: 'Repeated time violation' } });
  assert.equal(dq.status, 200);
  assert.ok(h.store.audit_logs.some((l) => l.actionType === 'PARTICIPANT_DISQUALIFIED' && l.targetEntity.id === 12));
  assert.ok(h.store.notifications.some((n) => n.recipientId === 5 && n.type === 'PARTICIPANT_DISQUALIFIED'));

  // Player registration listing includes lifecycle tournament metadata
  const list = await h.registrations.listForPlayer(4);
  assert.equal(list[0].tournamentCancelled, false);
  assert.ok(list[0].tournamentStartsAt);
});

test('FR-10B: withdrawal persists safely even if organizer notification delivery throws', async (t) => {
  const mem = createMemoryDb(baseSeed());
  const registrations = createRegistrationsRepository({ getDatabase: () => mem.db, getClient: () => mem.client, allocateId: mem.allocateId });
  const failingNotifications = { async notifyMany() { throw new Error('notification store down'); } };
  const app = express();
  app.use(express.json());
  app.use('/api', createPhase56Router({
    scoring: createScoringRepository({ getDatabase: () => mem.db, getClient: () => mem.client, allocateId: mem.allocateId }),
    notifications: failingNotifications,
    communications: createCommunicationsRepository({ getDatabase: () => mem.db, allocateId: mem.allocateId }),
    auditLogs: createAuditLogsRepository({ getDatabase: () => mem.db, allocateId: mem.allocateId }),
    retention: createRetentionRepository({ getDatabase: () => mem.db, allocateId: mem.allocateId }),
    tournaments: { async getTournament() { return mem.store.tournaments[0]; }, async findTournamentOwner() { return { id: 10, createdBy: 1 }; } },
    registrations,
    phase4: createPhase4Repository({ getDatabase: () => mem.db, getClient: () => mem.client, allocateId: mem.allocateId }),
    accounts: { async listOrganizerIds() { return [1]; } },
    auth: (req, res, next) => { req.user = { id: 4, name: 'Player One', role: ACCOUNT_ROLES.PLAYER }; next(); }
  }));
  const srv = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise((done) => srv.close(done)));

  const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/my/registrations/11/withdraw`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  });
  assert.equal(res.status, 200);
  assert.equal(mem.store.registrations[0].status, REGISTRATION_STATUS.WITHDRAWN);
});

test('FR-12, FR-15, FR-16: Parent live monitoring endpoint, tournament-specific allowedScores, and backend self-scoring rejection', async (t) => {
  const seed = baseSeed();
  seed.tournaments[0].allowedScores = [0, 1, 2];
  // Player One (#4) is also appointed as Arbiter alongside Player Two (#5)
  seed.staff_appointments.push({ _id: 33, tournamentId: 10, accountId: 4, role: APPOINTMENT_ROLES.ARBITER, status: APPOINTMENT_STATUS.ACTIVE });
  // Rejected child (#7) linked to Parent (#6) should not receive announcements in monitoring
  seed.parent_child_relationships.push({ _id: 22, parentId: 6, childId: 7, status: RELATIONSHIP_STATUS.ACTIVE });
  // Sensitive fields on registration 11 to prove exclusion
  seed.registrations[0].senderUpiVpa = 'secret@upi';
  seed.registrations[0].documents = [{ id: 99, kind: 'AADHAAR', name: 'aadhaar.pdf' }];

  const h = await buildHarness(seed);
  t.after(() => h.close());

  assert.equal((await h.req('/tournaments/10/rounds/1/open', { method: 'POST', token: 'chief' })).status, 200);
  // FR-16: custom allowedScores [0, 1, 2] rejects 0.5 and accepts 2
  assert.equal((await h.req('/tournaments/10/rounds/1/scores', { method: 'PUT', token: 'arbiter', body: { participantId: 4, score: 0.5 } })).status, 400);
  assert.equal((await h.req('/tournaments/10/rounds/1/scores', { method: 'PUT', token: 'arbiter', body: { participantId: 4, score: 2 } })).status, 200);

  // FR-15: appointed official (#4 = player1) cannot score own participation
  assert.equal((await h.req('/tournaments/10/rounds/1/scores', { method: 'PUT', token: 'player1', body: { participantId: 4, score: 1 } })).status, 403);
  assert.equal((await h.req('/tournaments/10/rounds/1/scores', { method: 'PUT', token: 'player1', body: { participantId: 5, score: 1 } })).status, 200);

  // Organizer posts announcement
  assert.equal((await h.req('/tournaments/10/announcements', { method: 'POST', token: 'organizer', body: { title: 'Round 2 Time', body: 'Starts at 14:00' } })).status, 201);

  // FR-12: Parent accesses live monitoring for verified linked child #4 (no sensitive fields)
  const mon = await h.req('/parent/children/4/tournaments/10/monitoring', { token: 'parent1' });
  assert.equal(mon.status, 200);
  assert.equal(mon.data.childLiveStanding.totalPoints, 2);
  assert.equal(mon.data.announcements.length, 1);
  assert.equal(mon.data.liveStandings.length, 2);
  assert.equal(JSON.stringify(mon.data).includes('secret@upi'), false);
  assert.equal(JSON.stringify(mon.data).includes('aadhaar.pdf'), false);

  // Unlinked child #5 denied (404); non-Parent denied (403); rejected child #7 sees zero announcements
  assert.equal((await h.req('/parent/children/5/tournaments/10/monitoring', { token: 'parent1' })).status, 404);
  assert.equal((await h.req('/parent/children/4/tournaments/10/monitoring', { token: 'player1' })).status, 403);
  const rejMon = await h.req('/parent/children/7/tournaments/10/monitoring', { token: 'parent1' });
  assert.equal(rejMon.status, 200);
  assert.equal(rejMon.data.announcements.length, 0);
});

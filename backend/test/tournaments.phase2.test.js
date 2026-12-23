import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createTournamentRouter } from '../src/routes/tournaments.js';
import { validateTournamentInput } from '../src/tournamentValidation.js';

function harness() {
  const state = { published: false, updates: [], assetsReplaced: false };
  const tournaments = {
    async listTournaments() { return state.published ? [{ id: 1, name: 'Open' }] : []; },
    async listAllTournaments() { return [{ id: 1, name: 'Open', createdBy: 7, published: state.published }, { id: 2, name: 'Second', createdBy: 8, published: true }]; },
    async findTournamentOwner(id) { return id === 1 ? { id: 1, createdBy: 7 } : null; },
    async getTournament(id, options = {}) { return id === 1 && (!options.publicOnly || state.published) ? { id: 1, name: 'Open', roundsLocked: false, assets: [] } : null; },
    async updateTournament(id, update) { if (id !== 1) return false; state.updates.push(update); return true; },
    async publishTournament(id) { if (id !== 1) return false; state.published = true; return true; },
    async replaceTournamentAssets(id) { if (id !== 1) return false; state.assetsReplaced = true; return true; },
    async getAsset() { return null; },
    async createTournament() { return 2; }
  };
  const auth = (req, res, next) => {
    const token = req.headers.authorization;
    if (token === 'Bearer organizer') req.user = { id: 7, role: 'ORGANIZER' };
    else if (token === 'Bearer other') req.user = { id: 8, role: 'ORGANIZER' };
    else if (token === 'Bearer player') req.user = { id: 9, role: 'PLAYER' };
    else if (token === 'Bearer parent') req.user = { id: 10, role: 'PARENT' };
    else if (token === 'Bearer arbiter') req.user = { id: 11, role: 'ARBITER' };
    else if (token === 'Bearer chief') req.user = { id: 12, role: 'CHIEF_ARBITER' };
    else if (token === 'Bearer admin') req.user = { id: 13, role: 'ADMIN' };
    else return res.status(401).json({ error: 'Authentication required.' });
    next();
  };
  const app = express(); app.use(express.json()); app.use('/api', createTournamentRouter({ tournaments, auth }));
  app.use((error, req, res, next) => res.status(500).json({ error: error.message }));
  return new Promise((resolve) => { const server = app.listen(0, '127.0.0.1', () => resolve({ state, async request(path, options = {}) { const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) }, body: options.body ? JSON.stringify(options.body) : undefined }); return { status: response.status, data: await response.json() }; }, close: () => new Promise((done) => server.close(done)) })); });
}

test('Phase 2 validation accepts configuration and rejects invalid dates/rounds', () => {
  const valid = validateTournamentInput({ name: 'Open', venue: 'Hall', associations: 'Association', startsAt: '2026-04-01T10:00:00Z', endsAt: '2026-04-01T18:00:00Z', totalRounds: '5', format: 'SWISS' });
  assert.equal(valid.error, undefined); assert.equal(valid.values.totalRounds, 5);
  assert.match(validateTournamentInput({ name: 'Open', venue: 'Hall', associations: 'A', startsAt: 'not-a-date' }).error, /startsAt/);
  assert.match(validateTournamentInput({ name: 'Open', venue: 'Hall', associations: 'A', startsAt: '2026-04-01T10:00:00Z', totalRounds: '0' }).error, /totalRounds/);
});

test('Phase 2 management is global to Organizers and preserves creator history', async (t) => {
  const h = await harness(); t.after(() => h.close());
  const all = await h.request('/organizer/tournaments', { token: 'organizer' });
  assert.equal(all.status, 200); assert.equal(all.data.tournaments.length, 2);
  assert.equal((await h.request('/organizer/tournaments/1', { token: 'other' })).status, 200);
  assert.equal((await h.request('/organizer/tournaments/1', { method: 'PATCH', token: 'other', body: { name: 'Updated' } })).status, 200);
  assert.equal((await h.request('/organizer/tournaments/1', { method: 'PATCH', token: 'organizer', body: { createdBy: 8 } })).status, 400);
  const pdf = Buffer.from('%PDF-1.4\n%%EOF').toString('base64');
  assert.equal((await h.request('/organizer/tournaments/1/assets', { method: 'PUT', token: 'other', body: { attachments: [{ kind: 'BROCHURE', name: 'new.pdf', mimeType: 'application/pdf', data: pdf }] } })).status, 200);
  assert.equal(h.state.assetsReplaced, true);
  assert.equal((await h.request('/tournaments', {})).data.tournaments.length, 0);
  assert.equal((await h.request('/organizer/tournaments/1/publish', { method: 'POST', token: 'other', body: {} })).status, 200);
  assert.equal((await h.request('/tournaments', {})).data.tournaments.length, 1);
});

test('only Organizers can use every management operation', async (t) => {
  for (const token of ['player', 'parent', 'arbiter', 'chief', 'admin']) {
    const h = await harness(); t.after(() => h.close());
    for (const [path, method, body] of [['/organizer/tournaments', 'GET'], ['/organizer/tournaments/1', 'GET'], ['/organizer/tournaments/1', 'PATCH', { name: 'Nope' }], ['/organizer/tournaments/1/publish', 'POST', {}], ['/organizer/tournaments/1/unpublish', 'POST', {}], ['/organizer/tournaments/1/cancel', 'POST', { reason: 'Weather cancellation' }], ['/organizer/tournaments/1/assets', 'PUT', { attachments: [] }]]) {
      assert.equal((await h.request(path, { token, method, body })).status, 403, `${token} ${method} ${path}`);
    }
  }
});

test('FR-05, FR-16, FR-20: tournament unpublish, cancellation notifications, allowedScores lock, and asset audit log', async (t) => {
  const store = {
    tournament: {
      id: 1,
      name: 'KLE Open',
      published: true,
      roundsLocked: false,
      cancelled: false,
      standingsStatus: 'LIVE',
      assets: [{ id: 10, kind: 'BROCHURE', name: 'old.pdf', mimeType: 'application/pdf' }]
    },
    auditLogs: [],
    notifications: []
  };
  const tournaments = {
    async listTournaments() { return store.tournament.published ? [store.tournament] : []; },
    async listAllTournaments() { return [store.tournament]; },
    async findTournamentOwner(id) { return id === 1 ? { id: 1, createdBy: 7 } : null; },
    async getTournament(id, options = {}) {
      if (id !== 1) return null;
      if (options.publicOnly && !store.tournament.published) return null;
      return { ...store.tournament };
    },
    async updateTournament(id, updates) { if (id !== 1) return false; Object.assign(store.tournament, updates); return true; },
    async publishTournament(id) { if (id !== 1) return false; store.tournament.published = true; return true; },
    async unpublishTournament(id) { if (id !== 1) return false; store.tournament.published = false; return true; },
    async cancelTournament(id, actorId, reason) {
      if (id !== 1 || store.tournament.cancelled) return false;
      store.tournament.cancelled = true;
      store.tournament.cancelledBy = actorId;
      store.tournament.cancellationReason = reason;
      return true;
    },
    async replaceTournamentAssets(id, files) {
      if (id !== 1) return false;
      store.tournament.assets = files.map((f, i) => ({ id: 20 + i, kind: f.kind, name: f.name, mimeType: f.mimeType }));
      return true;
    },
    async getAsset() { return null; },
    async createTournament() { return 2; }
  };
  const auditLogs = { async append(entry) { store.auditLogs.push(entry); return store.auditLogs.length; } };
  const notifications = {
    async notifyMany(ids, builder) {
      for (const recipientId of ids) {
        const payload = typeof builder === 'function' ? builder(recipientId) : builder;
        store.notifications.push({ ...payload, recipientId });
      }
    }
  };
  const registrations = { async listEligiblePlayerIdsForTournament() { return [21, 22]; } };
  const phase4 = {
    async listActiveStaffForTournament() { return [{ accountId: 31 }]; },
    async listActiveParentIdsForChild(pid) { return pid === 21 ? [41] : []; }
  };
  const auth = (req, res, next) => { req.user = { id: 7, role: 'ORGANIZER' }; next(); };
  const app = express();
  app.use(express.json());
  app.use('/api', createTournamentRouter({ tournaments, auth, auditLogs, notifications, registrations, phase4 }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((done) => server.close(done)));
  const req = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return { status: res.status, data: await res.json() };
  };

  // FR-20: asset replacement logs metadata without raw file bytes
  const pdf = Buffer.from('%PDF-1.4\n%%EOF').toString('base64');
  const assetRes = await fetch(`http://127.0.0.1:${server.address().port}/api/organizer/tournaments/1/assets`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ attachments: [{ kind: 'BROCHURE', name: 'updated.pdf', mimeType: 'application/pdf', data: pdf }] })
  });
  assert.equal(assetRes.status, 200);
  const assetAudit = store.auditLogs.find((l) => l.actionType === 'TOURNAMENT_ASSETS_UPDATED');
  assert.ok(assetAudit);
  assert.equal(assetAudit.newValue.assets[0].name, 'updated.pdf');
  assert.equal(assetAudit.newValue.assets[0].content, undefined);

  // FR-16 validation in validateTournamentInput & roundsLocked protection
  assert.deepEqual(validateTournamentInput({ name: 'X', venue: 'Y', associations: 'Z', startsAt: '2026-04-01T10:00:00Z', allowedScores: '0, 1, 2' }).values.allowedScores, [0, 1, 2]);
  assert.match(validateTournamentInput({ name: 'X', venue: 'Y', associations: 'Z', startsAt: '2026-04-01T10:00:00Z', allowedScores: '1' }).error, /at least 2/);

  // FR-05B: Unpublish allowed before R1 open, then publish works again, then blocked once roundsLocked
  assert.equal((await req('/organizer/tournaments/1/unpublish', {})).status, 200);
  assert.equal(store.tournament.published, false);
  assert.ok(store.auditLogs.some((l) => l.actionType === 'TOURNAMENT_UNPUBLISHED'));
  assert.equal((await req('/organizer/tournaments/1/publish', {})).status, 200);
  store.tournament.roundsLocked = true;
  assert.equal((await req('/organizer/tournaments/1/unpublish', {})).status, 409);

  // FR-16: allowedScores blocked once roundsLocked
  const patchScores = await fetch(`http://127.0.0.1:${server.address().port}/api/organizer/tournaments/1`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ allowedScores: [0, 1, 3] })
  });
  assert.equal(patchScores.status, 409);

  // FR-05A: Cancel requires notice, notifies players/parents/staff, creates audit log, blocks duplicate & publish
  assert.equal((await req('/organizer/tournaments/1/cancel', { reason: 'no' })).status, 400);
  assert.equal((await req('/organizer/tournaments/1/cancel', { reason: 'Cancelled due to venue flood; refunds processed in 5 days.' })).status, 200);
  assert.equal(store.tournament.cancelled, true);
  assert.ok(store.auditLogs.some((l) => l.actionType === 'TOURNAMENT_CANCELLED'));
  assert.deepEqual(store.notifications.map((n) => n.recipientId).sort((a, b) => a - b), [21, 22, 31, 41]);
  assert.equal((await req('/organizer/tournaments/1/cancel', { reason: 'Duplicate cancel' })).status, 409);
  assert.equal((await req('/organizer/tournaments/1/publish', {})).status, 409);
});

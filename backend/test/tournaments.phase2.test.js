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
    for (const [path, method, body] of [['/organizer/tournaments', 'GET'], ['/organizer/tournaments/1', 'GET'], ['/organizer/tournaments/1', 'PATCH', { name: 'Nope' }], ['/organizer/tournaments/1/publish', 'POST', {}], ['/organizer/tournaments/1/assets', 'PUT', { attachments: [] }]]) {
      assert.equal((await h.request(path, { token, method, body })).status, 403, `${token} ${method} ${path}`);
    }
  }
});

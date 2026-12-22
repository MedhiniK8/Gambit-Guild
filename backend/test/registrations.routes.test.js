import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createRegistrationRouter } from '../src/routes/registrations.js';
import { DuplicateRegistrationError } from '../src/repositories/registrations.js';

const identity = Buffer.from('%PDF-1.4\n%%EOF').toString('base64');
const body = () => ({ fullName: 'Player One', dob: '2010-01-01', address: 'Chess Street', mobile: '9876543210', amountPaid: '100', upiTransactionId: 'upi-123', documents: [{ kind: 'AADHAAR', name: 'id.pdf', mimeType: 'application/pdf', data: identity }, { kind: 'PAYMENT_SCREENSHOT', name: 'payment.pdf', mimeType: 'application/pdf', data: identity }] });

function harness({ duplicate = false, rejected = false, tournamentOverrides = {}, activeCount = 0 } = {}) {
  const state = { registrations: rejected ? [{ id: 10, tournamentId: 1, playerId: 7, status: 'REJECTED', values: { fullName: 'Player One' } }] : [], payment: null, approved: false, rejected, nextId: rejected ? 11 : 10 };
  const tournament = { id: 1, published: true, startsAt: '2099-04-01T10:00:00Z', registrationOpensAt: null, registrationClosesAt: '2099-03-31T10:00:00Z', maxParticipants: 10, entryFee: 100, ageCategories: [], sections: [], ...tournamentOverrides };
  const registrations = {
    async countActive() { return activeCount; },
    async createRegistration(input) { if (duplicate) throw new DuplicateRegistrationError(); const id = state.nextId++; state.registrations.push({ id, ...input }); return id; },
    async listForPlayer(playerId) { return state.registrations.filter((item) => item.playerId === playerId).map((item) => ({ id: item.id, tournamentId: item.tournamentId, status: 'PENDING', paymentStatus: 'PENDING', fullName: item.values.fullName })); },
    async findForPlayer(id, playerId) { const item = state.registrations.find((entry) => entry.id === id && entry.playerId === playerId); return item ? { id, tournamentId: 1, status: item.status || 'PENDING', paymentStatus: 'PENDING', fullName: item.values.fullName, reviewReason: item.status === 'REJECTED' ? 'Incorrect details' : null } : null; },
    async getForPlayerEdit(id, playerId) { const item = state.registrations.find((entry) => entry.id === id && entry.playerId === playerId); return item ? { id, tournamentId: 1, status: item.status || 'PENDING', paymentStatus: 'PENDING', fullName: item.values.fullName, reviewReason: item.status === 'REJECTED' ? 'Incorrect details' : null } : null; },
    async listForOrganizer() { return [{ id: 10, tournamentId: 1, status: state.approved ? 'APPROVED' : 'PENDING', paymentStatus: state.payment || 'PENDING', fullName: 'Player One' }]; },
    async getOrganizerRegistration(id) { return id === 10 ? { id, tournamentId: 1, status: state.approved ? 'APPROVED' : 'PENDING', paymentStatus: state.payment || 'PENDING', fullName: 'Player One', documents: [{ id: 20, name: 'id.pdf' }] } : null; },
    async getDocument(registrationId, documentId) { return registrationId === 10 && documentId === 20 ? { name: 'id.pdf', mimeType: 'application/pdf', content: Buffer.from('%PDF-1.4') } : null; },
    async updatePayment(id, organizerId, status) { if (id !== 10) return { missing: true }; state.payment = status; return { ok: true }; },
    async approve(id) { if (id !== 10) return { missing: true }; if (state.payment !== 'VERIFIED') return { error: 'Payment must be verified before approval.' }; state.approved = true; return { ok: true }; },
    async reject(id, organizerId, reason) { if (!reason) return { error: 'A rejection reason is required.' }; state.rejected = true; return { ok: true }; },
    async listParticipants() { return state.approved ? [{ registrationId: 10, fullName: 'Player One' }] : []; }
  };
  const tournaments = { async getTournament(id) { return id === 1 ? tournament : null; }, async findTournamentOwner(id) { return id === 1 ? { id, createdBy: 99 } : null; } };
  const auth = (req, res, next) => { const token = req.headers.authorization; const users = { player: { id: 7, role: 'PLAYER', email_verified_at: new Date() }, unverified: { id: 7, role: 'PLAYER' }, organizer: { id: 8, role: 'ORGANIZER' }, parent: { id: 9, role: 'PARENT' }, arbiter: { id: 10, role: 'ARBITER' }, chief: { id: 11, role: 'CHIEF_ARBITER' }, admin: { id: 12, role: 'ADMIN' } }; const user = users[token?.replace('Bearer ', '')]; if (!user) return res.status(401).json({ error: 'Authentication required.' }); req.user = user; next(); };
  const app = express(); app.use(express.json({ limit: '5mb' })); app.use('/api', createRegistrationRouter({ registrations, tournaments, auth, now: () => new Date('2099-03-01T00:00:00Z') })); app.use((error, req, res, next) => res.status(500).json({ error: error.message }));
  return new Promise((resolve) => { const server = app.listen(0, '127.0.0.1', () => resolve({ state, async request(path, options = {}) { const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method: options.method || 'GET', headers: { 'Content-Type': 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) }, body: options.body ? JSON.stringify(options.body) : undefined }); const data = response.headers.get('content-type')?.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer()); return { status: response.status, data }; }, close: () => new Promise((done) => server.close(done)) })); });
}

test('only verified players can submit one registration and private status is owner-scoped', async (t) => {
  const h = await harness(); t.after(() => h.close());
  assert.equal((await h.request('/tournaments/1/registrations', { method: 'POST', token: 'parent', body: body() })).status, 403);
  assert.equal((await h.request('/tournaments/1/registrations', { method: 'POST', token: 'unverified', body: body() })).status, 403);
  assert.equal((await h.request('/tournaments/1/registrations', { method: 'POST', token: 'player', body: body() })).status, 201);
  assert.equal((await h.request('/my/registrations/10', { token: 'player' })).status, 200);
  assert.equal((await h.request('/my/registrations/10', { token: 'organizer' })).status, 403);
});

test('duplicate registrations return a conflict and organizers can review workflow', async (t) => {
  const h = await harness({ duplicate: true }); t.after(() => h.close());
  assert.equal((await h.request('/tournaments/1/registrations', { method: 'POST', token: 'player', body: body() })).status, 409);
  const normal = await harness(); t.after(() => normal.close());
  assert.equal((await normal.request('/tournaments/1/registrations', { method: 'POST', token: 'player', body: body() })).status, 201);
  assert.equal((await normal.request('/organizer/registrations', { token: 'organizer' })).status, 200);
  assert.equal((await normal.request('/organizer/registrations/10/documents/20', { token: 'organizer' })).status, 200);
  assert.equal((await normal.request('/organizer/registrations/10/payment', { method: 'PATCH', token: 'organizer', body: { status: 'VERIFIED' } })).status, 200);
  assert.equal((await normal.request('/organizer/registrations/10/approve', { method: 'PATCH', token: 'organizer' })).status, 200);
  assert.equal((await normal.request('/organizer/tournaments/1/participants', { token: 'organizer' })).status, 200);
});

test('non-Organizers cannot access registration management or private documents', async (t) => {
  const h = await harness(); t.after(() => h.close());
  for (const token of ['player', 'parent', 'arbiter', 'chief', 'admin']) {
    assert.equal((await h.request('/organizer/registrations', { token })).status, 403);
    assert.equal((await h.request('/organizer/registrations/10/documents/20', { token })).status, 403);
  }
});

test('registration enforces publication, opening, closing, and capacity rules', async (t) => {
  const unpublished = await harness({ tournamentOverrides: { published: false } }); t.after(() => unpublished.close());
  assert.equal((await unpublished.request('/tournaments/1/registrations', { method: 'POST', token: 'player', body: body() })).status, 404);
  const notOpen = await harness({ tournamentOverrides: { registrationOpensAt: '2099-03-02T00:00:00Z' } }); t.after(() => notOpen.close());
  assert.equal((await notOpen.request('/tournaments/1/registrations', { method: 'POST', token: 'player', body: body() })).status, 409);
  const full = await harness({ tournamentOverrides: { maxParticipants: 1 }, activeCount: 1 }); t.after(() => full.close());
  assert.equal((await full.request('/tournaments/1/registrations', { method: 'POST', token: 'player', body: body() })).status, 409);
});

test('rejected players can create a new pending submission without changing the rejected record', async (t) => {
  const h = await harness({ rejected: true }); t.after(() => h.close());
  const result = await h.request('/my/registrations/10/resubmit', { method: 'POST', token: 'player', body: body() });
  assert.equal(result.status, 201);
  assert.equal(result.data.id, 11);
  assert.equal(result.data.status, 'PENDING');
  assert.equal(result.data.resubmittedFromRegistrationId, 10);
  assert.equal(h.state.registrations[0].status, 'REJECTED');
  assert.equal((await h.request('/my/registrations/11/resubmit', { method: 'POST', token: 'player', body: body() })).status, 409);
  assert.equal((await h.request('/my/registrations/10/resubmit', { method: 'POST', token: 'parent', body: body() })).status, 403);
});

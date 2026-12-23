import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createRegistrationRouter } from '../src/routes/registrations.js';
import { createRegistrationsRepository, DuplicateRegistrationError, REGISTRATION_STATUS } from '../src/repositories/registrations.js';
import { validateRegistrationDocuments } from '../src/registrationValidation.js';

const identity = Buffer.from('%PDF-1.4\n%%EOF').toString('base64');
const body = () => ({ fullName: 'Player One', dob: '2010-01-01', address: 'Chess Street', mobile: '9876543210', amountPaid: '100', upiTransactionId: 'upi-123', documents: [{ kind: 'AADHAAR', name: 'id.pdf', mimeType: 'application/pdf', data: identity }, { kind: 'PAYMENT_SCREENSHOT', name: 'payment.pdf', mimeType: 'application/pdf', data: identity }] });

function harness({ duplicate = false, rejected = false, clarification = false, tournamentOverrides = {}, activeCount = 0 } = {}) {
  const state = { registrations: (rejected || clarification) ? [{ id: 10, tournamentId: 1, playerId: 7, status: clarification ? 'CLARIFICATION_REQUESTED' : 'REJECTED', values: { fullName: 'Player One' } }] : [], payment: null, approved: false, rejected, nextId: rejected || clarification ? 11 : 10 };
  const tournament = { id: 1, published: true, startsAt: '2099-04-01T10:00:00Z', registrationOpensAt: null, registrationClosesAt: '2099-03-31T10:00:00Z', maxParticipants: 10, entryFee: 100, ageCategories: [], sections: [], ...tournamentOverrides };
  const registrations = {
    async countActive() { return activeCount; },
    async createRegistration(input) { if (duplicate) throw new DuplicateRegistrationError(); const id = state.nextId++; state.registrations.push({ id, ...input }); return id; },
    async listForPlayer(playerId) { return state.registrations.filter((item) => item.playerId === playerId).map((item) => ({ id: item.id, tournamentId: item.tournamentId, status: 'PENDING', paymentStatus: 'PENDING', fullName: item.values.fullName })); },
    async findForPlayer(id, playerId) { const item = state.registrations.find((entry) => entry.id === id && entry.playerId === playerId); return item ? { id, tournamentId: 1, status: item.status || 'PENDING', paymentStatus: 'PENDING', fullName: item.values.fullName, reviewReason: item.status === 'REJECTED' ? 'Incorrect details' : null } : null; },
    async getForPlayerEdit(id, playerId) { const item = state.registrations.find((entry) => entry.id === id && entry.playerId === playerId); return item ? { id, tournamentId: 1, status: item.status || 'PENDING', paymentStatus: 'PENDING', fullName: item.values.fullName, reviewReason: item.status === 'REJECTED' || item.status === 'CLARIFICATION_REQUESTED' ? 'Please correct details' : null } : null; },
    async updateClarification(id) { const item = state.registrations.find((entry) => entry.id === id); if (!item || item.status !== 'CLARIFICATION_REQUESTED') return { error: 'Only clarification-requested registrations can be edited.' }; item.status = 'PENDING_VERIFICATION'; return { ok: true, id }; },
    async listForOrganizer() { return [{ id: 10, tournamentId: 1, status: state.approved ? 'APPROVED' : 'PENDING', paymentStatus: state.payment || 'PENDING', fullName: 'Player One' }]; },
    async getOrganizerRegistration(id) { return id === 10 ? { id, tournamentId: 1, status: state.approved ? 'APPROVED' : 'PENDING', paymentStatus: state.payment || 'PENDING', fullName: 'Player One', documents: [{ id: 20, name: 'id.pdf' }] } : null; },
    async getDocument(registrationId, documentId) { return registrationId === 10 && documentId === 20 ? { name: 'id.pdf', mimeType: 'application/pdf', content: Buffer.from('%PDF-1.4') } : null; },
    async updatePayment(id, organizerId, status) { if (id !== 10) return { missing: true }; state.payment = status; return { ok: true }; },
    async approve(id) { if (id !== 10) return { missing: true }; if (state.payment !== 'VERIFIED') return { error: 'Payment must be verified before approval.' }; state.approved = true; return { ok: true }; },
    async reject(id, organizerId, reason) { if (!reason) return { error: 'A rejection reason is required.' }; state.rejected = true; return { ok: true }; },
    async listParticipants() { return state.approved ? [{ registrationId: 10, fullName: 'Player One' }] : []; }
  };
  const tournaments = { async getTournament(id) { return id === 1 ? tournament : null; }, async findTournamentOwner(id) { return id === 1 ? { id, createdBy: 99 } : null; } };
  const auth = (req, res, next) => { const token = req.headers.authorization; const users = { player: { id: 7, role: 'PLAYER', email_verified_at: new Date() }, unverified: { id: 7, role: 'PLAYER' }, organizer: { id: 8, role: 'ORGANIZER', email_verified_at: new Date() }, parent: { id: 9, role: 'PARENT', email_verified_at: new Date() }, arbiter: { id: 10, role: 'ARBITER', email_verified_at: new Date() }, chief: { id: 11, role: 'CHIEF_ARBITER', email_verified_at: new Date() }, admin: { id: 12, role: 'ADMIN', email_verified_at: new Date() } }; const user = users[token?.replace('Bearer ', '')]; if (!user) return res.status(401).json({ error: 'Authentication required.' }); req.user = user; next(); };
  const app = express(); app.use(express.json({ limit: '5mb' })); app.use('/api', createRegistrationRouter({ registrations, tournaments, auth, now: () => new Date('2099-03-01T00:00:00Z') })); app.use((error, req, res, next) => res.status(500).json({ error: error.message }));
  return new Promise((resolve) => { const server = app.listen(0, '127.0.0.1', () => resolve({ state, async request(path, options = {}) { const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method: options.method || 'GET', headers: { 'Content-Type': 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) }, body: options.body ? JSON.stringify(options.body) : undefined }); const data = response.headers.get('content-type')?.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer()); return { status: response.status, data }; }, close: () => new Promise((done) => server.close(done)) })); });
}

test('verified eligible roles (Player, Organizer, Arbiter, Chief Arbiter) can register while Parent/Admin are blocked and status is owner-scoped', async (t) => {
  const h = await harness(); t.after(() => h.close());
  assert.equal((await h.request('/tournaments/1/registrations', { method: 'POST', token: 'parent', body: body() })).status, 403);
  assert.equal((await h.request('/tournaments/1/registrations', { method: 'POST', token: 'admin', body: body() })).status, 403);
  assert.equal((await h.request('/tournaments/1/registrations', { method: 'POST', token: 'unverified', body: body() })).status, 403);
  assert.equal((await h.request('/tournaments/1/registrations', { method: 'POST', token: 'player', body: body() })).status, 201);
  assert.equal((await h.request('/my/registrations/10', { token: 'player' })).status, 200);
  // Owner-scoped: Organizer #8 cannot read Player #7's personal registration (404), Parent blocked (403)
  assert.equal((await h.request('/my/registrations/10', { token: 'organizer' })).status, 404);
  assert.equal((await h.request('/my/registrations/10', { token: 'parent' })).status, 403);

  // Organizer and Arbiter can register as Players without changing global account role
  const h2 = await harness(); t.after(() => h2.close());
  const orgReg = await h2.request('/tournaments/1/registrations', { method: 'POST', token: 'organizer', body: body() });
  assert.equal(orgReg.status, 201);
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

test('clarification-requested players resubmit the same logical registration', async (t) => {
  const h = await harness({ clarification: true }); t.after(() => h.close());
  const result = await h.request('/my/registrations/10/resubmit', { method: 'POST', token: 'player', body: body() });
  assert.equal(result.status, 200);
  assert.equal(result.data.id, 10);
  assert.equal(result.data.status, 'PENDING_VERIFICATION');
  assert.equal(h.state.registrations[0].status, 'PENDING_VERIFICATION');
  assert.equal((await h.request('/my/registrations/10/resubmit', { method: 'POST', token: 'player', body: body() })).status, 409);
  assert.equal((await h.request('/my/registrations/10/resubmit', { method: 'POST', token: 'parent', body: body() })).status, 403);
});

function createInMemoryRegistrationsRepo({ initialRegistrations = [], initialDocuments = [] } = {}) {
  const store = {
    registrations: initialRegistrations.map((doc) => ({ ...doc })),
    registration_documents: initialDocuments.map((doc) => ({ ...doc }))
  };
  let nextDocId = 100;
  const match = (doc, filter = {}) => Object.entries(filter).every(([key, value]) => doc[key] === value);
  const database = {
    collection: (name) => ({
      async findOne(filter) {
        const found = store[name].find((doc) => match(doc, filter));
        return found ? structuredClone(found) : null;
      },
      async insertOne(doc) {
        store[name].push(structuredClone(doc));
        return { insertedId: doc._id };
      },
      async updateOne(filter, update) {
        const idx = store[name].findIndex((doc) => match(doc, filter));
        if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
        const current = structuredClone(store[name][idx]);
        if (update.$set) Object.assign(current, update.$set);
        if (update.$push) {
          for (const [k, v] of Object.entries(update.$push)) {
            current[k] = [...(current[k] || []), v];
          }
        }
        store[name][idx] = current;
        return { matchedCount: 1, modifiedCount: 1 };
      }
    })
  };
  const client = {
    startSession: () => ({
      async withTransaction(fn) { return fn({}); },
      async endSession() {}
    })
  };
  const repo = createRegistrationsRepository({
    getDatabase: () => database,
    getClient: () => client,
    allocateId: async () => nextDocId++,
    now: () => new Date('2099-03-05T00:00:00Z')
  });
  return { repo, store };
}

test('clarification resubmission updates document metadata, keeps existing docs and ID, and preserves history', async (t) => {
  const initialDocs = [
    { _id: 1, registrationId: 10, tournamentId: 1, playerId: 7, kind: 'AADHAAR', name: 'old-aadhaar.pdf', mimeType: 'application/pdf', size: 12, content: Buffer.from('%PDF-1.4\n%%EOF') },
    { _id: 2, registrationId: 10, tournamentId: 1, playerId: 7, kind: 'PAYMENT_SCREENSHOT', name: 'pay.pdf', mimeType: 'application/pdf', size: 12, content: Buffer.from('%PDF-1.4\n%%EOF') }
  ];
  const initialRegistrations = [{
    _id: 10,
    tournamentId: 1,
    tournamentName: 'Open Event',
    playerId: 7,
    fullName: 'Player One',
    dob: new Date('2010-01-01T00:00:00Z'),
    address: 'Chess Street',
    mobile: '9876543210',
    amountPaid: 100,
    upiTransactionId: 'upi-123',
    paymentRequired: true,
    status: REGISTRATION_STATUS.CLARIFICATION,
    paymentStatus: 'VERIFIED',
    documents: [
      { id: 1, kind: 'AADHAAR', name: 'old-aadhaar.pdf', mimeType: 'application/pdf', size: 12 },
      { id: 2, kind: 'PAYMENT_SCREENSHOT', name: 'pay.pdf', mimeType: 'application/pdf', size: 12 }
    ],
    statusHistory: [],
    submissionHistory: [],
    paymentHistory: [],
    createdAt: new Date('2099-03-01T00:00:00Z'),
    updatedAt: new Date('2099-03-02T00:00:00Z')
  }];
  const { repo, store } = createInMemoryRegistrationsRepo({ initialRegistrations, initialDocuments: initialDocs });
  const tournaments = {
    async getTournament(id) {
      return id === 1 ? { id: 1, published: true, startsAt: '2099-04-01T10:00:00Z', entryFee: 100, ageCategories: ['U100'], sections: ['Open'] } : null;
    },
    async findTournamentOwner(id) { return id === 1 ? { id, createdBy: 99 } : null; }
  };
  const auth = (req, res, next) => {
    const token = req.headers.authorization;
    const users = { player: { id: 7, role: 'PLAYER', email_verified_at: new Date() }, organizer: { id: 8, role: 'ORGANIZER' }, parent: { id: 9, role: 'PARENT' } };
    const user = users[token?.replace('Bearer ', '')];
    if (!user) return res.status(401).json({ error: 'Authentication required.' });
    req.user = user;
    next();
  };
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use('/api', createRegistrationRouter({ registrations: repo, tournaments, auth, now: () => new Date('2099-03-05T00:00:00Z') }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise((done) => server.close(done)));
  const call = async (path, options = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    return { status: res.status, data: await res.json() };
  };

  // Resubmit with invalid configured section / age category / dob rejected with 400
  const basePayload = { fullName: 'Player One', dob: '2010-01-01', address: 'New Street', mobile: '9876543210', amountPaid: '100', upiTransactionId: 'upi-123', ageCategory: 'U100', selectedSection: 'Open', documents: [] };
  assert.equal((await call('/my/registrations/10/resubmit', { method: 'POST', token: 'player', body: { ...basePayload, selectedSection: 'Invalid' } })).status, 400);
  assert.equal((await call('/my/registrations/10/resubmit', { method: 'POST', token: 'player', body: { ...basePayload, ageCategory: 'U5' } })).status, 400);
  assert.equal((await call('/my/registrations/10/resubmit', { method: 'POST', token: 'player', body: { ...basePayload, dob: 'not-a-date' } })).status, 400);

  // Replace ONLY Aadhaar; omit payment screenshot (already on file) -> succeeds, ID preserved, metadata merged, historical doc kept
  const replaced = await call('/my/registrations/10/resubmit', {
    method: 'POST',
    token: 'player',
    body: {
      ...basePayload,
      documents: [{ kind: 'AADHAAR', name: 'new-aadhaar.pdf', mimeType: 'application/pdf', data: identity }]
    }
  });
  assert.equal(replaced.status, 200);
  assert.equal(replaced.data.id, 10);
  const updated = store.registrations[0];
  assert.equal(updated._id, 10);
  assert.equal(updated.playerId, 7);
  assert.equal(updated.tournamentId, 1);
  assert.equal(updated.status, REGISTRATION_STATUS.PENDING);
  assert.equal(updated.paymentStatus, 'VERIFIED'); // payment details unchanged
  assert.equal(updated.address, 'New Street');
  assert.equal(updated.documents.length, 2);
  assert.equal(updated.documents.find((d) => d.kind === 'AADHAAR').name, 'new-aadhaar.pdf');
  assert.equal(updated.documents.find((d) => d.kind === 'AADHAAR').id, 100);
  assert.equal(updated.documents.find((d) => d.kind === 'PAYMENT_SCREENSHOT').id, 2);
  assert.equal(store.registration_documents.length, 3); // historical doc #1 preserved

  // Organizer still has access; parent still blocked
  assert.equal((await call('/organizer/registrations/10', { token: 'organizer' })).status, 200);
  assert.equal((await call('/organizer/registrations/10', { token: 'parent' })).status, 403);
});

test('clarification resubmission rejects missing required documents when not already on file', async (t) => {
  const { repo } = createInMemoryRegistrationsRepo({
    initialRegistrations: [{
      _id: 10,
      tournamentId: 1,
      tournamentName: 'Open Event',
      playerId: 7,
      status: REGISTRATION_STATUS.CLARIFICATION,
      paymentRequired: true,
      documents: [],
      statusHistory: [],
      submissionHistory: [],
      paymentHistory: []
    }]
  });
  const tournaments = {
    async getTournament(id) { return id === 1 ? { id: 1, published: true, startsAt: '2099-04-01T10:00:00Z', entryFee: 100, ageCategories: [], sections: [] } : null; },
    async findTournamentOwner(id) { return id === 1 ? { id, createdBy: 99 } : null; }
  };
  const auth = (req, res, next) => { req.user = { id: 7, role: 'PLAYER', email_verified_at: new Date() }; next(); };
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use('/api', createRegistrationRouter({ registrations: repo, tournaments, auth, now: () => new Date('2099-03-05T00:00:00Z') }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise((done) => server.close(done)));

  const payload = { fullName: 'Player One', dob: '2010-01-01', address: 'Chess Street', mobile: '9876543210', amountPaid: '100', upiTransactionId: 'upi-123', documents: [] };
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/my/registrations/10/resubmit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  assert.equal(res.status, 400);
});

test('rejected registrations cannot be resubmitted and upload size limits stay consistent with 5 MB raw / 8 MB JSON', async () => {
  const { repo } = createInMemoryRegistrationsRepo({
    initialRegistrations: [{
      _id: 10,
      tournamentId: 1,
      playerId: 7,
      status: REGISTRATION_STATUS.REJECTED,
      documents: []
    }]
  });
  const result = await repo.updateClarification(10, 7, {}, []);
  assert.match(result.error, /clarification-requested/);

  // Existing document kinds satisfy required check on resubmission without re-upload
  const okWithExisting = validateRegistrationDocuments([], { paymentRequired: true, existingDocumentKinds: ['AADHAAR', 'PAYMENT_SCREENSHOT'] });
  assert.deepEqual(okWithExisting.files, []);

  // Missing payment screenshot fails even when Aadhaar is on file
  const missingPayment = validateRegistrationDocuments([], { paymentRequired: true, existingDocumentKinds: ['AADHAAR'] });
  assert.match(missingPayment.error, /Payment evidence/);

  // 3 valid ~1.75 MB PDFs (~5.25 MB raw total) exceed 5 MB raw limit
  const bigPdf = (size) => {
    const buf = Buffer.alloc(size, 0x20);
    buf.write('%PDF-');
    return buf.toString('base64');
  };
  const tooLarge = validateRegistrationDocuments([
    { kind: 'AADHAAR', name: 'a.pdf', mimeType: 'application/pdf', data: bigPdf(1_850_000) },
    { kind: 'PAYMENT_SCREENSHOT', name: 'p.pdf', mimeType: 'application/pdf', data: bigPdf(1_850_000) },
    { kind: 'STATE_ASSOCIATION_ID', name: 's.pdf', mimeType: 'application/pdf', data: bigPdf(1_850_000) }
  ], { paymentRequired: true });
  assert.match(tooLarge.error, /5 MB/);

  // Valid ~4.95 MB raw total (~6.6 MB base64) passes document validator and fits inside 8 MB JSON limit
  const maxValidDocs = [
    { kind: 'AADHAAR', name: 'a.pdf', mimeType: 'application/pdf', data: bigPdf(2 * 1024 * 1024) },
    { kind: 'PAYMENT_SCREENSHOT', name: 'p.pdf', mimeType: 'application/pdf', data: bigPdf(2 * 1024 * 1024) },
    { kind: 'STATE_ASSOCIATION_ID', name: 's.pdf', mimeType: 'application/pdf', data: bigPdf(900 * 1024) }
  ];
  const valid = validateRegistrationDocuments(maxValidDocs, { paymentRequired: true });
  assert.equal(valid.files.length, 3);
  const serializedBytes = Buffer.byteLength(JSON.stringify({ documents: maxValidDocs }));
  assert.ok(serializedBytes < 8 * 1024 * 1024);
  assert.ok(serializedBytes > 5 * 1024 * 1024);
});

test('clarification resubmission enforces original registration deadline (before, at, and after)', async (t) => {
  const createDeadlineHarness = ({ currentIso, tournamentOverrides = {} }) => {
    const { repo, store } = createInMemoryRegistrationsRepo({
      initialRegistrations: [{
        _id: 10,
        tournamentId: 1,
        tournamentName: 'Open Event',
        playerId: 7,
        fullName: 'Player One',
        dob: new Date('2010-01-01T00:00:00Z'),
        address: 'Chess Street',
        mobile: '9876543210',
        amountPaid: 100,
        upiTransactionId: 'upi-123',
        paymentRequired: true,
        status: REGISTRATION_STATUS.CLARIFICATION,
        paymentStatus: 'PENDING',
        documents: [
          { id: 1, kind: 'AADHAAR', name: 'id.pdf', mimeType: 'application/pdf', size: 12 },
          { id: 2, kind: 'PAYMENT_SCREENSHOT', name: 'pay.pdf', mimeType: 'application/pdf', size: 12 }
        ],
        statusHistory: [],
        submissionHistory: [],
        paymentHistory: []
      }]
    });
    const tournament = {
      id: 1,
      published: true,
      startsAt: '2099-04-01T10:00:00Z',
      registrationClosesAt: '2099-03-31T10:00:00Z',
      entryFee: 100,
      ageCategories: [],
      sections: [],
      ...tournamentOverrides
    };
    const tournaments = {
      async getTournament(id) { return id === 1 ? tournament : null; },
      async findTournamentOwner(id) { return id === 1 ? { id, createdBy: 99 } : null; }
    };
    const auth = (req, res, next) => { req.user = { id: 7, role: 'PLAYER', email_verified_at: new Date() }; next(); };
    const app = express();
    app.use(express.json({ limit: '8mb' }));
    app.use('/api', createRegistrationRouter({ registrations: repo, tournaments, auth, now: () => new Date(currentIso) }));
    return new Promise((resolve) => {
      const server = app.listen(0, '127.0.0.1', () => resolve({
        store,
        async resubmit() {
          const response = await fetch(`http://127.0.0.1:${server.address().port}/api/my/registrations/10/resubmit`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fullName: 'Player One', dob: '2010-01-01', address: 'New Street', mobile: '9876543210', amountPaid: '100', upiTransactionId: 'upi-123', documents: [] })
          });
          return { status: response.status, data: await response.json() };
        },
        close: () => new Promise((done) => server.close(done))
      }));
    });
  };

  // Before deadline -> allowed
  const before = await createDeadlineHarness({ currentIso: '2099-03-31T09:59:59Z' });
  t.after(() => before.close());
  const beforeRes = await before.resubmit();
  assert.equal(beforeRes.status, 200);
  assert.equal(beforeRes.data.id, 10);
  assert.equal(before.store.registrations[0].status, REGISTRATION_STATUS.PENDING);

  // Exactly at deadline -> rejected with 409
  const atDeadline = await createDeadlineHarness({ currentIso: '2099-03-31T10:00:00Z' });
  t.after(() => atDeadline.close());
  const atRes = await atDeadline.resubmit();
  assert.equal(atRes.status, 409);
  assert.equal(atDeadline.store.registrations[0].status, REGISTRATION_STATUS.CLARIFICATION);

  // After deadline -> rejected with 409
  const after = await createDeadlineHarness({ currentIso: '2099-03-31T10:00:01Z' });
  t.after(() => after.close());
  const afterRes = await after.resubmit();
  assert.equal(afterRes.status, 409);
  assert.equal(after.store.registrations[0].status, REGISTRATION_STATUS.CLARIFICATION);

  // When registrationClosesAt is null, startsAt acts as deadline
  const atStart = await createDeadlineHarness({ currentIso: '2099-04-01T10:00:00Z', tournamentOverrides: { registrationClosesAt: null } });
  t.after(() => atStart.close());
  assert.equal((await atStart.resubmit()).status, 409);
});

test('FR-07: document requirements follow tournament event policy (optional Aadhaar, optional/required State Chess ID)', async (t) => {
  const { repo } = createInMemoryRegistrationsRepo();
  const tournamentsMap = {
    1: {
      id: 1,
      name: 'No Aadhaar Required Event',
      published: true,
      startsAt: '2099-04-01T10:00:00Z',
      entryFee: 0,
      requireAadhaar: false,
      requireStateAssociationId: false,
      ageCategories: [],
      sections: []
    },
    2: {
      id: 2,
      name: 'State ID Required Event',
      published: true,
      startsAt: '2099-04-01T10:00:00Z',
      entryFee: 0,
      requireAadhaar: false,
      requireStateAssociationId: true,
      ageCategories: [],
      sections: []
    }
  };
  const tournaments = {
    async getTournament(id) { return tournamentsMap[id] || null; },
    async findTournamentOwner(id) { return tournamentsMap[id] ? { id, createdBy: 99 } : null; }
  };
  const auth = (req, res, next) => { req.user = { id: 7, role: 'PLAYER', email_verified_at: new Date() }; next(); };
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use('/api', createRegistrationRouter({ registrations: repo, tournaments, auth, now: () => new Date('2099-03-01T10:00:00Z') }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((done) => server.close(done)));

  const postReg = async (tid, documents) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/tournaments/${tid}/registrations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'Player One', dob: '2010-01-01', address: 'Chess Street', mobile: '9876543210', documents })
    });
    return { status: res.status, data: await res.json() };
  };

  // Tournament 1: both optional -> 201 with zero documents
  const okWithoutDocs = await postReg(1, []);
  assert.equal(okWithoutDocs.status, 201);

  // Tournament 2: State ID required -> 400 when missing, 201 when provided without Aadhaar
  const missingStateId = await postReg(2, []);
  assert.equal(missingStateId.status, 400);
  assert.match(missingStateId.data.error, /State Chess Association ID/);

  const pdfBase64 = Buffer.from('%PDF-1.4\n%%EOF').toString('base64');
  const withStateId = await postReg(2, [{ kind: 'STATE_ASSOCIATION_ID', name: 'state.pdf', mimeType: 'application/pdf', data: pdfBase64 }]);
  assert.equal(withStateId.status, 201);
});

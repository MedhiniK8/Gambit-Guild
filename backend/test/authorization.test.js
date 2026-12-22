import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { ACCOUNT_ROLES } from '../src/auth/roles.js';
import {
  requireAccountRole,
  requireAnyAccountRole,
  requireOrganizer,
  requireTournamentManagement
} from '../src/middleware/authorization.js';

function createHarness({ user, tournament } = {}) {
  const app = express();
  const auth = (req, res, next) => {
    if (!user) return res.status(401).json({ error: 'Authentication required.' });
    req.user = user;
    next();
  };
  const tournaments = {
    async findTournamentOwner(id) {
      return tournament && tournament.id === id ? tournament : null;
    }
  };
  app.get('/role', auth, requireAccountRole(ACCOUNT_ROLES.ORGANIZER, 'Organizer access required.'), (req, res) => res.json({ ok: true }));
  app.get('/any', auth, requireAnyAccountRole([ACCOUNT_ROLES.ORGANIZER, ACCOUNT_ROLES.CHIEF_ARBITER]), (req, res) => res.json({ ok: true }));
  app.get('/organizer', auth, requireOrganizer(), (req, res) => res.json({ ok: true }));
  app.get('/managed/:id', auth, requireOrganizer(), requireTournamentManagement({ tournaments }), (req, res) => res.json({ tournament: req.tournament, tournamentId: req.tournamentId }));
  app.use((error, req, res, next) => res.status(500).json({ error: 'Something went wrong.' }));

  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        async request(path) {
          const response = await fetch(`http://127.0.0.1:${port}${path}`);
          return { status: response.status, data: await response.json() };
        },
        close() {
          return new Promise((closeResolve, closeReject) => server.close((error) => error ? closeReject(error) : closeResolve()));
        }
      });
    });
    server.once('error', reject);
  });
}

test('account-role middleware denies unauthenticated and non-Organizer users', async (t) => {
  for (const user of [
    undefined,
    { id: 2, role: ACCOUNT_ROLES.PLAYER },
    { id: 3, role: ACCOUNT_ROLES.PARENT },
    { id: 4, role: ACCOUNT_ROLES.ARBITER },
    { id: 5, role: ACCOUNT_ROLES.CHIEF_ARBITER },
    { id: 6, role: 'ADMIN' }
  ]) {
    const harness = await createHarness({ user });
    t.after(() => harness.close());
    const response = await harness.request('/organizer');
    assert.equal(response.status, user ? 403 : 401);
  }
});

test('Organizer passes centralized Organizer authorization', async (t) => {
  const harness = await createHarness({ user: { id: 7, role: ACCOUNT_ROLES.ORGANIZER } });
  t.after(() => harness.close());
  const response = await harness.request('/organizer');
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, { ok: true });
});

test('any-role middleware accepts only one of its canonical roles', async (t) => {
  const chief = await createHarness({ user: { id: 8, role: ACCOUNT_ROLES.CHIEF_ARBITER } });
  t.after(() => chief.close());
  assert.equal((await chief.request('/any')).status, 200);

  const admin = await createHarness({ user: { id: 9, role: 'ADMIN' } });
  t.after(() => admin.close());
  assert.equal((await admin.request('/any')).status, 403);
});

test('global Organizer management policy accepts any Organizer and exposes the tournament', async (t) => {
  const harness = await createHarness({
    user: { id: 17, role: ACCOUNT_ROLES.ORGANIZER },
    tournament: { id: 4, createdBy: 17 }
  });
  t.after(() => harness.close());
  const response = await harness.request('/managed/4');
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, { tournament: { id: 4, createdBy: 17 }, tournamentId: 4 });
});

test('global Organizer management policy rejects non-Organizers', async (t) => {
  const differentOrganizer = await createHarness({
    user: { id: 18, role: ACCOUNT_ROLES.ORGANIZER },
    tournament: { id: 4, createdBy: 17 }
  });
  t.after(() => differentOrganizer.close());
  assert.equal((await differentOrganizer.request('/managed/4')).status, 200);

  const player = await createHarness({
    user: { id: 17, role: ACCOUNT_ROLES.PLAYER },
    tournament: { id: 4, createdBy: 17 }
  });
  t.after(() => player.close());
  assert.equal((await player.request('/managed/4')).status, 403);
});

test('global Organizer management policy rejects missing and invalid IDs', async (t) => {
  const harness = await createHarness({ user: { id: 17, role: ACCOUNT_ROLES.ORGANIZER } });
  t.after(() => harness.close());
  assert.equal((await harness.request('/managed/404')).status, 404);
  assert.equal((await harness.request('/managed/unsafe')).status, 404);
  assert.equal((await harness.request('/managed/9007199254740992')).status, 404);
});

import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createTournamentRouter } from '../src/routes/tournaments.js';

function createHarness(overrides = {}) {
  const calls = { list: [], detail: [], assets: [], create: [] };
  const tournaments = {
    async listTournaments(status) {
      calls.list.push(status);
      return [{ id: 4, name: 'Open' }];
    },
    async getTournament(id) {
      calls.detail.push(id);
      return id === 4 ? { id, name: 'Open', assets: [] } : null;
    },
    async getAsset(id) {
      calls.assets.push(id);
      return id === 8 ? {
        mimeType: 'application/octet-stream',
        content: Buffer.from([0, 1, 2, 255])
      } : null;
    },
    async createTournament(tournament) {
      calls.create.push(tournament);
      return 123;
    },
    ...overrides
  };
  const auth = (req, res, next) => {
    if (req.headers.authorization === 'Bearer organizer') {
      req.user = { id: 17, role: 'ORGANIZER' };
      return next();
    }
    if (req.headers.authorization === 'Bearer player') {
      req.user = { id: 18, role: 'PLAYER' };
      return next();
    }
    return res.status(401).json({ error: 'Authentication required.' });
  };
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createTournamentRouter({ tournaments, auth }));
  app.use((error, req, res, next) => res.status(500).json({ error: 'Something went wrong.' }));

  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        calls,
        async request(path, { method = 'GET', body, token } = {}) {
          const response = await fetch(`http://127.0.0.1:${port}/api${path}`, {
            method,
            headers: {
              ...(body ? { 'Content-Type': 'application/json' } : {}),
              ...(token ? { Authorization: `Bearer ${token}` } : {})
            },
            ...(body ? { body: JSON.stringify(body) } : {})
          });
          const data = response.headers.get('content-type')?.includes('application/json')
            ? await response.json()
            : Buffer.from(await response.arrayBuffer());
          return { status: response.status, headers: response.headers, data };
        },
        close() {
          return new Promise((closeResolve, closeReject) => server.close((error) => error ? closeReject(error) : closeResolve()));
        }
      });
    });
    server?.once('error', reject);
  });
}

test('listing preserves filter validation and response shape', async (t) => {
  const harness = await createHarness();
  t.after(() => harness.close());

  const list = await harness.request('/tournaments?status=upcoming');
  assert.equal(list.status, 200);
  assert.deepEqual(list.data, { tournaments: [{ id: 4, name: 'Open' }] });
  assert.deepEqual(harness.calls.list, ['upcoming']);

  const invalid = await harness.request('/tournaments?status=unknown');
  assert.equal(invalid.status, 400);
  assert.deepEqual(harness.calls.list, ['upcoming']);
});

test('details parse numeric IDs and return not-found for invalid or missing IDs', async (t) => {
  const harness = await createHarness();
  t.after(() => harness.close());

  const detail = await harness.request('/tournaments/4');
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.data, { tournament: { id: 4, name: 'Open', assets: [] } });
  assert.deepEqual(harness.calls.detail, [4]);

  assert.equal((await harness.request('/tournaments/unsafe')).status, 404);
  assert.equal((await harness.request('/tournaments/9007199254740992')).status, 404);
  assert.equal((await harness.request('/tournaments/404')).status, 404);
});

test('asset downloads preserve bytes and security headers', async (t) => {
  const harness = await createHarness();
  t.after(() => harness.close());

  const download = await harness.request('/tournament-assets/8');
  assert.equal(download.status, 200);
  assert.deepEqual(download.data, Buffer.from([0, 1, 2, 255]));
  assert.equal(download.headers.get('content-type'), 'application/octet-stream');
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await harness.request('/tournament-assets/404')).status, 404);
});

test('publishing keeps organizer authorization, numeric ID and attachment bytes', async (t) => {
  const harness = await createHarness();
  t.after(() => harness.close());
  const brochure = Buffer.from('%PDF-1.4\n%%EOF');
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
  const body = {
    name: 'Spring Open',
    venue: 'Guild Hall',
    startsAt: '2026-03-05T05:06:07.999Z',
    prizePool: '₹10,000',
    associations: 'Chess Association',
    description: 'Open event',
    attachments: [
      { kind: 'BROCHURE', name: 'event.pdf', mimeType: 'application/pdf', data: brochure.toString('base64') },
      { kind: 'IMAGE', name: 'event.png', mimeType: 'image/png', data: image.toString('base64') }
    ]
  };

  assert.equal((await harness.request('/tournaments', { method: 'POST', body })).status, 401);
  assert.equal((await harness.request('/tournaments', { method: 'POST', body, token: 'player' })).status, 403);
  const published = await harness.request('/tournaments', { method: 'POST', body, token: 'organizer' });
  assert.equal(published.status, 201);
  assert.deepEqual(published.data, { id: 123, message: 'Tournament added.' });
  assert.equal(harness.calls.create[0].createdBy, 17);
  assert.equal(harness.calls.create[0].startsAt.toISOString(), '2026-03-05T05:06:07.000Z');
  assert.deepEqual(harness.calls.create[0].assets.map((asset) => asset.content), [brochure, image]);
});

test('publishing preserves attachment validation limits', async (t) => {
  const harness = await createHarness();
  t.after(() => harness.close());
  const tooLarge = Buffer.alloc(750001);
  const body = {
    name: 'Spring Open',
    venue: 'Guild Hall',
    startsAt: '2026-03-05T05:06:07.000Z',
    prizePool: '',
    associations: 'Chess Association',
    description: '',
    attachments: [{
      kind: 'IMAGE',
      name: 'large.png',
      mimeType: 'image/png',
      data: tooLarge.toString('base64')
    }]
  };

  const response = await harness.request('/tournaments', { method: 'POST', body, token: 'organizer' });
  assert.equal(response.status, 400);
  assert.match(response.data.error, /max 750 KB each/);
  assert.equal(harness.calls.create.length, 0);
});

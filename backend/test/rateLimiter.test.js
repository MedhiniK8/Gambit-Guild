import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createRateLimiter } from '../src/rateLimiter.js';

test('rate limiter returns 429 after the configured limit and ignores forwarded headers', async (t) => {
  let now = 1_000;
  const app = express();
  app.set('trust proxy', true);
  app.use(createRateLimiter({
    windowMs: 1_000,
    max: 1,
    now: () => now
  }));
  app.get('/', (req, res) => res.json({ ok: true }));
  const server = await new Promise((resolve, reject) => {
    const listeningServer = app.listen(0, '127.0.0.1', () => resolve(listeningServer));
    listeningServer.once('error', reject);
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  const request = (forwarded) => fetch(`http://127.0.0.1:${address.port}/`, {
    headers: { 'X-Forwarded-For': forwarded }
  });

  const first = await request('203.0.113.1');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('ratelimit-limit'), '1');
  assert.equal(first.headers.get('ratelimit-remaining'), '0');

  const second = await request('198.51.100.1');
  assert.equal(second.status, 429);
  assert.equal((await second.json()).error, 'Too many requests. Please try again later.');

  now += 1_001;
  assert.equal((await request('198.51.100.1')).status, 200);
});

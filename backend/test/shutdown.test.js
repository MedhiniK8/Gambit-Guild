import assert from 'node:assert/strict';
import test from 'node:test';
import { createShutdownHandler } from '../src/shutdown.js';

test('closes the HTTP server before MongoDB and shares concurrent shutdown calls', async () => {
  const calls = [];
  const server = {
    close(callback) {
      calls.push('http');
      callback();
    }
  };
  const shutdown = createShutdownHandler({
    databaseReady: Promise.resolve(),
    getServer: () => server,
    closeMongoClient: async () => { calls.push('mongo'); }
  });

  const first = shutdown();
  const second = shutdown();
  assert.strictEqual(first, second);
  await first;
  assert.deepEqual(calls, ['http', 'mongo']);
});

test('closes MongoDB even when closing the HTTP server fails', async () => {
  const calls = [];
  const shutdown = createShutdownHandler({
    databaseReady: Promise.reject(new Error('startup failed')),
    getServer: () => ({
      close(callback) {
        calls.push('http');
        callback(new Error('close failed'));
      }
    }),
    closeMongoClient: async () => { calls.push('mongo'); }
  });

  await assert.rejects(shutdown(), /close failed/);
  assert.deepEqual(calls, ['http', 'mongo']);
});

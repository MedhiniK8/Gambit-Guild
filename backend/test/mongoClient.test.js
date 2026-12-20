import assert from 'node:assert/strict';
import test from 'node:test';
import { createMongoClientManager } from '../src/mongoClient.js';

function createManager(clientFactory, connectionString = 'test-connection-string') {
  return createMongoClientManager({
    getConnectionString: () => connectionString,
    createClient: clientFactory
  });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('requires MONGODB_URI before creating a client', () => {
  const manager = createManager(() => {
    throw new Error('Client factory should not be called.');
  }, ' ');

  assert.throws(() => manager.getMongoClient(), /MONGODB_URI is required/);
});

test('reuses the client and selects the configured database without connecting', () => {
  const database = {};
  const calls = { create: 0, connect: 0, databaseName: undefined };
  const client = {
    connect: async () => { calls.connect += 1; },
    db: (name) => {
      calls.databaseName = name;
      return database;
    },
    close: async () => {}
  };
  const manager = createManager(() => {
    calls.create += 1;
    return client;
  });

  assert.strictEqual(manager.getMongoClient(), client);
  assert.strictEqual(manager.getMongoClient(), client);
  assert.strictEqual(manager.getMongoDatabase(), database);
  assert.equal(calls.create, 1);
  assert.equal(calls.connect, 0);
  assert.equal(calls.databaseName, 'gambit_guild');
});

test('shares an explicit connection attempt between concurrent callers', async () => {
  let connectCalls = 0;
  const client = {
    connect: async () => { connectCalls += 1; },
    db: () => ({}),
    close: async () => {}
  };
  const manager = createManager(() => client);

  const [first, second] = await Promise.all([
    manager.connectMongoClient(),
    manager.connectMongoClient()
  ]);

  assert.strictEqual(first, client);
  assert.strictEqual(second, client);
  assert.equal(connectCalls, 1);
});

test('sanitizes connection errors and permits a later retry', async () => {
  let connectCalls = 0;
  let clientCreations = 0;
  const manager = createManager(() => {
    clientCreations += 1;
    return {
      connect: async () => {
        connectCalls += 1;
        if (connectCalls === 1) throw new Error('driver error with private connection data');
      },
      db: () => ({}),
      close: async () => {}
    };
  });

  await assert.rejects(manager.connectMongoClient(), (error) => {
    assert.match(error.message, /MongoDB connection failed/);
    assert.doesNotMatch(error.message, /private connection data/);
    return true;
  });
  await manager.connectMongoClient();
  assert.equal(connectCalls, 2);
  assert.equal(clientCreations, 1);
});

test('waits for an in-progress connection before closing and reconnecting', async () => {
  const firstConnect = deferred();
  const firstConnectStarted = deferred();
  let clientCount = 0;
  const closeCalls = [];
  const connectCalls = [];
  const manager = createManager(() => {
    clientCount += 1;
    const id = clientCount;
    return {
      connect: () => {
        connectCalls.push(id);
        if (id === 1) {
          firstConnectStarted.resolve();
          return firstConnect.promise;
        }
      },
      db: () => ({}),
      close: async () => { closeCalls.push(id); }
    };
  });

  const initialConnection = manager.connectMongoClient();
  await firstConnectStarted.promise;
  const closing = manager.closeMongoClient();
  const reconnection = manager.connectMongoClient();

  assert.equal(clientCount, 1);
  assert.deepEqual(closeCalls, []);

  firstConnect.reject(new Error('initial connection failed'));
  await assert.rejects(initialConnection, /MongoDB connection failed/);
  await closing;
  const reconnectedClient = await reconnection;

  assert.equal(clientCount, 2);
  assert.deepEqual(connectCalls, [1, 2]);
  assert.deepEqual(closeCalls, [1]);
  assert.strictEqual(reconnectedClient, manager.getMongoClient());
});

test('concurrent close calls share cleanup and allow a fresh client afterward', async () => {
  const closeGate = deferred();
  let clientCount = 0;
  let closeCalls = 0;
  const manager = createManager(() => {
    clientCount += 1;
    return {
      connect: async () => {},
      db: () => ({}),
      close: async () => {
        closeCalls += 1;
        await closeGate.promise;
      }
    };
  });
  const firstClient = manager.getMongoClient();

  const firstClose = manager.closeMongoClient();
  const secondClose = manager.closeMongoClient();
  assert.strictEqual(firstClose, secondClose);
  await Promise.resolve();
  assert.equal(closeCalls, 1);

  closeGate.resolve();
  await Promise.all([firstClose, secondClose]);
  const nextClient = manager.getMongoClient();

  assert.equal(clientCount, 2);
  assert.notStrictEqual(nextClient, firstClient);
});

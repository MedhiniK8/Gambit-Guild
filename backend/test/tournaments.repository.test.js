import assert from 'node:assert/strict';
import test from 'node:test';
import { createTournamentsRepository } from '../src/repositories/tournaments.js';

function matches(document, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (expected && typeof expected === 'object') {
      if ('$gte' in expected) return document[key] >= expected.$gte;
      if ('$lt' in expected) return document[key] < expected.$lt;
    }
    return document[key] === expected;
  });
}

function createFakeMongo({ seed = {}, transactionError, failAssetInsert = false } = {}) {
  const state = {
    users: [...(seed.users || [])],
    tournaments: [...(seed.tournaments || [])],
    tournament_assets: [...(seed.tournament_assets || [])]
  };
  const calls = { operations: [], transactions: 0, endedSessions: 0 };
  const database = {
    collection(name) {
      const documents = state[name];
      return {
        async findOne(filter, options) {
          calls.operations.push({ name, method: 'findOne', filter, options });
          return documents.find((document) => matches(document, filter)) || null;
        },
        find(filter) {
          calls.operations.push({ name, method: 'find', filter });
          let result = documents.filter((document) => matches(document, filter));
          return {
            sort(order) {
              const [[key, direction]] = Object.entries(order);
              result = result.sort((first, second) => (first[key] - second[key]) * direction);
              return this;
            },
            async toArray() { return result; }
          };
        },
        async insertOne(document, options) {
          calls.operations.push({ name, method: 'insertOne', document, options });
          if (failAssetInsert && name === 'tournament_assets') throw new Error('test asset insertion failure');
          documents.push(document);
          return { insertedId: document._id };
        }
      };
    }
  };
  const client = {
    startSession() {
      const session = {
        async withTransaction(callback) {
          calls.transactions += 1;
          if (transactionError) throw transactionError;
          return callback(session);
        },
        async endSession() { calls.endedSessions += 1; }
      };
      return session;
    }
  };
  const allocated = new Map();
  const repository = createTournamentsRepository({
    getDatabase: () => database,
    getClient: () => client,
    allocateId: async (name) => {
      const next = (allocated.get(name) || (name === 'tournaments' ? 100 : 200));
      allocated.set(name, next + 1);
      return next;
    },
    now: () => new Date('2026-03-04T05:06:07.000Z')
  });

  return { repository, state, calls };
}

test('creates numeric tournament and asset IDs in one transaction', async () => {
  const { repository, state, calls } = createFakeMongo({ seed: { users: [{ _id: 7 }] } });
  const content = Buffer.from([0, 1, 2, 255]);
  const tournamentId = await repository.createTournament({
    name: 'Spring Open',
    venue: 'Guild Hall',
    startsAt: new Date('2026-03-04T05:06:07.000Z'),
    prizePool: '',
    associations: 'Chess Association',
    description: 'Open event',
    createdBy: 7,
    assets: [{ kind: 'BROCHURE', name: 'event.pdf', mimeType: 'application/pdf', content }]
  });

  assert.equal(tournamentId, 100);
  assert.equal(state.tournaments[0].createdBy, 7);
  assert.equal(state.tournament_assets[0]._id, 200);
  assert.equal(state.tournament_assets[0].tournamentId, tournamentId);
  assert.deepEqual(state.tournament_assets[0].content, content);
  assert.equal(calls.transactions, 1);
  assert.equal(calls.endedSessions, 1);
  const writes = calls.operations.filter((operation) => operation.method === 'insertOne');
  assert.strictEqual(writes[0].options.session, writes[1].options.session);
});

test('requires a valid creator and does not fall back when transactions fail', async () => {
  const missingCreator = createFakeMongo();
  await assert.rejects(missingCreator.repository.createTournament({
    name: 'Spring Open',
    venue: 'Guild Hall',
    startsAt: new Date('2026-03-04T05:06:07.000Z'),
    prizePool: '',
    associations: 'Chess Association',
    description: '',
    createdBy: 7,
    assets: []
  }), /creator no longer exists/);
  assert.equal(missingCreator.state.tournaments.length, 0);

  const unsupportedTransaction = createFakeMongo({
    seed: { users: [{ _id: 7 }] },
    transactionError: new Error('Transactions are unavailable.')
  });
  await assert.rejects(unsupportedTransaction.repository.createTournament({
    name: 'Spring Open',
    venue: 'Guild Hall',
    startsAt: new Date('2026-03-04T05:06:07.000Z'),
    prizePool: '',
    associations: 'Chess Association',
    description: '',
    createdBy: 7,
    assets: []
  }), /Transactions are unavailable/);
  assert.equal(unsupportedTransaction.state.tournaments.length, 0);
  assert.equal(unsupportedTransaction.calls.operations.filter((operation) => operation.method === 'insertOne').length, 0);
});

test('lists with matching UTC filters and ordering', async () => {
  const now = new Date('2026-03-04T05:06:07.000Z');
  const { repository } = createFakeMongo({
    seed: {
      tournaments: [
        { _id: 1, name: 'Past', startsAt: new Date(now.getTime() - 1000), prizePool: '', associations: '', description: '', venue: '' },
        { _id: 2, name: 'Soon', startsAt: new Date(now.getTime() + 1000), prizePool: '', associations: '', description: '', venue: '' },
        { _id: 3, name: 'Later', startsAt: new Date(now.getTime() + 2000), prizePool: '', associations: '', description: '', venue: '' }
      ]
    }
  });

  const upcoming = await repository.listTournaments('upcoming');
  assert.deepEqual(upcoming.map((item) => item.id), [2, 3]);
  assert.ok(upcoming.every((item) => item.upcoming));
  assert.equal(upcoming[0].startsAt, '2026-03-04T05:06:08Z');

  const past = await repository.listTournaments('past');
  assert.deepEqual(past.map((item) => item.id), [1]);
  assert.equal(past[0].upcoming, false);

  const all = await repository.listTournaments(undefined);
  assert.deepEqual(all.map((item) => item.id), [1, 2, 3]);
});

test('loads tournament assets in ID order and hides orphaned assets', async () => {
  const { repository } = createFakeMongo({
    seed: {
      tournaments: [{ _id: 5, name: 'Open', venue: 'Hall', startsAt: new Date('2026-03-04T05:06:07Z'), prizePool: '', associations: '', description: '', createdBy: 7 }],
      tournament_assets: [
        { _id: 9, tournamentId: 5, kind: 'IMAGE', name: 'b.png', mimeType: 'image/png', content: Buffer.from([2]) },
        { _id: 8, tournamentId: 5, kind: 'BROCHURE', name: 'a.pdf', mimeType: 'application/pdf', content: Buffer.from([1]) },
        { _id: 10, tournamentId: 404, kind: 'IMAGE', name: 'orphan.png', mimeType: 'image/png', content: Buffer.from([3]) }
      ]
    }
  });

  const tournament = await repository.getTournament(5);
  assert.equal(tournament.startsAt, '2026-03-04T05:06:07Z');
  assert.deepEqual(tournament.assets.map((asset) => asset.id), [8, 9]);
  assert.equal(tournament.assets[0].url, '/api/tournament-assets/8');
  assert.equal(await repository.getAsset(10), null);
});

test('loads tournament ownership without exposing unrelated tournament fields', async () => {
  const { repository } = createFakeMongo({
    seed: {
      tournaments: [{
        _id: 12,
        name: 'Private details',
        createdBy: 17,
        startsAt: new Date('2026-03-04T05:06:07Z')
      }]
    }
  });

  assert.deepEqual(await repository.findTournamentOwner(12), { id: 12, createdBy: 17 });
  assert.equal(await repository.findTournamentOwner(404), null);
});

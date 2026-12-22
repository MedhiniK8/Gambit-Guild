import { getMongoClient, getMongoDatabase } from '../mongoClient.js';
import { generateId } from '../idGenerator.js';

export function createTournamentsRepository({
  getDatabase = getMongoDatabase,
  getClient = getMongoClient,
  allocateId = generateId,
  now = () => new Date()
} = {}) {
  const tournaments = () => getDatabase().collection('tournaments');
  const assets = () => getDatabase().collection('tournament_assets');
  const users = () => getDatabase().collection('users');

  async function withTransaction(operation) {
    const session = getClient().startSession();
    try {
      return await session.withTransaction(() => operation(session));
    } finally {
      await session.endSession();
    }
  }

  async function createTournament(tournament) {
    const id = await allocateId('tournaments');
    const assetDocuments = [];
    for (const asset of tournament.assets) {
      assetDocuments.push({
        _id: await allocateId('tournament_assets'),
        tournamentId: id,
        kind: asset.kind,
        name: asset.name,
        mimeType: asset.mimeType,
        content: asset.content
      });
    }
    const timestamp = now();
    const document = {
      _id: id,
      name: tournament.name,
      venue: tournament.venue,
      startsAt: tournament.startsAt,
      prizePool: tournament.prizePool,
      associations: tournament.associations,
      description: tournament.description,
      createdBy: tournament.createdBy,
      createdAt: timestamp
    };

    await withTransaction(async (session) => {
      const creator = await users().findOne({ _id: tournament.createdBy }, { session, projection: { _id: 1 } });
      if (!creator) throw new Error('Tournament creator no longer exists.');
      await tournaments().insertOne(document, { session });
      for (const asset of assetDocuments) {
        await assets().insertOne(asset, { session });
      }
    });

    return id;
  }

  async function listTournaments(status) {
    const timestamp = now();
    const filter = status === 'upcoming'
      ? { startsAt: { $gte: timestamp } }
      : status === 'past'
        ? { startsAt: { $lt: timestamp } }
        : {};
    const direction = status === 'past' ? -1 : 1;
    const documents = await tournaments().find(filter).sort({ startsAt: direction }).toArray();
    return documents.map((document) => ({
      id: document._id,
      name: document.name,
      venue: document.venue,
      startsAt: document.startsAt.toISOString().slice(0, 19) + 'Z',
      prizePool: document.prizePool,
      associations: document.associations,
      description: document.description,
      upcoming: document.startsAt >= timestamp
    }));
  }

  async function getTournament(id) {
    const document = await tournaments().findOne({ _id: id });
    if (!document) return null;

    const tournament = listTournamentById(document, now());
    const tournamentAssets = await assets().find({ tournamentId: id }).sort({ _id: 1 }).toArray();
    return {
      ...tournament,
      assets: tournamentAssets.map((asset) => ({
        id: asset._id,
        kind: asset.kind,
        name: asset.name,
        mimeType: asset.mimeType,
        url: `/api/tournament-assets/${asset._id}`
      }))
    };
  }

  async function findTournamentOwner(id) {
    const document = await tournaments().findOne(
      { _id: id },
      { projection: { _id: 1, createdBy: 1 } }
    );
    if (!document) return null;
    return { id: document._id, createdBy: document.createdBy };
  }

  async function getAsset(id) {
    const asset = await assets().findOne({ _id: id });
    if (!asset) return null;
    const tournament = await tournaments().findOne(
      { _id: asset.tournamentId },
      { projection: { _id: 1 } }
    );
    if (!tournament) return null;
    return asset;
  }

  return { createTournament, listTournaments, getTournament, getAsset, findTournamentOwner };
}

function listTournamentById(document, timestamp) {
  return {
    id: document._id,
    name: document.name,
    venue: document.venue,
    startsAt: document.startsAt.toISOString().slice(0, 19) + 'Z',
    prizePool: document.prizePool,
    associations: document.associations,
    description: document.description,
    upcoming: document.startsAt >= timestamp
  };
}

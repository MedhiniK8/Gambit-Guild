import { getMongoClient, getMongoDatabase } from '../mongoClient.js';
import { generateId } from '../idGenerator.js';
import { normalizeAllowedScores } from '../tournamentValidation.js';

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
      createdAt: timestamp,
      published: false,
      roundsLocked: false,
      cancelled: false,
      cancelledAt: null,
      cancelledBy: null,
      cancellationReason: null,
      requireAadhaar: tournament.requireAadhaar !== false,
      requireStateAssociationId: tournament.requireStateAssociationId === true,
      allowedScores: normalizeAllowedScores(tournament.allowedScores),
      ...Object.fromEntries(Object.entries(tournament).filter(([key]) => [
        'endsAt', 'tournamentType', 'ratingCategory', 'format', 'registrationOpensAt',
        'registrationClosesAt', 'maxParticipants', 'entryFee', 'upiPaymentInstructions',
        'totalRounds', 'timeControlMinutes', 'incrementSeconds', 'defaultArrivalGraceMinutes',
        'ageCategories', 'sections', 'ratingEligibility'
      ].includes(key)))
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
    return documents.filter((document) => document.published !== false).map((document) => ({
      ...listTournamentById(document, timestamp),
      published: document.published !== false
    }));
  }

  async function getTournament(id, { publicOnly = true } = {}) {
    const document = await tournaments().findOne({ _id: id });
    if (!document || (publicOnly && document.published === false)) return null;

    const tournament = listTournamentById(document, now());
    const tournamentAssets = await assets().find({ tournamentId: id }).sort({ _id: 1 }).toArray();
    return {
      ...tournament,
      published: document.published !== false,
      roundsLocked: document.roundsLocked === true,
      standingsStatus: document.standingsStatus || 'LIVE',
      publishedSnapshotVersion: document.publishedSnapshotVersion ?? null,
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

  async function listAllTournaments() {
    const documents = await tournaments().find({}).sort({ startsAt: 1 }).toArray();
    return documents.map((document) => ({
      ...listTournamentById(document, now()),
      published: document.published !== false,
      roundsLocked: document.roundsLocked === true,
      standingsStatus: document.standingsStatus || 'LIVE',
      publishedSnapshotVersion: document.publishedSnapshotVersion ?? null
    }));
  }

  async function updateTournament(id, updates) {
    const result = await tournaments().updateOne({ _id: id }, { $set: updates });
    return result.matchedCount > 0;
  }

  async function publishTournament(id) {
    return updateTournament(id, { published: true });
  }

  async function unpublishTournament(id) {
    return updateTournament(id, { published: false });
  }

  async function cancelTournament(id, actorId, reason) {
    const timestamp = now();
    const cleanReason = String(reason || '').trim();
    const result = await tournaments().updateOne(
      { _id: id, cancelled: { $ne: true } },
      {
        $set: {
          cancelled: true,
          cancelledAt: timestamp,
          cancelledBy: actorId,
          cancellationReason: cleanReason
        }
      }
    );
    return result.matchedCount > 0;
  }

  async function replaceTournamentAssets(id, files) {
    return withTransaction(async (session) => {
      const tournament = await tournaments().findOne({ _id: id }, { session, projection: { _id: 1 } });
      if (!tournament) return false;
      await assets().deleteMany({ tournamentId: id }, { session });
      for (const file of files) {
        await assets().insertOne({ _id: await allocateId('tournament_assets'), tournamentId: id, kind: file.kind, name: file.name, mimeType: file.mimeType, content: file.content }, { session });
      }
      return true;
    });
  }

  async function getAsset(id) {
    const asset = await assets().findOne({ _id: id });
    if (!asset) return null;
    const tournament = await tournaments().findOne(
      { _id: asset.tournamentId },
      { projection: { _id: 1 } }
    );
    if (!tournament) return null;
    const visibility = await tournaments().findOne({ _id: asset.tournamentId }, { projection: { published: 1 } });
    if (visibility?.published === false) return null;
    return asset;
  }

  return { createTournament, listTournaments, getTournament, getAsset, findTournamentOwner, listAllTournaments, updateTournament, publishTournament, unpublishTournament, cancelTournament, replaceTournamentAssets };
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
    endsAt: document.endsAt ? document.endsAt.toISOString().slice(0, 19) + 'Z' : null,
    tournamentType: document.tournamentType,
    ratingCategory: document.ratingCategory,
    format: document.format,
    registrationOpensAt: document.registrationOpensAt ? document.registrationOpensAt.toISOString().slice(0, 19) + 'Z' : null,
    registrationClosesAt: document.registrationClosesAt ? document.registrationClosesAt.toISOString().slice(0, 19) + 'Z' : null,
    maxParticipants: document.maxParticipants,
    entryFee: document.entryFee,
    upiPaymentInstructions: document.upiPaymentInstructions,
    totalRounds: document.totalRounds,
    timeControlMinutes: document.timeControlMinutes,
    incrementSeconds: document.incrementSeconds,
    defaultArrivalGraceMinutes: document.defaultArrivalGraceMinutes,
    ageCategories: document.ageCategories,
    sections: document.sections,
    ratingEligibility: document.ratingEligibility,
    requireAadhaar: document.requireAadhaar !== false,
    requireStateAssociationId: document.requireStateAssociationId === true,
    allowedScores: normalizeAllowedScores(document.allowedScores),
    cancelled: document.cancelled === true,
    cancelledAt: document.cancelledAt ? new Date(document.cancelledAt).toISOString().slice(0, 19) + 'Z' : null,
    cancellationReason: document.cancellationReason || null,
    upcoming: document.startsAt >= timestamp
  };
}

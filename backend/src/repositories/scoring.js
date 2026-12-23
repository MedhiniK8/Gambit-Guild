import { getMongoClient, getMongoDatabase } from '../mongoClient.js';
import { generateId } from '../idGenerator.js';
import { REGISTRATION_STATUS } from './registrations.js';
import { normalizeAllowedScores } from '../tournamentValidation.js';

export const ROUND_STATUS = Object.freeze({
  NOT_STARTED: 'NOT_STARTED',
  OPEN: 'OPEN',
  FINALIZED: 'FINALIZED'
});

export const STANDINGS_STATUS = Object.freeze({
  LIVE: 'LIVE',
  PENDING_FINAL_REVIEW: 'PENDING_FINAL_REVIEW',
  PUBLISHED: 'PUBLISHED'
});

export const ALLOWED_SCORES = new Set([0, 0.5, 1]);
const SCORABLE_PARTICIPANT_STATUSES = new Set([
  REGISTRATION_STATUS.VERIFIED,
  REGISTRATION_STATUS.WITHDRAWN,
  REGISTRATION_STATUS.DISQUALIFIED
]);

export function createScoringRepository({
  getDatabase = getMongoDatabase,
  getClient = getMongoClient,
  allocateId = generateId,
  now = () => new Date()
} = {}) {
  const tournaments = () => getDatabase().collection('tournaments');
  const registrations = () => getDatabase().collection('registrations');
  const rounds = () => getDatabase().collection('rounds');
  const roundScores = () => getDatabase().collection('round_scores');
  const snapshots = () => getDatabase().collection('standings_snapshots');

  const withTransaction = async (operation) => {
    const session = getClient().startSession();
    try {
      return await session.withTransaction(() => operation(session));
    } finally {
      await session.endSession();
    }
  };

  async function ensureRoundsInitialized(tournament) {
    const total = Number(tournament.totalRounds || 0);
    if (!Number.isSafeInteger(total) || total < 1) return [];
    const existing = await rounds().find({ tournamentId: tournament._id ?? tournament.id }).sort({ roundNumber: 1 }).toArray();
    if (existing.length === total) return existing;
    const tournamentId = tournament._id ?? tournament.id;
    const existingNumbers = new Set(existing.map((r) => r.roundNumber));
    const timestamp = now();
    for (let r = 1; r <= total; r += 1) {
      if (existingNumbers.has(r)) continue;
      const id = await allocateId('rounds');
      try {
        await rounds().insertOne({
          _id: id,
          tournamentId,
          roundNumber: r,
          status: ROUND_STATUS.NOT_STARTED,
          openedAt: null,
          openedBy: null,
          finalizedAt: null,
          finalizedBy: null,
          createdAt: timestamp,
          updatedAt: timestamp
        });
      } catch (error) {
        if (error?.code !== 11000) throw error;
      }
    }
    return rounds().find({ tournamentId }).sort({ roundNumber: 1 }).toArray();
  }

  async function listRounds(tournamentId) {
    const t = await tournaments().findOne({ _id: tournamentId });
    if (!t) return null;
    if (!t.totalRounds || t.totalRounds < 1) return [];
    return ensureRoundsInitialized(t);
  }

  async function openRound(tournamentId, roundNumber, actorId) {
    const t = await tournaments().findOne({ _id: tournamentId });
    if (!t) return { missing: true };
    if (t.cancelled) return { error: 'Cannot open rounds for a cancelled tournament.' };
    if (!Number.isSafeInteger(t.totalRounds) || t.totalRounds < 1) {
      return { error: 'Configure totalRounds before opening a round.' };
    }
    if (!Number.isSafeInteger(roundNumber) || roundNumber < 1 || roundNumber > t.totalRounds) {
      return { error: 'Invalid round number for this tournament.' };
    }
    await ensureRoundsInitialized(t);
    const round = await rounds().findOne({ tournamentId, roundNumber });
    if (!round) return { missing: true };
    if (round.status === ROUND_STATUS.FINALIZED) {
      return { error: 'Finalized rounds cannot be reopened.' };
    }
    if (round.status === ROUND_STATUS.OPEN) {
      return { error: 'Round is already open for score entry.' };
    }
    if (roundNumber > 1) {
      const prev = await rounds().findOne({ tournamentId, roundNumber: roundNumber - 1 });
      if (prev && prev.status !== ROUND_STATUS.FINALIZED) {
        return { error: `Round ${roundNumber - 1} must be finalized before opening Round ${roundNumber}.` };
      }
    }
    const timestamp = now();
    const lockedChanged = roundNumber === 1 && t.roundsLocked !== true;
    await withTransaction(async (session) => {
      await rounds().updateOne(
        { _id: round._id, status: ROUND_STATUS.NOT_STARTED },
        { $set: { status: ROUND_STATUS.OPEN, openedAt: timestamp, openedBy: actorId, updatedAt: timestamp } },
        { session }
      );
      if (lockedChanged) {
        await tournaments().updateOne(
          { _id: tournamentId },
          { $set: { roundsLocked: true, standingsStatus: t.standingsStatus || STANDINGS_STATUS.LIVE } },
          { session }
        );
      }
    });
    return { ok: true, roundsLockedNow: lockedChanged };
  }

  async function finalizeRound(tournamentId, roundNumber, actorId) {
    const t = await tournaments().findOne({ _id: tournamentId });
    if (!t) return { missing: true };
    const round = await rounds().findOne({ tournamentId, roundNumber });
    if (!round) return { error: 'Round not found.' };
    if (round.status !== ROUND_STATUS.OPEN) {
      return { error: 'Only an open round can be finalized.' };
    }
    const timestamp = now();
    const isFinalRound = roundNumber === t.totalRounds;
    await withTransaction(async (session) => {
      await rounds().updateOne(
        { _id: round._id, status: ROUND_STATUS.OPEN },
        { $set: { status: ROUND_STATUS.FINALIZED, finalizedAt: timestamp, finalizedBy: actorId, updatedAt: timestamp } },
        { session }
      );
      if (isFinalRound && t.standingsStatus !== STANDINGS_STATUS.PUBLISHED) {
        await tournaments().updateOne(
          { _id: tournamentId },
          { $set: { standingsStatus: STANDINGS_STATUS.PENDING_FINAL_REVIEW } },
          { session }
        );
      }
    });
    return { ok: true, finalRoundFinalized: isFinalRound };
  }

  async function upsertScore({
    tournamentId,
    participantId,
    roundNumber,
    score,
    actorId,
    actorRole,
    reason = null,
    allowFinalizedCorrection = false
  }) {
    const t = await tournaments().findOne({ _id: tournamentId });
    if (!t) return { missing: true };
    if (t.cancelled) return { error: 'Cannot record scores for a cancelled tournament.' };
    const allowedScoresList = normalizeAllowedScores(t.allowedScores);
    const numericScore = Number(score);
    if (!Number.isFinite(numericScore) || !allowedScoresList.includes(numericScore)) {
      return { error: `Score must be one of: ${allowedScoresList.join(', ')}.` };
    }
    const round = await rounds().findOne({ tournamentId, roundNumber });
    if (!round) return { error: 'Round not found.' };
    if (round.status === ROUND_STATUS.NOT_STARTED) {
      return { error: 'Round has not started yet.' };
    }
    if (round.status === ROUND_STATUS.FINALIZED && !allowFinalizedCorrection) {
      return { error: 'Finalized round scores can only be corrected by Organizer or Chief Arbiter.' };
    }

    const participant = await registrations().findOne({ tournamentId, playerId: participantId });
    if (!participant || !SCORABLE_PARTICIPANT_STATUSES.has(participant.status)) {
      return { error: 'Approved participant not found.' };
    }
    if (participant.status !== REGISTRATION_STATUS.VERIFIED) {
      return { error: 'Scores cannot be entered for withdrawn or disqualified participants.' };
    }

    const existing = await roundScores().findOne({ tournamentId, participantId, roundNumber });
    const timestamp = now();
    if (existing) {
      const cleanReason = typeof reason === 'string' ? reason.trim() : '';
      if (cleanReason.length < 3) {
        return { error: 'A correction reason is required when editing an existing score.' };
      }
      await roundScores().updateOne(
        { _id: existing._id },
        {
          $set: {
            score: numericScore,
            previousScore: existing.score,
            newScore: numericScore,
            correctionReason: cleanReason,
            updatedBy: actorId,
            updatedByRole: actorRole,
            updatedAt: timestamp
          }
        }
      );
      return {
        ok: true,
        updated: true,
        previousScore: existing.score,
        newScore: numericScore,
        registrationId: participant._id
      };
    }

    const id = await allocateId('round_scores');
    await roundScores().insertOne({
      _id: id,
      tournamentId,
      participantId,
      registrationId: participant._id,
      roundNumber,
      score: numericScore,
      previousScore: null,
      newScore: numericScore,
      correctionReason: null,
      enteredBy: actorId,
      enteredByRole: actorRole,
      enteredAt: timestamp,
      updatedBy: actorId,
      updatedByRole: actorRole,
      updatedAt: timestamp
    });
    return {
      ok: true,
      updated: false,
      previousScore: null,
      newScore: numericScore,
      registrationId: participant._id
    };
  }

  async function getLiveStandings(tournamentId, { ageCategory = null } = {}) {
    const t = await tournaments().findOne({ _id: tournamentId });
    if (!t) return null;
    const allParticipants = await registrations().find({
      tournamentId,
      status: { $in: [...SCORABLE_PARTICIPANT_STATUSES] }
    }).sort({ _id: 1 }).toArray();

    const filteredParticipants = ageCategory
      ? allParticipants.filter((p) => p.ageCategory === ageCategory)
      : allParticipants;

    const scores = await roundScores().find({ tournamentId }).sort({ roundNumber: 1 }).toArray();
    const scoreMap = new Map();
    for (const s of scores) {
      if (!scoreMap.has(s.participantId)) scoreMap.set(s.participantId, {});
      scoreMap.get(s.participantId)[s.roundNumber] = s.score;
    }

    const totalRounds = Number(t.totalRounds || 0);
    const rows = filteredParticipants.map((p) => {
      const byRound = scoreMap.get(p.playerId) || {};
      const roundScoreList = [];
      let totalPoints = 0;
      for (let r = 1; r <= totalRounds; r += 1) {
        const val = byRound[r] !== undefined ? byRound[r] : null;
        if (val !== null) totalPoints += val;
        roundScoreList.push({ roundNumber: r, score: val });
      }
      return {
        participantId: p.playerId,
        registrationId: p._id,
        fullName: p.fullName,
        ageCategory: p.ageCategory || null,
        section: p.selectedSection || null,
        status: p.status,
        roundScores: roundScoreList,
        totalPoints,
        manualFinalRank: Number.isSafeInteger(p.manualFinalRank) ? p.manualFinalRank : null
      };
    });

    rows.sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (a.manualFinalRank !== null && b.manualFinalRank !== null) return a.manualFinalRank - b.manualFinalRank;
      if (a.manualFinalRank !== null) return -1;
      if (b.manualFinalRank !== null) return 1;
      return a.registrationId - b.registrationId;
    });

    const pointCounts = new Map();
    for (const row of rows) {
      pointCounts.set(row.totalPoints, (pointCounts.get(row.totalPoints) || 0) + 1);
    }

    let currentGroup = 0;
    let lastTiedPoints = null;
    const standings = rows.map((row, index) => {
      const isTied = (pointCounts.get(row.totalPoints) || 0) > 1;
      let tieGroup = null;
      if (isTied) {
        if (lastTiedPoints !== row.totalPoints) {
          currentGroup += 1;
          lastTiedPoints = row.totalPoints;
        }
        tieGroup = currentGroup;
      }
      return {
        ...row,
        rank: row.manualFinalRank || (index + 1),
        isTied,
        tieGroup
      };
    });

    const roundDocs = await ensureRoundsInitialized(t);
    return {
      tournamentId,
      tournamentName: t.name,
      totalRounds,
      roundsLocked: Boolean(t.roundsLocked),
      standingsStatus: t.standingsStatus || STANDINGS_STATUS.LIVE,
      allowedScores: normalizeAllowedScores(t.allowedScores),
      rounds: roundDocs,
      standings
    };
  }

  async function saveManualTieBreaks({ tournamentId, rankings, actorId, actorRole, reason }) {
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (cleanReason.length < 3) return { error: 'A tie-break adjustment reason is required.' };
    const t = await tournaments().findOne({ _id: tournamentId });
    if (!t) return { missing: true };
    const roundDocs = await rounds().find({ tournamentId }).toArray();
    const finalRound = roundDocs.find((r) => r.roundNumber === t.totalRounds);
    if (!finalRound || finalRound.status !== ROUND_STATUS.FINALIZED) {
      return { error: 'Final round must be finalized before manual tie-break ordering.' };
    }
    if (!Array.isArray(rankings) || !rankings.length) {
      return { error: 'Provide manual final rank assignments.' };
    }

    const participants = await registrations().find({
      tournamentId,
      status: { $in: [...SCORABLE_PARTICIPANT_STATUSES] }
    }).toArray();
    const byPlayerId = new Map(participants.map((p) => [p.playerId, p]));
    const seenRanks = new Set();
    const seenParticipants = new Set();

    for (const entry of rankings) {
      const pid = Number(entry?.participantId);
      const rank = Number(entry?.manualFinalRank);
      if (!byPlayerId.has(pid) || seenParticipants.has(pid)) {
        return { error: 'Invalid or duplicate participant in ranking.' };
      }
      if (!Number.isSafeInteger(rank) || rank < 1 || seenRanks.has(rank)) {
        return { error: 'Manual final ranks must be unique positive integers.' };
      }
      seenParticipants.add(pid);
      seenRanks.add(rank);
    }

    const timestamp = now();
    const previousRanks = participants.map((p) => ({
      participantId: p.playerId,
      manualFinalRank: p.manualFinalRank ?? null
    }));

    await withTransaction(async (session) => {
      for (const entry of rankings) {
        const pid = Number(entry.participantId);
        const rank = Number(entry.manualFinalRank);
        const current = byPlayerId.get(pid);
        await registrations().updateOne(
          { _id: current._id },
          {
            $set: { manualFinalRank: rank, updatedAt: timestamp },
            $push: {
              manualRankHistory: {
                previousRank: current.manualFinalRank ?? null,
                newRank: rank,
                reason: cleanReason,
                actorId,
                actorRole,
                changedAt: timestamp
              }
            }
          },
          { session }
        );
      }
    });

    return { ok: true, previousRanks, newRanks: rankings };
  }

  async function publishFinalStandings({ tournamentId, actorId, actorRole, republish = false, reason = null }) {
    const t = await tournaments().findOne({ _id: tournamentId });
    if (!t) return { missing: true };
    const roundDocs = await rounds().find({ tournamentId }).toArray();
    const finalRound = roundDocs.find((r) => r.roundNumber === t.totalRounds);
    if (!finalRound || finalRound.status !== ROUND_STATUS.FINALIZED) {
      return { error: 'Final round must be finalized before publishing final standings.' };
    }
    const existingLatest = await snapshots().find({ tournamentId }).sort({ version: -1 }).limit(1).toArray();
    const latest = existingLatest[0] || null;
    if (latest && !republish) {
      return { error: 'Final standings are already published. Confirm republish with a reason to create a new version.', duplicate: true };
    }
    if (latest && republish && (!reason || String(reason).trim().length < 3)) {
      return { error: 'A reason is required to publish a new final standings version.' };
    }

    const live = await getLiveStandings(tournamentId);
    const version = latest ? latest.version + 1 : 1;
    const id = await allocateId('standings_snapshots');
    const timestamp = now();
    const snapshot = {
      _id: id,
      tournamentId,
      tournamentName: t.name,
      version,
      totalRounds: t.totalRounds,
      standings: live.standings.map((row, index) => ({
        finalRank: index + 1,
        manualFinalRank: row.manualFinalRank,
        participantId: row.participantId,
        registrationId: row.registrationId,
        fullName: row.fullName,
        ageCategory: row.ageCategory,
        section: row.section,
        status: row.status,
        roundScores: row.roundScores,
        totalPoints: row.totalPoints
      })),
      publishedBy: actorId,
      publishedByRole: actorRole,
      publishedAt: timestamp,
      reason: reason ? String(reason).trim() : null
    };

    await withTransaction(async (session) => {
      await snapshots().insertOne(snapshot, { session });
      await tournaments().updateOne(
        { _id: tournamentId },
        { $set: { standingsStatus: STANDINGS_STATUS.PUBLISHED, publishedSnapshotVersion: version } },
        { session }
      );
    });

    return { ok: true, snapshot };
  }

  async function getPublishedStandings(tournamentId) {
    const list = await snapshots().find({ tournamentId }).sort({ version: -1 }).limit(1).toArray();
    return list[0] || null;
  }

  function listPublishedVersions(tournamentId) {
    return snapshots().find({ tournamentId }).sort({ version: -1 }).toArray();
  }

  return {
    listRounds,
    openRound,
    finalizeRound,
    upsertScore,
    getLiveStandings,
    saveManualTieBreaks,
    publishFinalStandings,
    getPublishedStandings,
    listPublishedVersions
  };
}

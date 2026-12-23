import { getMongoDatabase } from '../mongoClient.js';
import { generateId } from '../idGenerator.js';

export const RETENTION_STATUS = Object.freeze({
  PENDING: 'PENDING',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED'
});

export function addOneMonth(date) {
  const result = new Date(date);
  const originalDay = result.getUTCDate();
  result.setUTCMonth(result.getUTCMonth() + 1);
  if (result.getUTCDate() !== originalDay) {
    result.setUTCDate(0);
  }
  return result;
}

export function createRetentionRepository({
  getDatabase = getMongoDatabase,
  allocateId = generateId,
  now = () => new Date(),
  staleLockMs = 5 * 60 * 1000,
  auditLogs = null
} = {}) {
  const tournaments = () => getDatabase().collection('tournaments');
  const registrations = () => getDatabase().collection('registrations');
  const documents = () => getDatabase().collection('registration_documents');
  const jobs = () => getDatabase().collection('retention_jobs');

  function eligibilityDateFor(tournament) {
    const endRef = tournament.endsAt || tournament.startsAt;
    return endRef ? addOneMonth(new Date(endRef)) : null;
  }

  async function listEligibleTournaments() {
    const current = now();
    const all = await tournaments().find({}).toArray();
    return all.filter((t) => {
      const eligibleAt = eligibilityDateFor(t);
      return eligibleAt && current >= eligibleAt;
    });
  }

  async function acquireJobLock(tournamentId, eligibleAt) {
    const current = now();
    const staleBefore = new Date(current.getTime() - staleLockMs);
    const existing = await jobs().findOne({ tournamentId });
    if (!existing) {
      const id = await allocateId('retention_jobs');
      try {
        await jobs().insertOne({
          _id: id,
          tournamentId,
          eligibleAt,
          status: RETENTION_STATUS.RUNNING,
          attempts: 1,
          deletedCount: 0,
          lastError: null,
          lockedAt: current,
          completedAt: null,
          createdAt: current,
          updatedAt: current
        });
        return { acquired: true, id };
      } catch (error) {
        if (error?.code === 11000) return { acquired: false, reason: 'concurrent' };
        throw error;
      }
    }
    if (existing.status === RETENTION_STATUS.COMPLETED) {
      return { acquired: false, reason: 'already_completed', job: existing };
    }
    if (existing.status === RETENTION_STATUS.RUNNING && existing.lockedAt && new Date(existing.lockedAt) > staleBefore) {
      return { acquired: false, reason: 'in_progress', job: existing };
    }
    const claimed = await jobs().updateOne(
      { _id: existing._id, status: existing.status },
      {
        $set: {
          status: RETENTION_STATUS.RUNNING,
          lockedAt: current,
          updatedAt: current,
          lastError: null
        },
        $inc: { attempts: 1 }
      }
    );
    return claimed.matchedCount === 1
      ? { acquired: true, id: existing._id }
      : { acquired: false, reason: 'concurrent' };
  }

  async function runForTournament(tournamentId) {
    const t = await tournaments().findOne({ _id: tournamentId });
    if (!t) return { missing: true };
    const eligibleAt = eligibilityDateFor(t);
    const current = now();
    if (!eligibleAt || current < eligibleAt) {
      return { skipped: true, reason: 'not_yet_eligible', eligibleAt };
    }

    const lock = await acquireJobLock(tournamentId, eligibleAt);
    if (!lock.acquired) {
      return { skipped: true, reason: lock.reason, job: lock.job };
    }

    try {
      const deleted = await documents().deleteMany({ tournamentId });
      const deletedCount = deleted.deletedCount ?? 0;
      const regs = await registrations().find({ tournamentId }).toArray();
      const purgeTime = now();
      for (const reg of regs) {
        const updatedDocs = (reg.documents || []).map((doc) => ({ ...doc, purgedAt: doc.purgedAt || purgeTime }));
        await registrations().updateOne(
          { _id: reg._id },
          { $set: { documents: updatedDocs, documentsPurgedAt: reg.documentsPurgedAt || purgeTime } }
        );
      }
      await jobs().updateOne(
        { _id: lock.id },
        {
          $set: {
            status: RETENTION_STATUS.COMPLETED,
            deletedCount,
            lastError: null,
            lockedAt: null,
            completedAt: purgeTime,
            updatedAt: purgeTime
          }
        }
      );
      if (auditLogs) {
        await auditLogs.append({
          tournamentId,
          actorId: 0,
          actorRole: 'SYSTEM_RETENTION',
          actionType: 'DOCUMENT_RETENTION_COMPLETED',
          targetEntity: { type: 'retention_job', id: lock.id, tournamentId },
          previousValue: null,
          newValue: { deletedCount, completedAt: purgeTime },
          reason: 'One-month post-tournament sensitive document retention.'
        }).catch(() => {});
      }
      return { ok: true, tournamentId, deletedCount };
    } catch (error) {
      const failTime = now();
      const errorMessage = error?.message || 'Retention cleanup failed.';
      await jobs().updateOne(
        { _id: lock.id },
        {
          $set: {
            status: RETENTION_STATUS.FAILED,
            lastError: errorMessage,
            lockedAt: null,
            updatedAt: failTime
          }
        }
      );
      if (auditLogs) {
        await auditLogs.append({
          tournamentId,
          actorId: 0,
          actorRole: 'SYSTEM_RETENTION',
          actionType: 'DOCUMENT_RETENTION_FAILED',
          targetEntity: { type: 'retention_job', id: lock.id, tournamentId },
          previousValue: null,
          newValue: { error: errorMessage },
          reason: 'Automatic sensitive document retention encountered an error.'
        }).catch(() => {});
      }
      return { error: errorMessage, tournamentId };
    }
  }

  async function runEligibleJobs() {
    const eligible = await listEligibleTournaments();
    const results = [];
    for (const t of eligible) {
      results.push(await runForTournament(t._id));
    }
    return results;
  }

  function listJobs() {
    return jobs().find({}).sort({ updatedAt: -1, _id: -1 }).toArray();
  }

  return {
    eligibilityDateFor,
    listEligibleTournaments,
    runForTournament,
    runEligibleJobs,
    listJobs
  };
}

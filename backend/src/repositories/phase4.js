import { getMongoDatabase, getMongoClient } from '../mongoClient.js';
import { generateId } from '../idGenerator.js';

export const RELATIONSHIP_STATUS = Object.freeze({
  PENDING: 'PENDING',
  ACTIVE: 'ACTIVE',
  REJECTED: 'REJECTED',
  REVOKED: 'REVOKED'
});
export const APPOINTMENT_STATUS = Object.freeze({
  ACTIVE: 'ACTIVE',
  REVOKED: 'REVOKED'
});
export const APPOINTMENT_ROLES = Object.freeze({
  ARBITER: 'ARBITER',
  CHIEF_ARBITER: 'CHIEF_ARBITER'
});

const SUPPORTED_APPOINTMENT_ROLES = new Set(Object.values(APPOINTMENT_ROLES));
const RELATIONSHIP_CONFLICT_MESSAGE = 'A pending or active relationship already exists.';
const APPOINTMENT_CONFLICT_MESSAGE = 'This account already has an active appointment for this tournament.';

export function createPhase4Repository({
  getDatabase = getMongoDatabase,
  getClient = getMongoClient,
  allocateId = generateId,
  now = () => new Date()
} = {}) {
  const db = () => getDatabase();
  const relationships = () => db().collection('parent_child_relationships');
  const appointments = () => db().collection('staff_appointments');
  const staffRequests = () => db().collection('staff_requests');

  const withTransaction = async (operation) => {
    const session = getClient().startSession();
    try {
      return await session.withTransaction(() => operation(session));
    } finally {
      await session.endSession();
    }
  };

  const activePair = (parentId, childId) => ({
    parentId,
    childId,
    status: { $in: [RELATIONSHIP_STATUS.PENDING, RELATIONSHIP_STATUS.ACTIVE] }
  });

  return {
    async requestRelationship(parentId, childId) {
      if (parentId === childId) return { error: 'An account cannot be linked to itself.' };
      const existing = await relationships().findOne(activePair(parentId, childId));
      if (existing) return { error: RELATIONSHIP_CONFLICT_MESSAGE };
      const id = await allocateId('parent_child_relationships');
      const timestamp = now();
      try {
        await relationships().insertOne({
          _id: id,
          parentId,
          childId,
          status: RELATIONSHIP_STATUS.PENDING,
          requestedAt: timestamp,
          respondedAt: null,
          revokedAt: null,
          createdAt: timestamp,
          updatedAt: timestamp
        });
      } catch (error) {
        if (error?.code === 11000) return { error: RELATIONSHIP_CONFLICT_MESSAGE };
        throw error;
      }
      return { id };
    },

    listForParent(parentId) {
      return relationships().find({ parentId }).sort({ updatedAt: -1 }).toArray();
    },

    listForChild(childId) {
      return relationships().find({ childId }).sort({ updatedAt: -1 }).toArray();
    },

    async hasActiveRelationship(parentId, childId) {
      return Boolean(await relationships().findOne({ parentId, childId, status: RELATIONSHIP_STATUS.ACTIVE }));
    },

    async decideRelationship(id, childId, status) {
      if (![RELATIONSHIP_STATUS.ACTIVE, RELATIONSHIP_STATUS.REJECTED].includes(status)) {
        return { error: 'Invalid relationship decision.' };
      }
      const timestamp = now();
      const result = await relationships().updateOne(
        { _id: id, childId, status: RELATIONSHIP_STATUS.PENDING },
        { $set: { status, respondedAt: timestamp, updatedAt: timestamp } }
      );
      return result.matchedCount === 1 ? { ok: true } : { missing: true };
    },

    async revokeRelationship(id, actorId) {
      const timestamp = now();
      const result = await relationships().updateOne(
        { _id: id, $or: [{ parentId: actorId }, { childId: actorId }], status: RELATIONSHIP_STATUS.ACTIVE },
        { $set: { status: RELATIONSHIP_STATUS.REVOKED, revokedBy: actorId, revokedAt: timestamp, updatedAt: timestamp } }
      );
      return result.matchedCount === 1 ? { ok: true } : { missing: true };
    },

    listAppointments(tournamentId) {
      return appointments().find({ tournamentId }).sort({ status: 1, role: 1, appointedAt: 1 }).toArray();
    },

    listActiveAppointmentsForUser(accountId) {
      return appointments().find({ accountId, status: APPOINTMENT_STATUS.ACTIVE }).sort({ appointedAt: -1 }).toArray();
    },

    async appoint(tournamentId, accountId, role, appointedBy) {
      if (!SUPPORTED_APPOINTMENT_ROLES.has(role)) return { error: 'Invalid appointment role.', invalidRole: true };
      const active = await appointments().findOne({ tournamentId, accountId, status: APPOINTMENT_STATUS.ACTIVE });
      if (active) return { error: APPOINTMENT_CONFLICT_MESSAGE };
      const id = await allocateId('staff_appointments');
      const timestamp = now();
      try {
        await appointments().insertOne({
          _id: id,
          tournamentId,
          accountId,
          role,
          status: APPOINTMENT_STATUS.ACTIVE,
          appointedBy,
          appointedAt: timestamp,
          revokedBy: null,
          revokedAt: null
        });
      } catch (error) {
        if (error?.code === 11000) return { error: APPOINTMENT_CONFLICT_MESSAGE };
        throw error;
      }
      return { id };
    },

    async revokeAppointment(id, tournamentId, actorId) {
      const existing = await appointments().findOne({ _id: id, tournamentId, status: APPOINTMENT_STATUS.ACTIVE });
      if (!existing) return { missing: true };
      const result = await appointments().updateOne(
        { _id: id, tournamentId, status: APPOINTMENT_STATUS.ACTIVE },
        { $set: { status: APPOINTMENT_STATUS.REVOKED, revokedBy: actorId, revokedAt: now() } }
      );
      return result.matchedCount === 1 ? { ok: true, appointment: existing } : { missing: true };
    },

    async requireReverificationForChild(childId, { session = null, reason = 'CHILD_EMAIL_CHANGED' } = {}) {
      const findOptions = session ? { session } : undefined;
      const activeLinks = await relationships()
        .find({ childId, status: RELATIONSHIP_STATUS.ACTIVE }, findOptions)
        .toArray();
      if (!activeLinks.length) return [];
      const timestamp = now();
      await relationships().updateMany(
        { childId, status: RELATIONSHIP_STATUS.ACTIVE },
        {
          $set: {
            status: RELATIONSHIP_STATUS.PENDING,
            respondedAt: null,
            reverificationRequiredAt: timestamp,
            reverifiedFromStatus: RELATIONSHIP_STATUS.ACTIVE,
            reverificationReason: reason,
            updatedAt: timestamp
          }
        },
        findOptions
      );
      return activeLinks;
    },

    async changeAppointment(id, tournamentId, accountId, role, actorId) {
      if (!SUPPORTED_APPOINTMENT_ROLES.has(role)) return { error: 'Invalid appointment role.', invalidRole: true };
      try {
        return await withTransaction(async (session) => {
          const current = await appointments().findOne(
            { _id: id, tournamentId, status: APPOINTMENT_STATUS.ACTIVE },
            { session }
          );
          if (!current) return { missing: true };
          const duplicate = await appointments().findOne(
            { tournamentId, accountId, status: APPOINTMENT_STATUS.ACTIVE, _id: { $ne: id } },
            { session }
          );
          if (duplicate) return { error: APPOINTMENT_CONFLICT_MESSAGE };
          const timestamp = now();
          const revoked = await appointments().updateOne(
            { _id: id, tournamentId, status: APPOINTMENT_STATUS.ACTIVE },
            { $set: { status: APPOINTMENT_STATUS.REVOKED, revokedBy: actorId, revokedAt: timestamp } },
            { session }
          );
          if (revoked.matchedCount !== 1) throw new Error('Appointment changed before replacement.');
          const replacementId = await allocateId('staff_appointments');
          await appointments().insertOne({
            _id: replacementId,
            tournamentId,
            accountId,
            role,
            status: APPOINTMENT_STATUS.ACTIVE,
            appointedBy: actorId,
            appointedAt: timestamp,
            revokedBy: null,
            revokedAt: null
          }, { session });
          return { ok: true, id: replacementId };
        });
      } catch (error) {
        if (error?.code === 11000) return { error: APPOINTMENT_CONFLICT_MESSAGE };
        throw error;
      }
    },

    getActiveAppointment(tournamentId, accountId) {
      return appointments().findOne({ tournamentId, accountId, status: APPOINTMENT_STATUS.ACTIVE });
    },

    listActiveParentIdsForChild(childId) {
      return relationships().find({ childId, status: RELATIONSHIP_STATUS.ACTIVE }).toArray().then((docs) => docs.map((d) => d.parentId));
    },

    listActiveStaffForTournament(tournamentId) {
      return appointments().find({ tournamentId, status: APPOINTMENT_STATUS.ACTIVE }).toArray();
    },

    listStaffRequestsForTournament(tournamentId) {
      return staffRequests().find({ tournamentId }).sort({ createdAt: -1, _id: -1 }).toArray();
    },

    listStaffInvitationsForUser(accountId) {
      return staffRequests().find({ accountId, kind: 'INVITATION' }).sort({ createdAt: -1, _id: -1 }).toArray();
    },

    listStaffApplicationsForUser(accountId) {
      return staffRequests().find({ accountId, kind: 'APPLICATION' }).sort({ createdAt: -1, _id: -1 }).toArray();
    },

    async createStaffRequest({ tournamentId, accountId, role, kind, createdBy }) {
      if (!SUPPORTED_APPOINTMENT_ROLES.has(role)) return { error: 'Invalid appointment role.', invalidRole: true };
      if (!['APPLICATION', 'INVITATION'].includes(kind)) return { error: 'Invalid request kind.', invalidRole: true };
      const active = await appointments().findOne({ tournamentId, accountId, status: APPOINTMENT_STATUS.ACTIVE });
      if (active) return { error: APPOINTMENT_CONFLICT_MESSAGE };
      const pending = await staffRequests().findOne({ tournamentId, accountId, kind, status: 'PENDING' });
      if (pending) return { error: `A pending ${kind.toLowerCase()} already exists for this tournament.` };
      const id = await allocateId('staff_requests');
      const timestamp = now();
      try {
        await staffRequests().insertOne({
          _id: id,
          tournamentId,
          accountId,
          role,
          kind,
          status: 'PENDING',
          createdBy,
          decidedBy: null,
          decidedAt: null,
          createdAt: timestamp,
          updatedAt: timestamp
        });
      } catch (error) {
        if (error?.code === 11000) return { error: `A pending ${kind.toLowerCase()} already exists for this tournament.` };
        throw error;
      }
      return { id };
    },

    async decideStaffRequest({ id, tournamentId = null, kind, decision, actorId, expectedAccountId = null }) {
      if (!['ACCEPTED', 'REJECTED'].includes(decision)) return { error: 'Invalid decision.', invalidDecision: true };
      return withTransaction(async (session) => {
        const filter = { _id: id, kind, status: 'PENDING', ...(tournamentId !== null ? { tournamentId } : {}), ...(expectedAccountId !== null ? { accountId: expectedAccountId } : {}) };
        const reqDoc = await staffRequests().findOne(filter, { session });
        if (!reqDoc) return { missing: true };
        const timestamp = now();
        let appointmentId = null;
        if (decision === 'ACCEPTED') {
          const active = await appointments().findOne({ tournamentId: reqDoc.tournamentId, accountId: reqDoc.accountId, status: APPOINTMENT_STATUS.ACTIVE }, { session });
          if (active) return { error: APPOINTMENT_CONFLICT_MESSAGE };
          appointmentId = await allocateId('staff_appointments');
          await appointments().insertOne({
            _id: appointmentId,
            tournamentId: reqDoc.tournamentId,
            accountId: reqDoc.accountId,
            role: reqDoc.role,
            source: kind,
            status: APPOINTMENT_STATUS.ACTIVE,
            appointedBy: kind === 'APPLICATION' ? actorId : reqDoc.createdBy,
            appointedAt: timestamp,
            revokedBy: null,
            revokedAt: null
          }, { session });
        }
        await staffRequests().updateOne(
          { _id: reqDoc._id, status: 'PENDING' },
          { $set: { status: decision, decidedBy: actorId, decidedAt: timestamp, updatedAt: timestamp } },
          { session }
        );
        return { ok: true, request: reqDoc, appointmentId };
      });
    },

    async assertOfficialMayScoreParticipant({
      tournamentId,
      accountId,
      participantId,
      role = APPOINTMENT_ROLES.ARBITER,
      registrations
    }) {
      if (!SUPPORTED_APPOINTMENT_ROLES.has(role)) {
        return { error: 'Unsupported appointment role.' };
      }
      const appointment = await this.getActiveAppointment(tournamentId, accountId);
      if (
        !appointment ||
        !SUPPORTED_APPOINTMENT_ROLES.has(appointment.role) ||
        (role === APPOINTMENT_ROLES.CHIEF_ARBITER && appointment.role !== APPOINTMENT_ROLES.CHIEF_ARBITER)
      ) {
        return { error: 'Active tournament staff appointment required.' };
      }
      if (Number(accountId) === Number(participantId)) {
        return { error: 'An official cannot score their own participation.' };
      }
      if (registrations && !(await registrations.findParticipant(tournamentId, participantId))) {
        return { error: 'Participant not found.' };
      }
      return { ok: true };
    }
  };
}

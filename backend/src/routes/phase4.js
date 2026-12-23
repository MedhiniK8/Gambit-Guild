import express from 'express';
import { ACCOUNT_ROLES } from '../auth/roles.js';
import { requireAccountRole, requireAnyAccountRole, requireOrganizer, parseTournamentId } from '../middleware/authorization.js';
import { APPOINTMENT_ROLES } from '../repositories/phase4.js';

const ELIGIBLE_STAFF_ROLES = new Set([
  ACCOUNT_ROLES.PLAYER,
  ACCOUNT_ROLES.ARBITER,
  ACCOUNT_ROLES.CHIEF_ARBITER
]);
const VALID_APPOINTMENT_ROLES = new Set(Object.values(APPOINTMENT_ROLES));
const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

function parsePositiveId(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') return parseTournamentId(value);
  return null;
}

export function createPhase4Router({ phase4, accounts, tournaments, registrations, auth, auditLogs = null, notifications = null }) {
  const router = express.Router();
  const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
  const parent = [auth, requireAccountRole(ACCOUNT_ROLES.PARENT)];
  const player = [auth, requireAccountRole(ACCOUNT_ROLES.PLAYER)];
  const organizer = [auth, requireOrganizer()];

  const enrichAppointment = async (appointment) => {
    const account = await accounts.findUserById(appointment.accountId);
    return {
      ...appointment,
      account: account
        ? { id: account._id, name: account.name, email: account.email, role: account.role }
        : null
    };
  };

  const enrichRelationship = async (relationship) => {
    const [parentAccount, childAccount] = await Promise.all([
      accounts.findUserById(relationship.parentId),
      accounts.findUserById(relationship.childId)
    ]);
    return {
      ...relationship,
      parent: parentAccount ? { id: parentAccount._id, name: parentAccount.name, email: parentAccount.email } : null,
      child: childAccount ? { id: childAccount._id, name: childAccount.name, email: childAccount.email } : null
    };
  };

  router.post('/parent/relationships', ...parent, asyncRoute(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const child = await accounts.findUserByEmail(email);
    if (!child || child.role !== ACCOUNT_ROLES.PLAYER) {
      return res.status(404).json({ error: 'Player account not found.' });
    }
    const result = await phase4.requestRelationship(req.user.id, child._id);
    if (result.error) return res.status(409).json({ error: result.error });
    if (notifications) {
      await notifications.createNotification({
        recipientId: child._id,
        senderId: req.user.id,
        type: 'PARENT_LINK_REQUEST',
        title: 'New Parent link request',
        message: `${req.user.name} requested to link as your Parent.`,
        relatedEntityType: 'relationship',
        relatedEntityId: result.id
      });
    }
    res.status(201).json({ id: result.id, status: 'PENDING' });
  }));

  router.get('/parent/relationships', ...parent, asyncRoute(async (req, res) => {
    const list = await phase4.listForParent(req.user.id);
    res.json({ relationships: await Promise.all(list.map(enrichRelationship)) });
  }));

  router.get('/parent/children/:childId/activity', ...parent, asyncRoute(async (req, res) => {
    const childId = parseTournamentId(req.params.childId);
    if (childId === null || !await phase4.hasActiveRelationship(req.user.id, childId)) {
      return res.status(404).json({ error: 'Linked child not found.' });
    }
    res.json({ activity: await registrations.listPermittedForParent(childId) });
  }));

  router.post('/parent/relationships/:id/revoke', ...parent, asyncRoute(async (req, res) => {
    const id = parseTournamentId(req.params.id);
    const list = id !== null ? await phase4.listForParent(req.user.id) : [];
    const existing = list.find((r) => r._id === id);
    const result = id === null ? { missing: true } : await phase4.revokeRelationship(id, req.user.id);
    if (result.missing) return res.status(404).json({ error: 'Relationship not found.' });
    if (notifications && existing) {
      await notifications.createNotification({
        recipientId: existing.childId,
        senderId: req.user.id,
        type: 'PARENT_LINK_REVOKED',
        title: 'Parent link revoked',
        message: `${req.user.name} revoked the Parent–Child link.`,
        relatedEntityType: 'relationship',
        relatedEntityId: id
      });
    }
    res.json({ message: 'Relationship revoked.' });
  }));

  router.get('/player/relationships', ...player, asyncRoute(async (req, res) => {
    const list = await phase4.listForChild(req.user.id);
    res.json({ relationships: await Promise.all(list.map(enrichRelationship)) });
  }));

  router.patch('/player/relationships/:id', ...player, asyncRoute(async (req, res) => {
    const id = parseTournamentId(req.params.id);
    const list = id !== null ? await phase4.listForChild(req.user.id) : [];
    const existing = list.find((r) => r._id === id);
    const result = id === null ? { missing: true } : await phase4.decideRelationship(id, req.user.id, req.body.status);
    if (result.error) return res.status(400).json({ error: result.error });
    if (result.missing) return res.status(404).json({ error: 'Relationship not found.' });
    if (notifications && existing) {
      await notifications.createNotification({
        recipientId: existing.parentId,
        senderId: req.user.id,
        type: req.body.status === 'ACTIVE' ? 'PARENT_LINK_ACCEPTED' : 'PARENT_LINK_REJECTED',
        title: req.body.status === 'ACTIVE' ? 'Parent link accepted' : 'Parent link rejected',
        message: `${req.user.name} ${req.body.status === 'ACTIVE' ? 'accepted' : 'rejected'} your Parent–Child link request.`,
        relatedEntityType: 'relationship',
        relatedEntityId: id
      });
    }
    res.json({ message: 'Relationship updated.' });
  }));

  router.post('/player/relationships/:id/revoke', ...player, asyncRoute(async (req, res) => {
    const id = parseTournamentId(req.params.id);
    const list = id !== null ? await phase4.listForChild(req.user.id) : [];
    const existing = list.find((r) => r._id === id);
    const result = id === null ? { missing: true } : await phase4.revokeRelationship(id, req.user.id);
    if (result.missing) return res.status(404).json({ error: 'Relationship not found.' });
    if (notifications && existing) {
      await notifications.createNotification({
        recipientId: existing.parentId,
        senderId: req.user.id,
        type: 'PARENT_LINK_REVOKED',
        title: 'Parent link revoked',
        message: `${req.user.name} revoked the Parent–Child link.`,
        relatedEntityType: 'relationship',
        relatedEntityId: id
      });
    }
    res.json({ message: 'Relationship revoked.' });
  }));

  router.get('/official/tournaments', auth, requireAnyAccountRole([ACCOUNT_ROLES.PLAYER, ACCOUNT_ROLES.ARBITER, ACCOUNT_ROLES.CHIEF_ARBITER]), asyncRoute(async (req, res) => {
    const appointments = await phase4.listActiveAppointmentsForUser(req.user.id);
    const enriched = await Promise.all(appointments.map(async (appointment) => {
      const tournament = typeof tournaments?.getTournament === 'function'
        ? await tournaments.getTournament(appointment.tournamentId, { publicOnly: false })
        : null;
      return {
        ...appointment,
        tournament: tournament
          ? {
              id: tournament.id,
              name: tournament.name,
              venue: tournament.venue,
              startsAt: tournament.startsAt,
              endsAt: tournament.endsAt ?? null,
              published: tournament.published !== false
            }
          : null
      };
    }));
    res.json({ appointments: enriched });
  }));

  router.get('/organizer/staff/lookup', ...organizer, asyncRoute(async (req, res) => {
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    const user = await accounts.findUserByEmail(email);
    if (!user) return res.status(404).json({ error: 'Account not found.' });
    if (!ELIGIBLE_STAFF_ROLES.has(user.role)) {
      return res.status(400).json({ error: 'Only Player, Arbiter or Chief Arbiter accounts may be appointed.' });
    }
    res.json({
      account: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role
      }
    });
  }));

  router.get('/organizer/tournaments/:id/staff', ...organizer, asyncRoute(async (req, res) => {
    const id = parseTournamentId(req.params.id);
    if (id === null || !await tournaments.findTournamentOwner(id)) {
      return res.status(404).json({ error: 'Tournament not found.' });
    }
    const appointments = await phase4.listAppointments(id);
    res.json({ appointments: await Promise.all(appointments.map(enrichAppointment)) });
  }));

  router.post('/organizer/tournaments/:id/staff', ...organizer, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null || !await tournaments.findTournamentOwner(tournamentId)) {
      return res.status(404).json({ error: 'Tournament not found.' });
    }
    const accountId = parsePositiveId(req.body.accountId);
    const role = req.body.role;
    if (accountId === null) {
      return res.status(400).json({ error: 'Invalid appointment details.' });
    }
    if (!VALID_APPOINTMENT_ROLES.has(role)) {
      return res.status(400).json({ error: 'Invalid appointment role.' });
    }
    const user = await accounts.findUserById(accountId);
    if (!user || !ELIGIBLE_STAFF_ROLES.has(user.role)) {
      return res.status(400).json({ error: 'Only Player, Arbiter or Chief Arbiter accounts may be appointed.' });
    }
    const result = await phase4.appoint(tournamentId, accountId, role, req.user.id);
    if (result.invalidRole) return res.status(400).json({ error: result.error });
    if (result.error) return res.status(409).json({ error: result.error });
    if (auditLogs) {
      await auditLogs.append({
        tournamentId,
        actorId: req.user.id,
        actorRole: ACCOUNT_ROLES.ORGANIZER,
        actionType: role === APPOINTMENT_ROLES.CHIEF_ARBITER ? 'CHIEF_ARBITER_APPOINTED' : 'ARBITER_APPOINTED',
        targetEntity: { type: 'staff_appointment', id: result.id, accountId },
        previousValue: null,
        newValue: { accountId, role }
      });
    }
    if (notifications) {
      await notifications.createNotification({
        recipientId: accountId,
        senderId: req.user.id,
        type: 'STAFF_APPOINTMENT',
        title: `Appointed as ${role === APPOINTMENT_ROLES.CHIEF_ARBITER ? 'Chief Arbiter' : 'Arbiter'}`,
        message: `You have been appointed as ${role === APPOINTMENT_ROLES.CHIEF_ARBITER ? 'Chief Arbiter' : 'Arbiter'} for Tournament #${tournamentId}.`,
        relatedEntityType: 'tournament',
        relatedEntityId: tournamentId
      });
    }
    res.status(201).json({ id: result.id, status: 'ACTIVE' });
  }));

  router.patch('/organizer/tournaments/:id/staff/:appointmentId/revoke', ...organizer, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    const appointmentId = parseTournamentId(req.params.appointmentId);
    const result = (tournamentId === null || appointmentId === null)
      ? { missing: true }
      : await phase4.revokeAppointment(appointmentId, tournamentId, req.user.id);
    if (result.missing) return res.status(404).json({ error: 'Appointment not found.' });
    if (auditLogs) {
      await auditLogs.append({
        tournamentId,
        actorId: req.user.id,
        actorRole: ACCOUNT_ROLES.ORGANIZER,
        actionType: 'STAFF_APPOINTMENT_REVOKED',
        targetEntity: { type: 'staff_appointment', id: appointmentId },
        previousValue: { status: 'ACTIVE' },
        newValue: { status: 'REVOKED' }
      });
    }
    if (notifications && result.appointment) {
      await notifications.createNotification({
        recipientId: result.appointment.accountId,
        senderId: req.user.id,
        type: 'STAFF_APPOINTMENT_REVOKED',
        title: 'Staff appointment revoked',
        message: `Your ${result.appointment.role === APPOINTMENT_ROLES.CHIEF_ARBITER ? 'Chief Arbiter' : 'Arbiter'} appointment for Tournament #${tournamentId} has been revoked.`,
        relatedEntityType: 'tournament',
        relatedEntityId: tournamentId,
        eventKey: `staff-revoke:${appointmentId}:${result.appointment.accountId}`
      });
    }
    res.json({ message: 'Appointment revoked.' });
  }));

  router.patch('/organizer/tournaments/:id/staff/:appointmentId/change', ...organizer, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    const appointmentId = parseTournamentId(req.params.appointmentId);
    const accountId = parsePositiveId(req.body.accountId);
    const role = req.body.role;
    if (tournamentId === null || appointmentId === null || accountId === null) {
      return res.status(400).json({ error: 'Invalid appointment details.' });
    }
    if (!VALID_APPOINTMENT_ROLES.has(role)) {
      return res.status(400).json({ error: 'Invalid appointment role.' });
    }
    const user = await accounts.findUserById(accountId);
    if (!user || !ELIGIBLE_STAFF_ROLES.has(user.role)) {
      return res.status(400).json({ error: 'Only Player, Arbiter or Chief Arbiter accounts may be appointed.' });
    }
    const result = await phase4.changeAppointment(appointmentId, tournamentId, accountId, role, req.user.id);
    if (result.invalidRole) return res.status(400).json({ error: result.error });
    if (result.error) return res.status(409).json({ error: result.error });
    if (result.missing) return res.status(404).json({ error: 'Appointment not found.' });
    if (auditLogs) {
      await auditLogs.append({
        tournamentId,
        actorId: req.user.id,
        actorRole: ACCOUNT_ROLES.ORGANIZER,
        actionType: 'STAFF_APPOINTMENT_CHANGED',
        targetEntity: { type: 'staff_appointment', id: result.id, previousId: appointmentId, accountId },
        previousValue: { appointmentId, status: 'ACTIVE' },
        newValue: { appointmentId: result.id, accountId, role, status: 'ACTIVE' }
      });
    }
    if (notifications) {
      await notifications.createNotification({
        recipientId: accountId,
        senderId: req.user.id,
        type: 'STAFF_APPOINTMENT_CHANGED',
        title: `Staff appointment updated`,
        message: `You are now appointed as ${role === APPOINTMENT_ROLES.CHIEF_ARBITER ? 'Chief Arbiter' : 'Arbiter'} for Tournament #${tournamentId}.`,
        relatedEntityType: 'tournament',
        relatedEntityId: tournamentId
      });
    }
    res.json({ id: result.id, status: 'ACTIVE', message: 'Appointment changed.' });
  }));

  // --- Staff Applications & Invitations (Baby §7) ---
  const eligibleOfficialRoles = [ACCOUNT_ROLES.PLAYER, ACCOUNT_ROLES.ARBITER, ACCOUNT_ROLES.CHIEF_ARBITER];

  router.post('/tournaments/:id/staff-applications', auth, requireAnyAccountRole(eligibleOfficialRoles, 'Only Player, Arbiter or Chief Arbiter accounts may apply.'), asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null || !(await tournaments.getTournament(tournamentId, { publicOnly: true }))) {
      return res.status(404).json({ error: 'Tournament not found.' });
    }
    const role = req.body?.role;
    if (!VALID_APPOINTMENT_ROLES.has(role)) return res.status(400).json({ error: 'Invalid appointment role.' });
    const result = await phase4.createStaffRequest({
      tournamentId,
      accountId: req.user.id,
      role,
      kind: 'APPLICATION',
      createdBy: req.user.id
    });
    if (result.invalidRole) return res.status(400).json({ error: result.error });
    if (result.error) return res.status(409).json({ error: result.error });
    if (notifications && accounts?.listOrganizerIds) {
      const orgIds = await accounts.listOrganizerIds();
      await notifications.notifyMany(orgIds, {
        senderId: req.user.id,
        type: 'STAFF_APPLICATION',
        title: `New staff application (${role === APPOINTMENT_ROLES.CHIEF_ARBITER ? 'Chief Arbiter' : 'Arbiter'})`,
        message: `${req.user.name} applied to serve for Tournament #${tournamentId}.`,
        relatedEntityType: 'tournament',
        relatedEntityId: tournamentId
      });
    }
    res.status(201).json({ id: result.id, status: 'PENDING' });
  }));

  router.get('/official/staff-requests', auth, requireAnyAccountRole(eligibleOfficialRoles), asyncRoute(async (req, res) => {
    const [applications, invitations] = await Promise.all([
      phase4.listStaffApplicationsForUser(req.user.id),
      phase4.listStaffInvitationsForUser(req.user.id)
    ]);
    const enrichReq = async (item) => {
      const t = typeof tournaments?.getTournament === 'function'
        ? await tournaments.getTournament(item.tournamentId, { publicOnly: false })
        : null;
      return { ...item, tournamentName: t?.name || `Tournament #${item.tournamentId}` };
    };
    res.json({
      applications: await Promise.all(applications.map(enrichReq)),
      invitations: await Promise.all(invitations.map(enrichReq))
    });
  }));

  router.patch('/official/staff-invitations/:requestId', auth, requireAnyAccountRole(eligibleOfficialRoles), asyncRoute(async (req, res) => {
    const requestId = parseTournamentId(req.params.requestId);
    const decision = req.body?.decision;
    if (requestId === null) return res.status(404).json({ error: 'Invitation not found.' });
    const result = await phase4.decideStaffRequest({
      id: requestId,
      kind: 'INVITATION',
      decision,
      actorId: req.user.id,
      expectedAccountId: req.user.id
    });
    if (result.invalidDecision) return res.status(400).json({ error: result.error });
    if (result.missing) return res.status(404).json({ error: 'Invitation not found.' });
    if (result.error) return res.status(409).json({ error: result.error });
    if (auditLogs && decision === 'ACCEPTED') {
      await auditLogs.append({
        tournamentId: result.request.tournamentId,
        actorId: req.user.id,
        actorRole: req.user.role,
        actionType: 'STAFF_INVITATION_ACCEPTED',
        targetEntity: { type: 'staff_appointment', id: result.appointmentId, accountId: req.user.id },
        previousValue: { status: 'PENDING' },
        newValue: { status: 'ACTIVE', role: result.request.role }
      });
    }
    if (notifications) {
      await notifications.createNotification({
        recipientId: result.request.createdBy,
        senderId: req.user.id,
        type: 'STAFF_INVITATION_RESPONSE',
        title: `Staff invitation ${decision === 'ACCEPTED' ? 'accepted' : 'declined'}`,
        message: `${req.user.name} ${decision === 'ACCEPTED' ? 'accepted' : 'declined'} your invitation for Tournament #${result.request.tournamentId}.`,
        relatedEntityType: 'tournament',
        relatedEntityId: result.request.tournamentId
      });
    }
    res.json({ message: `Invitation ${decision.toLowerCase()}.`, appointmentId: result.appointmentId });
  }));

  router.get('/organizer/tournaments/:id/staff-requests', ...organizer, asyncRoute(async (req, res) => {
    const id = parseTournamentId(req.params.id);
    if (id === null || !(await tournaments.findTournamentOwner(id))) {
      return res.status(404).json({ error: 'Tournament not found.' });
    }
    const items = await phase4.listStaffRequestsForTournament(id);
    res.json({ requests: await Promise.all(items.map(enrichAppointment)) });
  }));

  router.post('/organizer/tournaments/:id/staff-invitations', ...organizer, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null || !(await tournaments.findTournamentOwner(tournamentId))) {
      return res.status(404).json({ error: 'Tournament not found.' });
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const role = req.body?.role;
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (!VALID_APPOINTMENT_ROLES.has(role)) return res.status(400).json({ error: 'Invalid appointment role.' });
    const user = await accounts.findUserByEmail(email);
    if (!user) return res.status(404).json({ error: 'Account not found.' });
    if (!ELIGIBLE_STAFF_ROLES.has(user.role)) {
      return res.status(400).json({ error: 'Only Player, Arbiter or Chief Arbiter accounts may be invited.' });
    }
    const result = await phase4.createStaffRequest({
      tournamentId,
      accountId: user._id,
      role,
      kind: 'INVITATION',
      createdBy: req.user.id
    });
    if (result.invalidRole) return res.status(400).json({ error: result.error });
    if (result.error) return res.status(409).json({ error: result.error });
    if (notifications) {
      await notifications.createNotification({
        recipientId: user._id,
        senderId: req.user.id,
        type: 'STAFF_INVITATION',
        title: `Staff invitation (${role === APPOINTMENT_ROLES.CHIEF_ARBITER ? 'Chief Arbiter' : 'Arbiter'})`,
        message: `You were invited to serve as ${role === APPOINTMENT_ROLES.CHIEF_ARBITER ? 'Chief Arbiter' : 'Arbiter'} for Tournament #${tournamentId}.`,
        relatedEntityType: 'tournament',
        relatedEntityId: tournamentId
      });
    }
    res.status(201).json({ id: result.id, status: 'PENDING' });
  }));

  router.patch('/organizer/tournaments/:id/staff-applications/:requestId', ...organizer, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    const requestId = parseTournamentId(req.params.requestId);
    const decision = req.body?.decision;
    if (tournamentId === null || requestId === null) {
      return res.status(404).json({ error: 'Staff application not found.' });
    }
    const result = await phase4.decideStaffRequest({
      id: requestId,
      tournamentId,
      kind: 'APPLICATION',
      decision,
      actorId: req.user.id
    });
    if (result.invalidDecision) return res.status(400).json({ error: result.error });
    if (result.missing) return res.status(404).json({ error: 'Staff application not found.' });
    if (result.error) return res.status(409).json({ error: result.error });
    if (auditLogs && decision === 'ACCEPTED') {
      await auditLogs.append({
        tournamentId,
        actorId: req.user.id,
        actorRole: ACCOUNT_ROLES.ORGANIZER,
        actionType: result.request.role === APPOINTMENT_ROLES.CHIEF_ARBITER ? 'CHIEF_ARBITER_APPROVED' : 'ARBITER_APPROVED',
        targetEntity: { type: 'staff_appointment', id: result.appointmentId, accountId: result.request.accountId },
        previousValue: { applicationStatus: 'PENDING' },
        newValue: { status: 'ACTIVE', role: result.request.role }
      });
    }
    if (notifications) {
      await notifications.createNotification({
        recipientId: result.request.accountId,
        senderId: req.user.id,
        type: 'STAFF_APPLICATION_DECISION',
        title: `Staff application ${decision === 'ACCEPTED' ? 'approved' : 'rejected'}`,
        message: `Your staff application for Tournament #${tournamentId} was ${decision === 'ACCEPTED' ? 'approved' : 'rejected'}.`,
        relatedEntityType: 'tournament',
        relatedEntityId: tournamentId
      });
    }
    res.json({ message: `Application ${decision.toLowerCase()}.`, appointmentId: result.appointmentId });
  }));

  return router;
}

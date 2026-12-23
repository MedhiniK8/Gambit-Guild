import express from 'express';
import { ACCOUNT_ROLES } from '../auth/roles.js';
import { parseTournamentId, requireAccountRole, requireAnyAccountRole, requireOrganizer } from '../middleware/authorization.js';
import { DuplicateRegistrationError, REGISTRATION_STATUS } from '../repositories/registrations.js';
import { validateRegistrationDocuments, validateRegistrationInput } from '../registrationValidation.js';

const PARTICIPANT_ELIGIBLE_ROLES = [
  ACCOUNT_ROLES.PLAYER,
  ACCOUNT_ROLES.ORGANIZER,
  ACCOUNT_ROLES.ARBITER,
  ACCOUNT_ROLES.CHIEF_ARBITER
];

export function createRegistrationRouter({ registrations, tournaments, auth, now = () => new Date(), auditLogs = null, notifications = null, phase4 = null, accounts = null }) {
  const notifyRegistrationUpdate = async (reg, type, title, message) => {
    if (!notifications || !reg) return;
    await notifications.createNotification({
      recipientId: reg.playerId,
      type,
      title,
      message,
      relatedEntityType: 'registration',
      relatedEntityId: reg.id
    });
    if (phase4?.listActiveParentIdsForChild) {
      const parentIds = await phase4.listActiveParentIdsForChild(reg.playerId);
      await notifications.notifyMany(parentIds, {
        type: `CHILD_${type}`,
        title: `Linked child: ${title}`,
        message,
        relatedEntityType: 'registration',
        relatedEntityId: reg.id
      });
    }
  };
  const router = express.Router();
  const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
  const organizer = [auth, requireOrganizer()];

  router.post('/tournaments/:id/registrations', auth, requireAnyAccountRole(PARTICIPANT_ELIGIBLE_ROLES, 'Eligible participant account required.'), asyncRoute(async (req, res) => {
    if (!req.user.email_verified_at) return res.status(403).json({ error: 'Email verification is required before registration.' });
    const tournamentId = parseTournamentId(req.params.id); const tournament = tournamentId === null ? null : await tournaments.getTournament(tournamentId, { publicOnly: false });
    if (!tournament || !tournament.published) return res.status(404).json({ error: 'Tournament not found.' });
    if (tournament.cancelled) return res.status(409).json({ error: 'This tournament has been cancelled.' });
    const current = now();
    if (tournament.registrationOpensAt && current < new Date(tournament.registrationOpensAt)) return res.status(409).json({ error: 'Registration has not opened yet.' });
    if (isPastRegistrationDeadline(tournament, current)) return res.status(409).json({ error: 'Registration is closed.' });
    if (Number.isSafeInteger(tournament.maxParticipants) && tournament.maxParticipants > 0 && await registrations.countActive(tournamentId) >= tournament.maxParticipants) return res.status(409).json({ error: 'This tournament has reached its participant capacity.' });
    const input = validateRegistrationInput(req.body, tournament); if (input.error) return res.status(400).json({ error: input.error });
    const docs = validateRegistrationDocuments(req.body.documents, {
      paymentRequired: input.values.paymentRequired,
      requireAadhaar: tournament.requireAadhaar !== false,
      requireStateAssociationId: tournament.requireStateAssociationId === true
    });
    if (docs.error) return res.status(400).json({ error: docs.error });
    try { const id = await registrations.createRegistration({ tournamentId, tournamentName: tournament.name, playerId: req.user.id, values: input.values, files: docs.files }); if (notifications && accounts?.listOrganizerIds) { const orgIds = await accounts.listOrganizerIds(); await notifications.notifyMany(orgIds, { senderId: req.user.id, type: 'NEW_REGISTRATION', title: `New registration: ${tournament.name}`, message: `${input.values.fullName} submitted registration #${id}.`, relatedEntityType: 'registration', relatedEntityId: id }); } return res.status(201).json({ id, status: REGISTRATION_STATUS.PENDING, message: 'Registration submitted for review.' }); } catch (error) { if (error instanceof DuplicateRegistrationError) return res.status(409).json({ error: error.message }); throw error; }
  }));

  router.get('/my/registrations', auth, requireAnyAccountRole(PARTICIPANT_ELIGIBLE_ROLES, 'Eligible participant account required.'), asyncRoute(async (req, res) => { res.json({ registrations: await registrations.listForPlayer(req.user.id) }); }));
  router.get('/my/registrations/:id', auth, requireAnyAccountRole(PARTICIPANT_ELIGIBLE_ROLES, 'Eligible participant account required.'), asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const registration = id === null ? null : await registrations.findForPlayer(id, req.user.id); if (!registration) return res.status(404).json({ error: 'Registration not found.' }); res.json({ registration }); }));
  router.post('/my/registrations/:id/resubmit', auth, requireAnyAccountRole(PARTICIPANT_ELIGIBLE_ROLES, 'Eligible participant account required.'), asyncRoute(async (req, res) => {
    const id = parseTournamentId(req.params.id); const previous = id === null ? null : await registrations.getForPlayerEdit(id, req.user.id);
    if (!previous) return res.status(404).json({ error: 'Registration not found.' });
    if (previous.status !== REGISTRATION_STATUS.CLARIFICATION) return res.status(409).json({ error: 'Only clarification-requested registrations can be resubmitted.' });
    const tournament = await tournaments.getTournament(previous.tournamentId, { publicOnly: false }); if (!tournament || !tournament.published) return res.status(404).json({ error: 'Tournament not found.' });
    if (tournament.cancelled) return res.status(409).json({ error: 'This tournament has been cancelled.' });
    if (isPastRegistrationDeadline(tournament, now())) return res.status(409).json({ error: 'Registration deadline has passed. Clarification can no longer be resubmitted.' });
    const existingDocumentKinds = (previous.documents || []).map((doc) => doc.kind).filter(Boolean);
    const input = validateRegistrationInput(req.body, tournament); if (input.error) return res.status(400).json({ error: input.error }); const docs = validateRegistrationDocuments(req.body.documents ?? [], {
      paymentRequired: input.values.paymentRequired,
      requireAadhaar: tournament.requireAadhaar !== false,
      requireStateAssociationId: tournament.requireStateAssociationId === true,
      existingDocumentKinds
    }); if (docs.error) return res.status(400).json({ error: docs.error });
    const result = await registrations.updateClarification(id, req.user.id, input.values, docs.files); if (result.missing) return res.status(404).json({ error: 'Registration not found.' }); if (result.error) return res.status(409).json({ error: result.error });
    if (auditLogs) await auditLogs.append({ tournamentId: previous.tournamentId, actorId: req.user.id, actorRole: req.user.role, actionType: 'REGISTRATION_CLARIFICATION_RESUBMITTED', targetEntity: { type: 'registration', id }, previousValue: { status: previous.status }, newValue: { status: REGISTRATION_STATUS.PENDING } });
    if (notifications && accounts?.listOrganizerIds) { const orgIds = await accounts.listOrganizerIds(); await notifications.notifyMany(orgIds, { senderId: req.user.id, type: 'CLARIFICATION_RESUBMITTED', title: `Clarification resubmitted: ${previous.tournamentName || `Tournament #${previous.tournamentId}`}`, message: `${input.values.fullName} resubmitted registration #${id}.`, relatedEntityType: 'registration', relatedEntityId: id }); }
    return res.status(200).json({ id, status: REGISTRATION_STATUS.PENDING, message: 'Corrected registration resubmitted for review.' });
  }));

  router.get('/organizer/registrations', ...organizer, asyncRoute(async (req, res) => { const tournamentId = req.query.tournamentId ? parseTournamentId(req.query.tournamentId) : undefined; if (req.query.tournamentId && tournamentId === null) return res.status(400).json({ error: 'Invalid tournament ID.' }); res.json({ registrations: await registrations.listForOrganizer({ tournamentId, status: req.query.status, search: req.query.search }) }); }));
  router.get('/organizer/registrations/:id', ...organizer, asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const registration = id === null ? null : await registrations.getOrganizerRegistration(id); if (!registration) return res.status(404).json({ error: 'Registration not found.' }); res.json({ registration }); }));
  router.patch('/organizer/registrations/:id/payment', ...organizer, asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const reg = id === null ? null : await registrations.getOrganizerRegistration(id); if (id === null) return res.status(404).json({ error: 'Registration not found.' }); const result = await registrations.updatePayment(id, req.user.id, req.body.status, typeof req.body.reason === 'string' ? req.body.reason : ''); if (result.missing) return res.status(404).json({ error: 'Registration not found.' }); if (result.error) return res.status(400).json({ error: result.error }); if (!result.unchanged && reg) { if (auditLogs) await auditLogs.append({ tournamentId: reg.tournamentId, actorId: req.user.id, actorRole: ACCOUNT_ROLES.ORGANIZER, actionType: req.body.status === 'REJECTED' ? 'PAYMENT_REJECTED' : 'PAYMENT_VERIFIED', targetEntity: { type: 'registration', id }, previousValue: { paymentStatus: reg.paymentStatus }, newValue: { paymentStatus: req.body.status }, reason: typeof req.body.reason === 'string' ? req.body.reason : null }); await notifyRegistrationUpdate(reg, 'PAYMENT_STATUS_UPDATED', `Payment ${req.body.status === 'REJECTED' ? 'rejected' : 'verified'}`, typeof req.body.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : `Payment status updated to ${req.body.status}.`); } res.json({ message: result.unchanged ? 'No payment status change was needed.' : 'Payment status updated.' }); }));
  router.patch('/organizer/registrations/:id/approve', ...organizer, asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const reg = id === null ? null : await registrations.getOrganizerRegistration(id); const verify = registrations.verify || registrations.approve; const result = id === null ? { missing: true } : await verify(id, req.user.id); if (result.missing) return res.status(404).json({ error: 'Registration not found.' }); if (result.error) return res.status(409).json({ error: result.error }); if (auditLogs && reg) await auditLogs.append({ tournamentId: reg.tournamentId, actorId: req.user.id, actorRole: ACCOUNT_ROLES.ORGANIZER, actionType: 'REGISTRATION_VERIFIED', targetEntity: { type: 'registration', id }, previousValue: { status: reg.status }, newValue: { status: REGISTRATION_STATUS.VERIFIED } }); await notifyRegistrationUpdate(reg, 'REGISTRATION_VERIFIED', 'Registration verified', `Your registration for ${reg?.tournamentName || 'the tournament'} has been verified.`); res.json({ message: 'Registration verified.', status: REGISTRATION_STATUS.VERIFIED }); }));
  router.patch('/organizer/registrations/:id/verify', ...organizer, asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const reg = id === null ? null : await registrations.getOrganizerRegistration(id); const verify = registrations.verify || registrations.approve; const result = id === null ? { missing: true } : await verify(id, req.user.id); if (result.missing) return res.status(404).json({ error: 'Registration not found.' }); if (result.error) return res.status(409).json({ error: result.error }); if (auditLogs && reg) await auditLogs.append({ tournamentId: reg.tournamentId, actorId: req.user.id, actorRole: ACCOUNT_ROLES.ORGANIZER, actionType: 'REGISTRATION_VERIFIED', targetEntity: { type: 'registration', id }, previousValue: { status: reg.status }, newValue: { status: REGISTRATION_STATUS.VERIFIED } }); await notifyRegistrationUpdate(reg, 'REGISTRATION_VERIFIED', 'Registration verified', `Your registration for ${reg?.tournamentName || 'the tournament'} has been verified.`); res.json({ message: 'Registration verified.', status: REGISTRATION_STATUS.VERIFIED }); }));
  router.patch('/organizer/registrations/:id/reject', ...organizer, asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const reg = id === null ? null : await registrations.getOrganizerRegistration(id); const result = id === null ? { missing: true } : await registrations.reject(id, req.user.id, req.body.reason); if (result.missing) return res.status(404).json({ error: 'Registration not found.' }); if (result.error) return res.status(400).json({ error: result.error }); if (auditLogs && reg) await auditLogs.append({ tournamentId: reg.tournamentId, actorId: req.user.id, actorRole: ACCOUNT_ROLES.ORGANIZER, actionType: 'REGISTRATION_REJECTED', targetEntity: { type: 'registration', id }, previousValue: { status: reg.status }, newValue: { status: REGISTRATION_STATUS.REJECTED }, reason: req.body.reason }); await notifyRegistrationUpdate(reg, 'REGISTRATION_REJECTED', 'Registration rejected', req.body.reason || 'Your registration was rejected.'); res.json({ message: 'Registration rejected.' }); }));
  router.patch('/organizer/registrations/:id/clarification', ...organizer, asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const reg = id === null ? null : await registrations.getOrganizerRegistration(id); const result = id === null ? { missing: true } : await registrations.requestClarification(id, req.user.id, req.body.reason); if (result.missing) return res.status(404).json({ error: 'Registration not found.' }); if (result.error) return res.status(400).json({ error: result.error }); if (auditLogs && reg) await auditLogs.append({ tournamentId: reg.tournamentId, actorId: req.user.id, actorRole: ACCOUNT_ROLES.ORGANIZER, actionType: 'REGISTRATION_CLARIFICATION_REQUESTED', targetEntity: { type: 'registration', id }, previousValue: { status: reg.status }, newValue: { status: REGISTRATION_STATUS.CLARIFICATION }, reason: req.body.reason }); await notifyRegistrationUpdate(reg, 'REGISTRATION_CLARIFICATION', 'Clarification requested', req.body.reason || 'Organizer requested clarification on your registration.'); res.json({ message: 'Clarification requested.', status: REGISTRATION_STATUS.CLARIFICATION }); }));
  router.patch('/organizer/registrations/:id/revoke-verification', ...organizer, asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const reg = id === null ? null : await registrations.getOrganizerRegistration(id); const result = id === null ? { missing: true } : await registrations.revokeVerification(id, req.user.id, req.body.destinationStatus, req.body.reason); if (result.missing) return res.status(404).json({ error: 'Registration not found.' }); if (result.error) return res.status(400).json({ error: result.error }); if (auditLogs && reg) await auditLogs.append({ tournamentId: reg.tournamentId, actorId: req.user.id, actorRole: ACCOUNT_ROLES.ORGANIZER, actionType: 'REGISTRATION_VERIFICATION_REVOKED', targetEntity: { type: 'registration', id }, previousValue: { status: reg.status }, newValue: { status: req.body.destinationStatus }, reason: req.body.reason }); await notifyRegistrationUpdate(reg, 'REGISTRATION_REVOKED', 'Verification revoked', req.body.reason || 'Registration verification was revoked.'); res.json({ message: 'Verification revoked.', status: req.body.destinationStatus }); }));
  router.get('/organizer/registrations/:id/documents/:documentId', ...organizer, asyncRoute(async (req, res) => { const registrationId = parseTournamentId(req.params.id); const documentId = parseTournamentId(req.params.documentId); if (registrationId === null || documentId === null) return res.status(404).json({ error: 'Document not found.' }); const registration = await registrations.getOrganizerRegistration(registrationId); const document = registration ? await registrations.getDocument(registrationId, documentId) : null; if (!document) return res.status(404).json({ error: 'Document not found.' }); res.set('Content-Disposition', `attachment; filename="${safeFilename(document.name)}"`).set('X-Content-Type-Options', 'nosniff').type(document.mimeType).send(document.content); }));
  router.get('/organizer/tournaments/:id/participants', ...organizer, asyncRoute(async (req, res) => { const tournamentId = parseTournamentId(req.params.id); if (tournamentId === null || !await tournaments.findTournamentOwner(tournamentId)) return res.status(404).json({ error: 'Tournament not found.' }); res.json({ participants: await registrations.listParticipants(tournamentId) }); }));
  return router;
}

function isPastRegistrationDeadline(tournament, current) {
  if (tournament.registrationClosesAt) return current >= new Date(tournament.registrationClosesAt);
  return Boolean(tournament.startsAt && current >= new Date(tournament.startsAt));
}

function safeFilename(value) { return String(value || 'document').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100); }

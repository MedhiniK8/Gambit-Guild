import express from 'express';
import { ACCOUNT_ROLES } from '../auth/roles.js';
import { parseTournamentId, requireAccountRole, requireOrganizer } from '../middleware/authorization.js';
import { DuplicateRegistrationError } from '../repositories/registrations.js';
import { validateRegistrationDocuments, validateRegistrationInput } from '../registrationValidation.js';

export function createRegistrationRouter({ registrations, tournaments, auth, now = () => new Date() }) {
  const router = express.Router();
  const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
  const organizer = [auth, requireOrganizer()];

  router.post('/tournaments/:id/registrations', auth, requireAccountRole(ACCOUNT_ROLES.PLAYER, 'Player access required.'), asyncRoute(async (req, res) => {
    if (!req.user.email_verified_at) return res.status(403).json({ error: 'Email verification is required before registration.' });
    const tournamentId = parseTournamentId(req.params.id); const tournament = tournamentId === null ? null : await tournaments.getTournament(tournamentId, { publicOnly: false });
    if (!tournament || !tournament.published) return res.status(404).json({ error: 'Tournament not found.' });
    const current = now();
    if (tournament.registrationOpensAt && current < new Date(tournament.registrationOpensAt)) return res.status(409).json({ error: 'Registration has not opened yet.' });
    if ((tournament.registrationClosesAt && current >= new Date(tournament.registrationClosesAt)) || (!tournament.registrationClosesAt && tournament.startsAt && current >= new Date(tournament.startsAt))) return res.status(409).json({ error: 'Registration is closed.' });
    if (Number.isSafeInteger(tournament.maxParticipants) && tournament.maxParticipants > 0 && await registrations.countActive(tournamentId) >= tournament.maxParticipants) return res.status(409).json({ error: 'This tournament has reached its participant capacity.' });
    const input = validateRegistrationInput(req.body, tournament); if (input.error) return res.status(400).json({ error: input.error });
    const docs = validateRegistrationDocuments(req.body.documents, input.values); if (docs.error) return res.status(400).json({ error: docs.error });
    try { const id = await registrations.createRegistration({ tournamentId, tournamentName: tournament.name, playerId: req.user.id, values: input.values, files: docs.files }); return res.status(201).json({ id, status: 'PENDING', message: 'Registration submitted for review.' }); } catch (error) { if (error instanceof DuplicateRegistrationError) return res.status(409).json({ error: error.message }); throw error; }
  }));

  router.get('/my/registrations', auth, requireAccountRole(ACCOUNT_ROLES.PLAYER, 'Player access required.'), asyncRoute(async (req, res) => { res.json({ registrations: await registrations.listForPlayer(req.user.id) }); }));
  router.get('/my/registrations/:id', auth, requireAccountRole(ACCOUNT_ROLES.PLAYER, 'Player access required.'), asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const registration = id === null ? null : await registrations.findForPlayer(id, req.user.id); if (!registration) return res.status(404).json({ error: 'Registration not found.' }); res.json({ registration }); }));
  router.post('/my/registrations/:id/resubmit', auth, requireAccountRole(ACCOUNT_ROLES.PLAYER, 'Player access required.'), asyncRoute(async (req, res) => {
    const previousId = parseTournamentId(req.params.id);
    const previous = previousId === null ? null : await registrations.getForPlayerEdit(previousId, req.user.id);
    if (!previous) return res.status(404).json({ error: 'Registration not found.' });
    if (previous.status !== 'REJECTED') return res.status(409).json({ error: 'Only rejected registrations can be resubmitted.' });
    const tournamentId = parseTournamentId(previous.tournamentId);
    const tournament = tournamentId === null ? null : await tournaments.getTournament(tournamentId, { publicOnly: false });
    if (!tournament || !tournament.published) return res.status(404).json({ error: 'Tournament not found.' });
    const current = now();
    if (tournament.registrationOpensAt && current < new Date(tournament.registrationOpensAt)) return res.status(409).json({ error: 'Registration has not opened yet.' });
    if ((tournament.registrationClosesAt && current >= new Date(tournament.registrationClosesAt)) || (!tournament.registrationClosesAt && tournament.startsAt && current >= new Date(tournament.startsAt))) return res.status(409).json({ error: 'Registration is closed.' });
    if (Number.isSafeInteger(tournament.maxParticipants) && tournament.maxParticipants > 0 && await registrations.countActive(tournamentId) >= tournament.maxParticipants) return res.status(409).json({ error: 'This tournament has reached its participant capacity.' });
    const input = validateRegistrationInput(req.body, tournament); if (input.error) return res.status(400).json({ error: input.error });
    const docs = validateRegistrationDocuments(req.body.documents, input.values); if (docs.error) return res.status(400).json({ error: docs.error });
    try {
      const id = await registrations.createRegistration({ tournamentId, tournamentName: tournament.name, playerId: req.user.id, values: input.values, files: docs.files, resubmittedFromRegistrationId: previousId });
      return res.status(201).json({ id, status: 'PENDING', resubmittedFromRegistrationId: previousId, message: 'Corrected registration submitted for review.' });
    } catch (error) { if (error instanceof DuplicateRegistrationError) return res.status(409).json({ error: error.message }); throw error; }
  }));

  router.get('/organizer/registrations', ...organizer, asyncRoute(async (req, res) => { const tournamentId = req.query.tournamentId ? parseTournamentId(req.query.tournamentId) : undefined; if (req.query.tournamentId && tournamentId === null) return res.status(400).json({ error: 'Invalid tournament ID.' }); res.json({ registrations: await registrations.listForOrganizer({ tournamentId, status: req.query.status, search: req.query.search }) }); }));
  router.get('/organizer/registrations/:id', ...organizer, asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const registration = id === null ? null : await registrations.getOrganizerRegistration(id); if (!registration) return res.status(404).json({ error: 'Registration not found.' }); res.json({ registration }); }));
  router.patch('/organizer/registrations/:id/payment', ...organizer, asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); if (id === null) return res.status(404).json({ error: 'Registration not found.' }); const result = await registrations.updatePayment(id, req.user.id, req.body.status, typeof req.body.reason === 'string' ? req.body.reason : ''); if (result.missing) return res.status(404).json({ error: 'Registration not found.' }); if (result.error) return res.status(400).json({ error: result.error }); res.json({ message: result.unchanged ? 'No payment status change was needed.' : 'Payment status updated.' }); }));
  router.patch('/organizer/registrations/:id/approve', ...organizer, asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const result = id === null ? { missing: true } : await registrations.approve(id, req.user.id); if (result.missing) return res.status(404).json({ error: 'Registration not found.' }); if (result.error) return res.status(409).json({ error: result.error }); res.json({ message: 'Registration approved.' }); }));
  router.patch('/organizer/registrations/:id/reject', ...organizer, asyncRoute(async (req, res) => { const id = parseTournamentId(req.params.id); const result = id === null ? { missing: true } : await registrations.reject(id, req.user.id, req.body.reason); if (result.missing) return res.status(404).json({ error: 'Registration not found.' }); if (result.error) return res.status(400).json({ error: result.error }); res.json({ message: 'Registration rejected.' }); }));
  router.get('/organizer/registrations/:id/documents/:documentId', ...organizer, asyncRoute(async (req, res) => { const registrationId = parseTournamentId(req.params.id); const documentId = parseTournamentId(req.params.documentId); if (registrationId === null || documentId === null) return res.status(404).json({ error: 'Document not found.' }); const registration = await registrations.getOrganizerRegistration(registrationId); const document = registration ? await registrations.getDocument(registrationId, documentId) : null; if (!document) return res.status(404).json({ error: 'Document not found.' }); res.set('Content-Disposition', `attachment; filename="${safeFilename(document.name)}"`).set('X-Content-Type-Options', 'nosniff').type(document.mimeType).send(document.content); }));
  router.get('/organizer/tournaments/:id/participants', ...organizer, asyncRoute(async (req, res) => { const tournamentId = parseTournamentId(req.params.id); if (tournamentId === null || !await tournaments.findTournamentOwner(tournamentId)) return res.status(404).json({ error: 'Tournament not found.' }); res.json({ participants: await registrations.listParticipants(tournamentId) }); }));
  return router;
}

function safeFilename(value) { return String(value || 'document').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100); }

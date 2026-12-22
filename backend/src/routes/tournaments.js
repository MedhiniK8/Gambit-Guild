import express from 'express';
import { parseTournamentId, requireOrganizer, requireTournamentManagement } from '../middleware/authorization.js';
import { validateAttachments, validateTournamentInput } from '../tournamentValidation.js';

export function createTournamentRouter({ tournaments, auth, now = () => new Date() }) {
  const router = express.Router();
  const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

  router.get('/tournaments', asyncRoute(async (req, res) => {
    const filter = req.query.status;
    if (filter && !['upcoming', 'past', 'all'].includes(filter)) {
      return res.status(400).json({ error: 'Invalid tournament filter.' });
    }
    res.json({ tournaments: await tournaments.listTournaments(filter) });
  }));

  router.get('/tournaments/:id', asyncRoute(async (req, res) => {
    const id = parseTournamentId(req.params.id);
    const tournament = id === null ? null : await tournaments.getTournament(id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    res.json({ tournament });
  }));

  router.get('/organizer/tournaments', auth, requireOrganizer(), asyncRoute(async (req, res) => {
    res.json({ tournaments: await tournaments.listAllTournaments() });
  }));

  router.get('/organizer/tournaments/:id', auth, requireOrganizer(), requireTournamentManagement({ tournaments }), asyncRoute(async (req, res) => {
    const tournament = await tournaments.getTournament(req.tournamentId, { publicOnly: false });
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    res.json({ tournament });
  }));

  router.get('/tournament-assets/:id', asyncRoute(async (req, res) => {
    const id = parseTournamentId(req.params.id);
    const asset = id === null ? null : await tournaments.getAsset(id);
    if (!asset) return res.status(404).json({ error: 'Attachment not found.' });
    res.set('X-Content-Type-Options', 'nosniff').type(asset.mimeType).send(toBuffer(asset.content));
  }));

  router.post('/tournaments', auth, requireOrganizer(), asyncRoute(async (req, res) => {
    const validation = validateTournamentInput(req.body);
    if (validation.error) return res.status(400).json({ error: validation.error });
    const attachments = validateAttachments(req.body.attachments ?? []);
    if (attachments.error) return res.status(400).json({ error: attachments.error });
    const id = await tournaments.createTournament({
      ...validation.values,
      createdBy: req.user.id,
      assets: attachments.files
    });
    res.status(201).json({ id, message: 'Tournament added.' });
  }));

  router.patch('/organizer/tournaments/:id', auth, requireOrganizer(), requireTournamentManagement({ tournaments }), asyncRoute(async (req, res) => {
    const protectedFields = ['_id', 'id', 'createdBy', 'createdAt', 'published', 'roundsLocked', 'assets'];
    if (protectedFields.some((field) => Object.prototype.hasOwnProperty.call(req.body, field))) {
      return res.status(400).json({ error: 'Protected tournament fields cannot be changed here.' });
    }
    const validation = validateTournamentInput(req.body, { partial: true });
    if (validation.error) return res.status(400).json({ error: validation.error });
    const currentTournament = validation.values.totalRounds !== undefined ? await tournaments.getTournament(req.tournamentId, { publicOnly: false }) : null;
    if (validation.values.totalRounds !== undefined && currentTournament?.roundsLocked === true) {
      return res.status(409).json({ error: 'Round count is locked after Round 1 opens.' });
    }
    if (!Object.keys(validation.values).length) return res.status(400).json({ error: 'No editable tournament fields were supplied.' });
    const updated = await tournaments.updateTournament(req.tournamentId, validation.values);
    if (!updated) return res.status(404).json({ error: 'Tournament not found.' });
    res.json({ message: 'Tournament updated.' });
  }));

  router.post('/organizer/tournaments/:id/publish', auth, requireOrganizer(), requireTournamentManagement({ tournaments }), asyncRoute(async (req, res) => {
    await tournaments.publishTournament(req.tournamentId);
    res.json({ message: 'Tournament published.' });
  }));

  router.put('/organizer/tournaments/:id/assets', auth, requireOrganizer(), requireTournamentManagement({ tournaments }), asyncRoute(async (req, res) => {
    const attachments = validateAttachments(req.body.attachments ?? []);
    if (attachments.error) return res.status(400).json({ error: attachments.error });
    await tournaments.replaceTournamentAssets(req.tournamentId, attachments.files);
    res.json({ message: 'Tournament assets updated.' });
  }));

  return router;
}

function toBuffer(content) {
  if (Buffer.isBuffer(content)) return content;
  if (content && typeof content.value === 'function') return Buffer.from(content.value(true));
  if (content?.buffer && Number.isInteger(content.position)) {
    return Buffer.from(content.buffer).subarray(0, content.position);
  }
  throw new Error('Stored tournament asset has an invalid binary representation.');
}

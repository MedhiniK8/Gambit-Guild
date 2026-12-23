import express from 'express';
import { parseTournamentId, requireOrganizer, requireTournamentManagement } from '../middleware/authorization.js';
import { validateAttachments, validateTournamentInput } from '../tournamentValidation.js';

export function createTournamentRouter({ tournaments, auth, now = () => new Date(), auditLogs = null, notifications = null, registrations = null, phase4 = null }) {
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
    if (auditLogs) {
      await auditLogs.append({
        tournamentId: id,
        actorId: req.user.id,
        actorRole: req.user.role,
        actionType: 'TOURNAMENT_CREATED',
        targetEntity: { type: 'tournament', id },
        previousValue: null,
        newValue: { name: validation.values.name, totalRounds: validation.values.totalRounds ?? null }
      });
    }
    res.status(201).json({ id, message: 'Tournament added.' });
  }));

  router.patch('/organizer/tournaments/:id', auth, requireOrganizer(), requireTournamentManagement({ tournaments }), asyncRoute(async (req, res) => {
    const protectedFields = ['_id', 'id', 'createdBy', 'createdAt', 'published', 'roundsLocked', 'assets', 'cancelled', 'cancelledAt', 'cancelledBy', 'cancellationReason', 'status'];
    if (protectedFields.some((field) => Object.prototype.hasOwnProperty.call(req.body, field))) {
      return res.status(400).json({ error: 'Protected tournament fields cannot be changed here.' });
    }
    const validation = validateTournamentInput(req.body, { partial: true });
    if (validation.error) return res.status(400).json({ error: validation.error });
    const currentTournament = (validation.values.totalRounds !== undefined || validation.values.allowedScores !== undefined)
      ? await tournaments.getTournament(req.tournamentId, { publicOnly: false })
      : null;
    if (validation.values.totalRounds !== undefined && currentTournament?.roundsLocked === true) {
      return res.status(409).json({ error: 'Round count is locked after Round 1 opens.' });
    }
    if (validation.values.allowedScores !== undefined && currentTournament?.roundsLocked === true) {
      return res.status(409).json({ error: 'Allowed score values are locked after Round 1 opens.' });
    }
    if (!Object.keys(validation.values).length) return res.status(400).json({ error: 'No editable tournament fields were supplied.' });
    const updated = await tournaments.updateTournament(req.tournamentId, validation.values);
    if (!updated) return res.status(404).json({ error: 'Tournament not found.' });
    if (auditLogs) {
      await auditLogs.append({
        tournamentId: req.tournamentId,
        actorId: req.user.id,
        actorRole: req.user.role,
        actionType: 'TOURNAMENT_UPDATED',
        targetEntity: { type: 'tournament', id: req.tournamentId },
        previousValue: null,
        newValue: validation.values
      });
    }
    if (notifications && registrations?.listEligiblePlayerIdsForTournament && (validation.values.startsAt || validation.values.endsAt || validation.values.venue)) {
      const playerIds = await registrations.listEligiblePlayerIdsForTournament(req.tournamentId);
      await notifications.notifyMany(playerIds, (recipientId) => ({
        senderId: req.user.id,
        type: 'TOURNAMENT_SCHEDULE_CHANGED',
        title: 'Tournament schedule updated',
        message: 'A tournament you registered for has updated schedule or venue details.',
        relatedEntityType: 'tournament',
        relatedEntityId: req.tournamentId,
        eventKey: `schedule:${req.tournamentId}:${Date.now()}:${recipientId}`
      }));
      if (phase4?.listActiveParentIdsForChild) {
        for (const pid of playerIds) {
          const parents = await phase4.listActiveParentIdsForChild(pid);
          await notifications.notifyMany(parents, {
            senderId: req.user.id,
            type: 'CHILD_TOURNAMENT_SCHEDULE_CHANGED',
            title: 'Linked child tournament schedule updated',
            message: 'A tournament for your linked child has updated schedule or venue details.',
            relatedEntityType: 'tournament',
            relatedEntityId: req.tournamentId
          });
        }
      }
    }
    res.json({ message: 'Tournament updated.' });
  }));

  router.post('/organizer/tournaments/:id/publish', auth, requireOrganizer(), requireTournamentManagement({ tournaments }), asyncRoute(async (req, res) => {
    const existing = await tournaments.getTournament(req.tournamentId, { publicOnly: false });
    if (existing?.cancelled) {
      return res.status(409).json({ error: 'Cancelled tournaments cannot be published.' });
    }
    await tournaments.publishTournament(req.tournamentId);
    if (auditLogs) {
      await auditLogs.append({
        tournamentId: req.tournamentId,
        actorId: req.user.id,
        actorRole: req.user.role,
        actionType: 'TOURNAMENT_PUBLISHED',
        targetEntity: { type: 'tournament', id: req.tournamentId },
        previousValue: { published: Boolean(existing?.published) },
        newValue: { published: true }
      });
    }
    res.json({ message: 'Tournament published.' });
  }));

  router.post('/organizer/tournaments/:id/unpublish', auth, requireOrganizer(), requireTournamentManagement({ tournaments }), asyncRoute(async (req, res) => {
    const existing = await tournaments.getTournament(req.tournamentId, { publicOnly: false });
    if (!existing) return res.status(404).json({ error: 'Tournament not found.' });
    if (!existing.published) return res.status(409).json({ error: 'Tournament is already unpublished.' });
    if (existing.cancelled) return res.status(409).json({ error: 'Cancelled tournaments cannot be unpublished.' });
    if (existing.roundsLocked || existing.standingsStatus === 'PUBLISHED') {
      return res.status(409).json({ error: 'Cannot unpublish a tournament after Round 1 has opened or final standings are published.' });
    }
    await tournaments.unpublishTournament(req.tournamentId);
    if (auditLogs) {
      await auditLogs.append({
        tournamentId: req.tournamentId,
        actorId: req.user.id,
        actorRole: req.user.role,
        actionType: 'TOURNAMENT_UNPUBLISHED',
        targetEntity: { type: 'tournament', id: req.tournamentId },
        previousValue: { published: true },
        newValue: { published: false }
      });
    }
    res.json({ message: 'Tournament unpublished.' });
  }));

  router.post('/organizer/tournaments/:id/cancel', auth, requireOrganizer(), requireTournamentManagement({ tournaments }), asyncRoute(async (req, res) => {
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5 || reason.length > 2000) {
      return res.status(400).json({ error: 'Provide a clear cancellation and refund notice (5 to 2000 characters).' });
    }
    const existing = await tournaments.getTournament(req.tournamentId, { publicOnly: false });
    if (!existing) return res.status(404).json({ error: 'Tournament not found.' });
    if (existing.cancelled) return res.status(409).json({ error: 'Tournament is already cancelled.' });
    if (existing.standingsStatus === 'PUBLISHED') {
      return res.status(409).json({ error: 'Cannot cancel a tournament after final standings are published.' });
    }
    const updated = typeof tournaments.cancelTournament === 'function'
      ? await tournaments.cancelTournament(req.tournamentId, req.user.id, reason)
      : await tournaments.updateTournament(req.tournamentId, { cancelled: true, cancellationReason: reason, cancelledAt: now(), cancelledBy: req.user.id });
    if (!updated) return res.status(409).json({ error: 'Tournament could not be cancelled.' });
    if (auditLogs) {
      await auditLogs.append({
        tournamentId: req.tournamentId,
        actorId: req.user.id,
        actorRole: req.user.role,
        actionType: 'TOURNAMENT_CANCELLED',
        targetEntity: { type: 'tournament', id: req.tournamentId },
        previousValue: { cancelled: false },
        newValue: { cancelled: true },
        reason
      });
    }
    if (notifications) {
      const playerIds = registrations?.listEligiblePlayerIdsForTournament
        ? await registrations.listEligiblePlayerIdsForTournament(req.tournamentId)
        : [];
      const staff = phase4?.listActiveStaffForTournament
        ? await phase4.listActiveStaffForTournament(req.tournamentId)
        : [];
      const staffIds = staff.map((s) => s.accountId);
      const notifyTargets = [...new Set([...playerIds, ...staffIds])];
      await notifications.notifyMany(notifyTargets, (recipientId) => ({
        senderId: req.user.id,
        type: 'TOURNAMENT_CANCELLED',
        title: `Tournament cancelled: ${existing.name}`,
        message: reason.slice(0, 240),
        relatedEntityType: 'tournament',
        relatedEntityId: req.tournamentId,
        eventKey: `cancel:${req.tournamentId}:${recipientId}`
      }));
      if (phase4?.listActiveParentIdsForChild) {
        for (const pid of playerIds) {
          const parents = await phase4.listActiveParentIdsForChild(pid);
          await notifications.notifyMany(parents, (parentId) => ({
            senderId: req.user.id,
            type: 'CHILD_TOURNAMENT_CANCELLED',
            title: `Linked child tournament cancelled: ${existing.name}`,
            message: reason.slice(0, 240),
            relatedEntityType: 'tournament',
            relatedEntityId: req.tournamentId,
            eventKey: `cancel-parent:${req.tournamentId}:${parentId}`
          }));
        }
      }
    }
    res.json({ message: 'Tournament cancelled.', cancelled: true });
  }));

  router.put('/organizer/tournaments/:id/assets', auth, requireOrganizer(), requireTournamentManagement({ tournaments }), asyncRoute(async (req, res) => {
    const attachments = validateAttachments(req.body.attachments ?? []);
    if (attachments.error) return res.status(400).json({ error: attachments.error });
    const previous = await tournaments.getTournament(req.tournamentId, { publicOnly: false });
    const replaced = await tournaments.replaceTournamentAssets(req.tournamentId, attachments.files);
    if (!replaced) return res.status(404).json({ error: 'Tournament not found.' });
    if (auditLogs) {
      await auditLogs.append({
        tournamentId: req.tournamentId,
        actorId: req.user.id,
        actorRole: req.user.role,
        actionType: 'TOURNAMENT_ASSETS_UPDATED',
        targetEntity: { type: 'tournament_assets', id: req.tournamentId },
        previousValue: {
          count: previous?.assets?.length ?? 0,
          assets: (previous?.assets || []).map(({ id, kind, name, mimeType }) => ({ id, kind, name, mimeType }))
        },
        newValue: {
          count: attachments.files.length,
          assets: attachments.files.map(({ kind, name, mimeType }) => ({ kind, name, mimeType }))
        }
      });
    }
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

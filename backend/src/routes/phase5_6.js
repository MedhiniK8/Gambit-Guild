import express from 'express';
import { ACCOUNT_ROLES } from '../auth/roles.js';
import { APPOINTMENT_ROLES } from '../repositories/phase4.js';
import { REGISTRATION_STATUS } from '../repositories/registrations.js';
import { parseTournamentId, requireAccountRole, requireAnyAccountRole, requireOrganizer } from '../middleware/authorization.js';

export function createPhase56Router({
  scoring,
  notifications,
  communications,
  auditLogs,
  retention,
  tournaments,
  registrations,
  phase4,
  accounts,
  auth
}) {
  const router = express.Router();
  const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
  const organizerOnly = [auth, requireOrganizer()];
  const participantEligibleRoles = [
    ACCOUNT_ROLES.PLAYER,
    ACCOUNT_ROLES.ORGANIZER,
    ACCOUNT_ROLES.ARBITER,
    ACCOUNT_ROLES.CHIEF_ARBITER
  ];
  const participantEligibleSet = new Set(participantEligibleRoles);

  async function resolveOfficialScope(req, tournamentId, { allowArbiter = true } = {}) {
    if (req.user.role === ACCOUNT_ROLES.ORGANIZER) {
      return { ok: true, actorRole: ACCOUNT_ROLES.ORGANIZER, isOrganizer: true };
    }
    if (![ACCOUNT_ROLES.PLAYER, ACCOUNT_ROLES.ARBITER, ACCOUNT_ROLES.CHIEF_ARBITER].includes(req.user.role)) {
      return { forbidden: true };
    }
    const appointment = await phase4.getActiveAppointment(tournamentId, req.user.id);
    if (!appointment) return { forbidden: true };
    if (!allowArbiter && appointment.role !== APPOINTMENT_ROLES.CHIEF_ARBITER) {
      return { forbidden: true };
    }
    return { ok: true, actorRole: appointment.role, isOrganizer: false, appointment };
  }

  async function notifyParentLinks(playerId, payloadBuilder) {
    if (!notifications || !phase4?.listActiveParentIdsForChild) return;
    const parentIds = await phase4.listActiveParentIdsForChild(playerId);
    await notifications.notifyMany(parentIds, payloadBuilder);
  }

  async function notifyTournamentStaffAndOrganizers(tournamentId, excludeUserId, payloadBuilder) {
    if (!notifications) return;
    const staff = phase4?.listActiveStaffForTournament ? await phase4.listActiveStaffForTournament(tournamentId) : [];
    const orgIds = accounts?.listOrganizerIds ? await accounts.listOrganizerIds() : [];
    const targets = [...staff.map((s) => s.accountId), ...orgIds].filter((id) => id !== excludeUserId);
    await notifications.notifyMany(targets, payloadBuilder);
  }

  // --- Public & Participant Standings ---
  router.get('/tournaments/:id/standings', asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null) return res.status(404).json({ error: 'Tournament not found.' });
    const t = await tournaments.getTournament(tournamentId, { publicOnly: true });
    if (!t) return res.status(404).json({ error: 'Tournament not found.' });
    const ageCategory = req.query.ageCategory ? String(req.query.ageCategory) : null;
    const live = await scoring.getLiveStandings(tournamentId, { ageCategory });
    res.json(live);
  }));

  router.get('/tournaments/:id/standings/published', asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null) return res.status(404).json({ error: 'Tournament not found.' });
    const t = await tournaments.getTournament(tournamentId, { publicOnly: true });
    if (!t) return res.status(404).json({ error: 'Tournament not found.' });
    const snapshot = await scoring.getPublishedStandings(tournamentId);
    const versions = await scoring.listPublishedVersions(tournamentId);
    res.json({ snapshot, versionCount: versions.length });
  }));

  router.get('/tournaments/:id/my-scores', auth, requireAnyAccountRole(participantEligibleRoles, 'Eligible participant account required.'), asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null) return res.status(404).json({ error: 'Tournament not found.' });
    const live = await scoring.getLiveStandings(tournamentId);
    if (!live) return res.status(404).json({ error: 'Tournament not found.' });
    const entry = live.standings.find((row) => row.participantId === req.user.id) || null;
    res.json({
      tournamentId,
      standingsStatus: live.standingsStatus,
      totalRounds: live.totalRounds,
      participant: entry
    });
  }));

  router.get('/parent/children/:childId/tournaments/:id/published', auth, requireAccountRole(ACCOUNT_ROLES.PARENT), asyncRoute(async (req, res) => {
    const childId = parseTournamentId(req.params.childId);
    const tournamentId = parseTournamentId(req.params.id);
    if (childId === null || tournamentId === null || !(await phase4.hasActiveRelationship(req.user.id, childId))) {
      return res.status(404).json({ error: 'Linked child not found.' });
    }
    const snapshot = await scoring.getPublishedStandings(tournamentId);
    if (!snapshot) return res.json({ snapshot: null, childStanding: null });
    const childStanding = snapshot.standings.find((s) => s.participantId === childId) || null;
    res.json({
      snapshot: {
        tournamentId: snapshot.tournamentId,
        tournamentName: snapshot.tournamentName,
        version: snapshot.version,
        publishedAt: snapshot.publishedAt
      },
      childStanding
    });
  }));

  router.get('/parent/children/:childId/tournaments/:id/monitoring', auth, requireAccountRole(ACCOUNT_ROLES.PARENT), asyncRoute(async (req, res) => {
    const childId = parseTournamentId(req.params.childId);
    const tournamentId = parseTournamentId(req.params.id);
    if (childId === null || tournamentId === null || !(await phase4.hasActiveRelationship(req.user.id, childId))) {
      return res.status(404).json({ error: 'Linked child not found.' });
    }
    const tournament = await tournaments.getTournament(tournamentId, { publicOnly: false });
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    const childRegs = await registrations.listForPlayer(childId);
    const childReg = childRegs.find((r) => r.tournamentId === tournamentId) || null;
    if (!childReg) return res.status(404).json({ error: 'No linked participation found for this tournament.' });

    const [live, published, allAnnouncements] = await Promise.all([
      scoring.getLiveStandings(tournamentId),
      scoring.getPublishedStandings(tournamentId),
      communications?.listAnnouncements ? communications.listAnnouncements(tournamentId) : Promise.resolve([])
    ]);
    const childLiveStanding = live?.standings?.find((s) => s.participantId === childId) || null;
    const childPublishedStanding = published?.standings?.find((s) => s.participantId === childId) || null;
    const allowAnnouncements = [
      REGISTRATION_STATUS.PENDING,
      REGISTRATION_STATUS.CLARIFICATION,
      REGISTRATION_STATUS.VERIFIED
    ].includes(childReg.status);

    res.json({
      tournament: {
        id: tournament.id,
        name: tournament.name,
        venue: tournament.venue,
        startsAt: tournament.startsAt,
        endsAt: tournament.endsAt ?? null,
        totalRounds: tournament.totalRounds ?? 0,
        standingsStatus: live?.standingsStatus || tournament.standingsStatus || 'LIVE',
        cancelled: Boolean(tournament.cancelled),
        cancellationReason: tournament.cancellationReason || null,
        published: tournament.published !== false
      },
      registrationStatus: childReg.status,
      childLiveStanding,
      liveStandings: tournament.published !== false && live?.standings
        ? live.standings.map((row) => ({
            rank: row.rank,
            participantId: row.participantId,
            fullName: row.fullName,
            ageCategory: row.ageCategory,
            section: row.section,
            status: row.status,
            roundScores: row.roundScores,
            totalPoints: row.totalPoints,
            isTied: row.isTied,
            manualFinalRank: row.manualFinalRank
          }))
        : [],
      publishedSnapshot: published
        ? {
            version: published.version,
            publishedAt: published.publishedAt,
            tournamentName: published.tournamentName,
            childStanding: childPublishedStanding
          }
        : null,
      announcements: allowAnnouncements
        ? allAnnouncements.map((a) => ({ _id: a._id, title: a.title, body: a.body, createdAt: a.createdAt }))
        : []
    });
  }));

  // --- Official / Organizer Scoring & Round Management ---
  router.get('/official/tournaments/:id/management', auth, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null) return res.status(404).json({ error: 'Tournament not found.' });
    const scope = await resolveOfficialScope(req, tournamentId, { allowArbiter: true });
    if (scope.forbidden) return res.status(403).json({ error: 'Official tournament access required.' });
    const tournament = await tournaments.getTournament(tournamentId, { publicOnly: false });
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    const live = await scoring.getLiveStandings(tournamentId);
    const published = await scoring.getPublishedStandings(tournamentId);
    res.json({
      actorRole: scope.actorRole,
      tournament,
      rounds: live?.rounds || [],
      standings: live?.standings || [],
      standingsStatus: live?.standingsStatus || 'LIVE',
      publishedSnapshot: published
    });
  }));

  router.post('/tournaments/:id/rounds/:roundNumber/open', auth, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    const roundNumber = parseTournamentId(req.params.roundNumber);
    if (tournamentId === null || roundNumber === null) return res.status(404).json({ error: 'Round not found.' });
    const scope = await resolveOfficialScope(req, tournamentId, { allowArbiter: false });
    if (scope.forbidden) return res.status(403).json({ error: 'Organizer or Chief Arbiter access required.' });

    const result = await scoring.openRound(tournamentId, roundNumber, req.user.id);
    if (result.missing) return res.status(404).json({ error: 'Tournament not found.' });
    if (result.error) return res.status(409).json({ error: result.error });

    if (result.roundsLockedNow && auditLogs) {
      await auditLogs.append({
        tournamentId,
        actorId: req.user.id,
        actorRole: scope.actorRole,
        actionType: 'TOTAL_ROUNDS_LOCKED',
        targetEntity: { type: 'tournament', id: tournamentId },
        previousValue: { roundsLocked: false },
        newValue: { roundsLocked: true },
        reason: 'Round 1 opened for score entry.'
      });
    }
    await notifyTournamentStaffAndOrganizers(tournamentId, req.user.id, (recipientId) => ({
      senderId: req.user.id,
      type: 'ROUND_OPENED',
      title: `Round ${roundNumber} opened`,
      message: `Round ${roundNumber} is now open for score entry.`,
      relatedEntityType: 'tournament',
      relatedEntityId: tournamentId,
      eventKey: `round-open:${tournamentId}:${roundNumber}:${recipientId}`
    }));

    res.json({ message: `Round ${roundNumber} opened.`, roundsLockedNow: result.roundsLockedNow });
  }));

  router.post('/tournaments/:id/rounds/:roundNumber/finalize', auth, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    const roundNumber = parseTournamentId(req.params.roundNumber);
    if (tournamentId === null || roundNumber === null) return res.status(404).json({ error: 'Round not found.' });
    const scope = await resolveOfficialScope(req, tournamentId, { allowArbiter: false });
    if (scope.forbidden) return res.status(403).json({ error: 'Organizer or Chief Arbiter access required.' });

    const result = await scoring.finalizeRound(tournamentId, roundNumber, req.user.id);
    if (result.missing) return res.status(404).json({ error: 'Tournament not found.' });
    if (result.error) return res.status(409).json({ error: result.error });

    if (result.finalRoundFinalized) {
      const staff = phase4?.listActiveStaffForTournament ? await phase4.listActiveStaffForTournament(tournamentId) : [];
      const chiefIds = staff.filter((s) => s.role === APPOINTMENT_ROLES.CHIEF_ARBITER).map((s) => s.accountId);
      const orgIds = accounts?.listOrganizerIds ? await accounts.listOrganizerIds() : [];
      if (notifications) {
        await notifications.notifyMany([...chiefIds, ...orgIds], (recipientId) => ({
          senderId: req.user.id,
          type: 'FINAL_TIE_BREAK_REVIEW',
          title: 'Final standings pending review',
          message: `Final round ${roundNumber} is finalized. Review tied positions and publish final standings.`,
          relatedEntityType: 'tournament',
          relatedEntityId: tournamentId,
          eventKey: `final-review:${tournamentId}:${recipientId}`
        }));
      }
    }

    res.json({ message: `Round ${roundNumber} finalized.`, finalRoundFinalized: result.finalRoundFinalized });
  }));

  router.put('/tournaments/:id/rounds/:roundNumber/scores', auth, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    const roundNumber = parseTournamentId(req.params.roundNumber);
    const participantId = parseTournamentId(String(req.body?.participantId ?? ''));
    if (tournamentId === null || roundNumber === null || participantId === null) {
      return res.status(400).json({ error: 'Valid tournament, round, and participant IDs are required.' });
    }
    const scope = await resolveOfficialScope(req, tournamentId, { allowArbiter: true });
    if (scope.forbidden) return res.status(403).json({ error: 'Official tournament access required.' });

    if (!scope.isOrganizer) {
      const check = await phase4.assertOfficialMayScoreParticipant({
        tournamentId,
        accountId: req.user.id,
        participantId,
        role: scope.actorRole,
        registrations
      });
      if (check.error) return res.status(403).json({ error: check.error });
    } else if (Number(req.user.id) === Number(participantId)) {
      return res.status(403).json({ error: 'An official cannot score their own participation.' });
    }

    const allowFinalizedCorrection = scope.isOrganizer || scope.actorRole === APPOINTMENT_ROLES.CHIEF_ARBITER;
    const result = await scoring.upsertScore({
      tournamentId,
      participantId,
      roundNumber,
      score: req.body?.score,
      actorId: req.user.id,
      actorRole: scope.actorRole,
      reason: req.body?.reason,
      allowFinalizedCorrection
    });
    if (result.missing) return res.status(404).json({ error: 'Tournament not found.' });
    if (result.error) return res.status(400).json({ error: result.error });

    if (auditLogs) {
      await auditLogs.append({
        tournamentId,
        actorId: req.user.id,
        actorRole: scope.actorRole,
        actionType: result.updated ? 'SCORE_CORRECTED' : 'SCORE_CREATED',
        targetEntity: { type: 'round_score', tournamentId, roundNumber, participantId },
        previousValue: result.updated ? { score: result.previousScore } : null,
        newValue: { score: result.newScore },
        reason: result.updated ? req.body?.reason : null
      });
    }

    if (notifications) {
      await notifications.createNotification({
        recipientId: participantId,
        senderId: req.user.id,
        type: 'SCORE_UPDATED',
        title: `Round ${roundNumber} score ${result.updated ? 'updated' : 'recorded'}`,
        message: `Your Round ${roundNumber} score is ${result.newScore}.`,
        relatedEntityType: 'tournament',
        relatedEntityId: tournamentId
      });
      await notifyParentLinks(participantId, {
        senderId: req.user.id,
        type: 'CHILD_SCORE_UPDATED',
        title: `Linked child Round ${roundNumber} score updated`,
        message: `Round ${roundNumber} score recorded: ${result.newScore}.`,
        relatedEntityType: 'tournament',
        relatedEntityId: tournamentId
      });
    }

    res.json({
      message: result.updated ? 'Score updated.' : 'Score recorded.',
      score: result.newScore
    });
  }));

  // --- Phase 6: Manual Tie-Breaks & Final Publication ---
  router.put('/tournaments/:id/tie-breaks', auth, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null) return res.status(404).json({ error: 'Tournament not found.' });
    const scope = await resolveOfficialScope(req, tournamentId, { allowArbiter: false });
    if (scope.forbidden) return res.status(403).json({ error: 'Organizer or Chief Arbiter access required.' });

    const result = await scoring.saveManualTieBreaks({
      tournamentId,
      rankings: req.body?.rankings,
      actorId: req.user.id,
      actorRole: scope.actorRole,
      reason: req.body?.reason
    });
    if (result.missing) return res.status(404).json({ error: 'Tournament not found.' });
    if (result.error) return res.status(400).json({ error: result.error });

    if (auditLogs) {
      await auditLogs.append({
        tournamentId,
        actorId: req.user.id,
        actorRole: scope.actorRole,
        actionType: 'MANUAL_TIE_BREAK_ADJUSTED',
        targetEntity: { type: 'tournament_standings', id: tournamentId },
        previousValue: result.previousRanks,
        newValue: result.newRanks,
        reason: req.body?.reason
      });
    }

    res.json({ message: 'Manual tie-break order saved.' });
  }));

  router.post('/tournaments/:id/publish-standings', auth, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null) return res.status(404).json({ error: 'Tournament not found.' });
    const scope = await resolveOfficialScope(req, tournamentId, { allowArbiter: false });
    if (scope.forbidden) return res.status(403).json({ error: 'Organizer or Chief Arbiter access required.' });

    const result = await scoring.publishFinalStandings({
      tournamentId,
      actorId: req.user.id,
      actorRole: scope.actorRole,
      republish: Boolean(req.body?.republish),
      reason: req.body?.reason
    });
    if (result.missing) return res.status(404).json({ error: 'Tournament not found.' });
    if (result.duplicate) return res.status(409).json({ error: result.error });
    if (result.error) return res.status(400).json({ error: result.error });

    if (auditLogs) {
      await auditLogs.append({
        tournamentId,
        actorId: req.user.id,
        actorRole: scope.actorRole,
        actionType: 'FINAL_STANDINGS_PUBLISHED',
        targetEntity: { type: 'standings_snapshot', id: result.snapshot._id, version: result.snapshot.version },
        previousValue: null,
        newValue: { version: result.snapshot.version, count: result.snapshot.standings.length },
        reason: req.body?.reason || null
      });
    }

    if (notifications && registrations?.listEligiblePlayerIdsForTournament) {
      const playerIds = await registrations.listEligiblePlayerIdsForTournament(tournamentId);
      await notifications.notifyMany(playerIds, (recipientId) => ({
        senderId: req.user.id,
        type: 'FINAL_STANDINGS_PUBLISHED',
        title: `Final standings published: ${result.snapshot.tournamentName}`,
        message: `Final standings (v${result.snapshot.version}) have been published.`,
        relatedEntityType: 'leaderboard',
        relatedEntityId: tournamentId,
        eventKey: `published:${tournamentId}:v${result.snapshot.version}:${recipientId}`
      }));
      for (const pid of playerIds) {
        await notifyParentLinks(pid, (parentId) => ({
          senderId: req.user.id,
          type: 'CHILD_FINAL_STANDINGS_PUBLISHED',
          title: `Linked child final standings published`,
          message: `Final standings (v${result.snapshot.version}) for ${result.snapshot.tournamentName} are now available.`,
          relatedEntityType: 'leaderboard',
          relatedEntityId: tournamentId,
          eventKey: `published-parent:${tournamentId}:v${result.snapshot.version}:${parentId}`
        }));
      }
    }

    res.status(201).json({ message: 'Final standings published.', snapshot: result.snapshot });
  }));

  // --- Phase 6: Notifications ---
  router.get('/notifications', auth, asyncRoute(async (req, res) => {
    const unreadOnly = req.query.unreadOnly === 'true';
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const skip = Math.max(0, Number(req.query.skip) || 0);
    const [items, unreadCount] = await Promise.all([
      notifications.listForUser(req.user.id, { unreadOnly, limit, skip }),
      notifications.unreadCount(req.user.id)
    ]);
    res.json({ notifications: items, unreadCount, limit, skip });
  }));

  router.patch('/notifications/:id/read', auth, asyncRoute(async (req, res) => {
    const id = parseTournamentId(req.params.id);
    const result = id === null ? { missing: true } : await notifications.markRead(id, req.user.id);
    if (result.missing) return res.status(404).json({ error: 'Notification not found.' });
    res.json({ message: 'Notification marked as read.' });
  }));

  router.post('/notifications/read-all', auth, asyncRoute(async (req, res) => {
    const result = await notifications.markAllRead(req.user.id);
    res.json({ message: 'All notifications marked as read.', modifiedCount: result.modifiedCount });
  }));

  // --- Phase 6: Announcements ---
  router.get('/tournaments/:id/announcements', auth, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null) return res.status(404).json({ error: 'Tournament not found.' });

    let allowed = req.user.role === ACCOUNT_ROLES.ORGANIZER;
    if (!allowed && [ACCOUNT_ROLES.PLAYER, ACCOUNT_ROLES.ARBITER, ACCOUNT_ROLES.CHIEF_ARBITER].includes(req.user.role)) {
      const appt = await phase4.getActiveAppointment(tournamentId, req.user.id);
      if (appt) allowed = true;
    }
    if (!allowed && participantEligibleSet.has(req.user.role)) {
      const eligibleIds = await registrations.listEligiblePlayerIdsForTournament(tournamentId);
      if (eligibleIds.includes(req.user.id)) allowed = true;
    }
    if (!allowed && req.user.role === ACCOUNT_ROLES.PARENT) {
      const eligibleIds = await registrations.listEligiblePlayerIdsForTournament(tournamentId);
      for (const pid of eligibleIds) {
        if (await phase4.hasActiveRelationship(req.user.id, pid)) {
          allowed = true;
          break;
        }
      }
    }
    if (!allowed) return res.status(403).json({ error: 'Only eligible tournament users can view announcements.' });

    res.json({ announcements: await communications.listAnnouncements(tournamentId) });
  }));

  router.post('/tournaments/:id/announcements', ...organizerOnly, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null || !(await tournaments.findTournamentOwner(tournamentId))) {
      return res.status(404).json({ error: 'Tournament not found.' });
    }
    const title = String(req.body?.title || '').trim();
    const body = String(req.body?.body || '').trim();
    if (title.length < 2 || body.length < 2) {
      return res.status(400).json({ error: 'Announcement title and message are required.' });
    }
    const announcement = await communications.createAnnouncement({
      tournamentId,
      authorId: req.user.id,
      title,
      body
    });
    if (auditLogs) {
      await auditLogs.append({
        tournamentId,
        actorId: req.user.id,
        actorRole: ACCOUNT_ROLES.ORGANIZER,
        actionType: 'ANNOUNCEMENT_CREATED',
        targetEntity: { type: 'announcement', id: announcement._id },
        previousValue: null,
        newValue: { title: announcement.title, body: announcement.body }
      });
    }
    if (notifications) {
      const playerIds = await registrations.listEligiblePlayerIdsForTournament(tournamentId);
      await notifications.notifyMany(playerIds, (recipientId) => ({
        senderId: req.user.id,
        type: 'TOURNAMENT_ANNOUNCEMENT',
        title,
        message: body.slice(0, 180),
        relatedEntityType: 'tournament',
        relatedEntityId: tournamentId,
        eventKey: `announcement:${announcement._id}:${recipientId}`
      }));
      for (const pid of playerIds) {
        await notifyParentLinks(pid, (parentId) => ({
          senderId: req.user.id,
          type: 'CHILD_TOURNAMENT_ANNOUNCEMENT',
          title: `Linked child announcement: ${title}`,
          message: body.slice(0, 180),
          relatedEntityType: 'tournament',
          relatedEntityId: tournamentId,
          eventKey: `announcement-parent:${announcement._id}:${parentId}`
        }));
      }
    }
    res.status(201).json({ announcement });
  }));

  router.patch('/tournaments/:id/announcements/:announcementId', ...organizerOnly, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    const announcementId = parseTournamentId(req.params.announcementId);
    if (tournamentId === null || announcementId === null) {
      return res.status(404).json({ error: 'Announcement not found.' });
    }
    const result = await communications.updateAnnouncement(announcementId, tournamentId, {
      title: req.body?.title,
      body: req.body?.body
    });
    if (result.missing) return res.status(404).json({ error: 'Announcement not found.' });
    if (auditLogs) {
      await auditLogs.append({
        tournamentId,
        actorId: req.user.id,
        actorRole: ACCOUNT_ROLES.ORGANIZER,
        actionType: 'ANNOUNCEMENT_UPDATED',
        targetEntity: { type: 'announcement', id: announcementId },
        previousValue: { title: result.previous.title, body: result.previous.body },
        newValue: { title: result.updated.title, body: result.updated.body }
      });
    }
    res.json({ announcement: result.updated });
  }));

  router.delete('/tournaments/:id/announcements/:announcementId', ...organizerOnly, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    const announcementId = parseTournamentId(req.params.announcementId);
    if (tournamentId === null || announcementId === null) {
      return res.status(404).json({ error: 'Announcement not found.' });
    }
    const result = await communications.deleteAnnouncement(announcementId, tournamentId, req.user.id);
    if (result.missing) return res.status(404).json({ error: 'Announcement not found.' });
    if (auditLogs) {
      await auditLogs.append({
        tournamentId,
        actorId: req.user.id,
        actorRole: ACCOUNT_ROLES.ORGANIZER,
        actionType: 'ANNOUNCEMENT_DELETED',
        targetEntity: { type: 'announcement', id: announcementId },
        previousValue: { title: result.previous.title, body: result.previous.body },
        newValue: { deleted: true }
      });
    }
    res.json({ message: 'Announcement deleted.' });
  }));

  // --- Phase 6: Ask Queries & Official Coordination ---
  router.get('/tournaments/:id/queries', auth, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null) return res.status(404).json({ error: 'Tournament not found.' });
    if (req.user.role === ACCOUNT_ROLES.ORGANIZER) {
      return res.json({ queries: await communications.listQueriesForOrganizer(tournamentId) });
    }
    if (participantEligibleSet.has(req.user.role)) {
      return res.json({ queries: await communications.listQueriesForPlayer(tournamentId, req.user.id) });
    }
    return res.status(403).json({ error: 'Access restricted to eligible participants and Organizers.' });
  }));

  router.post('/tournaments/:id/queries', auth, requireAnyAccountRole(participantEligibleRoles, 'Eligible participant account required.'), asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null || !(await tournaments.getTournament(tournamentId, { publicOnly: true }))) {
      return res.status(404).json({ error: 'Tournament not found.' });
    }
    const subject = String(req.body?.subject || '').trim();
    const message = String(req.body?.message || '').trim();
    if (subject.length < 2 || message.length < 2) {
      return res.status(400).json({ error: 'Subject and query message are required.' });
    }
    const query = await communications.createQuery({
      tournamentId,
      playerId: req.user.id,
      kind: 'ASK_QUERY',
      subject,
      message,
      authorRole: ACCOUNT_ROLES.PLAYER
    });
    if (notifications && accounts?.listOrganizerIds) {
      const orgIds = await accounts.listOrganizerIds();
      await notifications.notifyMany(orgIds, {
        senderId: req.user.id,
        type: 'PLAYER_QUERY',
        title: `New player query: ${subject}`,
        message: message.slice(0, 180),
        relatedEntityType: 'tournament',
        relatedEntityId: tournamentId
      });
    }
    res.status(201).json({ query });
  }));

  router.post('/tournaments/:id/queries/:queryId/reply', ...organizerOnly, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    const queryId = parseTournamentId(req.params.queryId);
    const reply = String(req.body?.reply || '').trim();
    if (tournamentId === null || queryId === null) return res.status(404).json({ error: 'Query not found.' });
    if (reply.length < 2) return res.status(400).json({ error: 'Reply message is required.' });
    const result = await communications.replyToQuery(queryId, tournamentId, {
      reply,
      actorId: req.user.id,
      actorRole: ACCOUNT_ROLES.ORGANIZER
    });
    if (result.missing) return res.status(404).json({ error: 'Query not found.' });
    if (notifications) {
      await notifications.createNotification({
        recipientId: result.query.playerId,
        senderId: req.user.id,
        type: 'QUERY_REPLY',
        title: `Organizer replied: ${result.query.subject}`,
        message: reply.slice(0, 180),
        relatedEntityType: 'tournament',
        relatedEntityId: tournamentId
      });
    }
    res.json({ query: result.query });
  }));

  router.get('/tournaments/:id/coordination', auth, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null) return res.status(404).json({ error: 'Tournament not found.' });
    const scope = await resolveOfficialScope(req, tournamentId, { allowArbiter: true });
    if (scope.forbidden) return res.status(403).json({ error: 'Official tournament access required.' });
    res.json({ notes: await communications.listCoordinationNotes(tournamentId) });
  }));

  router.post('/tournaments/:id/coordination', auth, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null) return res.status(404).json({ error: 'Tournament not found.' });
    const scope = await resolveOfficialScope(req, tournamentId, { allowArbiter: true });
    if (scope.forbidden) return res.status(403).json({ error: 'Official tournament access required.' });
    const message = String(req.body?.message || '').trim();
    if (message.length < 2) return res.status(400).json({ error: 'Message is required.' });
    const note = await communications.createQuery({
      tournamentId,
      playerId: req.user.id,
      kind: 'OFFICIAL_COORDINATION',
      subject: String(req.body?.subject || 'Official coordination').trim(),
      message,
      authorRole: scope.actorRole
    });
    await notifyTournamentStaffAndOrganizers(tournamentId, req.user.id, {
      senderId: req.user.id,
      type: 'OFFICIAL_COORDINATION',
      title: `Official note (${scope.actorRole})`,
      message: message.slice(0, 180),
      relatedEntityType: 'tournament',
      relatedEntityId: tournamentId
    });
    res.status(201).json({ note });
  }));

  // --- Phase 6: Immutable Audit Logs ---
  router.get('/tournaments/:id/audit-logs', auth, asyncRoute(async (req, res) => {
    const tournamentId = parseTournamentId(req.params.id);
    if (tournamentId === null) return res.status(404).json({ error: 'Tournament not found.' });
    const scope = await resolveOfficialScope(req, tournamentId, { allowArbiter: false });
    if (scope.forbidden) return res.status(403).json({ error: 'Audit logs are restricted to Organizers and the tournament Chief Arbiter.' });
    const actionType = req.query.actionType ? String(req.query.actionType) : undefined;
    const actorId = req.query.actorId ? parseTournamentId(String(req.query.actorId)) ?? undefined : undefined;
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const skip = Math.max(0, Number(req.query.skip) || 0);
    const [logs, total] = await Promise.all([
      auditLogs.listForTournament(tournamentId, { actionType, actorId, limit, skip }),
      typeof auditLogs.countForTournament === 'function' ? auditLogs.countForTournament(tournamentId, { actionType, actorId }) : Promise.resolve(undefined)
    ]);
    res.json({ logs, total, limit, skip });
  }));

  // --- Phase 6: Document Retention Monitoring & Manual Safe Trigger ---
  router.get('/organizer/retention/jobs', ...organizerOnly, asyncRoute(async (req, res) => {
    const [jobs, eligible] = await Promise.all([
      retention.listJobs(),
      retention.listEligibleTournaments()
    ]);
    res.json({
      jobs,
      eligibleTournaments: eligible.map((t) => ({
        id: t._id,
        name: t.name,
        endsAt: t.endsAt || t.startsAt,
        eligibleAt: retention.eligibilityDateFor(t)
      }))
    });
  }));

  router.post('/organizer/retention/run', ...organizerOnly, asyncRoute(async (req, res) => {
    const tournamentId = req.body?.tournamentId !== undefined ? parseTournamentId(String(req.body.tournamentId)) : null;
    if (req.body?.tournamentId !== undefined && tournamentId === null) {
      return res.status(400).json({ error: 'Invalid tournament ID.' });
    }
    const results = tournamentId !== null
      ? [await retention.runForTournament(tournamentId)]
      : await retention.runEligibleJobs();
    res.json({ results });
  }));

  // --- Participant Withdrawal & Disqualification ---
  router.post('/my/registrations/:id/withdraw', auth, requireAnyAccountRole(participantEligibleRoles, 'Eligible participant account required.'), asyncRoute(async (req, res) => {
    const id = parseTournamentId(req.params.id);
    const result = id === null ? { missing: true } : await registrations.withdraw(id, req.user.id, req.body?.reason);
    if (result.missing) return res.status(404).json({ error: 'Registration not found.' });
    if (result.error) return res.status(409).json({ error: result.error });
    if (auditLogs) {
      await auditLogs.append({
        tournamentId: result.registration.tournamentId,
        actorId: req.user.id,
        actorRole: ACCOUNT_ROLES.PLAYER,
        actionType: 'PARTICIPANT_WITHDRAWN',
        targetEntity: { type: 'registration', id },
        previousValue: { status: REGISTRATION_STATUS.VERIFIED },
        newValue: { status: REGISTRATION_STATUS.WITHDRAWN },
        reason: req.body?.reason || null
      });
    }
    if (notifications && accounts?.listOrganizerIds) {
      try {
        const orgIds = await accounts.listOrganizerIds();
        const tournamentTitle = result.registration.tournamentName || `Tournament #${result.registration.tournamentId}`;
        const participantName = result.registration.fullName || req.user.name || `Player #${req.user.id}`;
        await notifications.notifyMany(orgIds, (recipientId) => ({
          senderId: req.user.id,
          type: 'PARTICIPANT_WITHDRAWN',
          title: `Participant withdrew: ${tournamentTitle}`,
          message: `${participantName} (Registration #${id}) withdrew from ${tournamentTitle}.`,
          relatedEntityType: 'registration',
          relatedEntityId: id,
          eventKey: `withdraw:${id}:${recipientId}`
        }));
      } catch (err) {
        console.warn(`Withdrawal notification failed for registration #${id}: ${err?.name || 'Error'}`);
      }
    }
    res.json({ message: 'Participant withdrawn.', status: REGISTRATION_STATUS.WITHDRAWN });
  }));

  router.patch('/organizer/registrations/:id/disqualify', ...organizerOnly, asyncRoute(async (req, res) => {
    const id = parseTournamentId(req.params.id);
    const existing = id === null ? null : await registrations.getOrganizerRegistration(id);
    if (!existing) return res.status(404).json({ error: 'Registration not found.' });
    const result = await registrations.disqualify(id, req.user.id, req.body?.reason);
    if (result.error) return res.status(400).json({ error: result.error });
    if (auditLogs) {
      await auditLogs.append({
        tournamentId: existing.tournamentId,
        actorId: req.user.id,
        actorRole: ACCOUNT_ROLES.ORGANIZER,
        actionType: 'PARTICIPANT_DISQUALIFIED',
        targetEntity: { type: 'registration', id },
        previousValue: { status: existing.status },
        newValue: { status: REGISTRATION_STATUS.DISQUALIFIED },
        reason: req.body?.reason
      });
    }
    if (notifications) {
      await notifications.createNotification({
        recipientId: existing.playerId,
        senderId: req.user.id,
        type: 'PARTICIPANT_DISQUALIFIED',
        title: `Disqualified: ${existing.tournamentName || `Tournament #${existing.tournamentId}`}`,
        message: req.body?.reason || 'You have been disqualified from this tournament.',
        relatedEntityType: 'registration',
        relatedEntityId: id
      });
    }
    res.json({ message: 'Participant disqualified.', status: REGISTRATION_STATUS.DISQUALIFIED });
  }));

  return router;
}

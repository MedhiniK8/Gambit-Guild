import { ACCOUNT_ROLES } from '../auth/roles.js';

export function requireAccountRole(role, message = 'Account role access required.') {
  return function accountRoleAuthorization(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
    if (req.user.role !== role) return res.status(403).json({ error: message });
    next();
  };
}

export function requireAnyAccountRole(roles, message = 'Account role access required.') {
  const allowedRoles = new Set(roles);
  return function accountRolesAuthorization(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
    if (!allowedRoles.has(req.user.role)) return res.status(403).json({ error: message });
    next();
  };
}

export function requireOrganizer() {
  return requireAccountRole(ACCOUNT_ROLES.ORGANIZER, 'Organizer access required.');
}

export function parseTournamentId(value) {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

export function requireTournamentOwner({ tournaments }) {
  return async function tournamentOwnerAuthorization(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
    if (req.user.role !== ACCOUNT_ROLES.ORGANIZER) {
      return res.status(403).json({ error: 'Organizer access required.' });
    }

    const id = parseTournamentId(req.params.tournamentId ?? req.params.id);
    if (id === null) return res.status(404).json({ error: 'Tournament not found.' });

    try {
      const tournament = await tournaments.findTournamentOwner(id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
      if (tournament.createdBy !== req.user.id) {
        return res.status(403).json({ error: 'Tournament owner access required.' });
      }
      req.tournament = tournament;
      req.tournamentId = id;
      next();
    } catch (error) {
      next(error);
    }
  };
}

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

// Tournament management is a global Organizer permission in V1. This middleware
// validates the resource and exposes its ID, but deliberately does not compare
// createdBy with the authenticated Organizer.
export function requireTournamentManagement({ tournaments }) {
  return async function tournamentManagementAuthorization(req, res, next) {
    const id = parseTournamentId(req.params.tournamentId ?? req.params.id);
    if (id === null) return res.status(404).json({ error: 'Tournament not found.' });
    try {
      const tournament = await tournaments.findTournamentOwner(id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
      req.tournament = tournament;
      req.tournamentId = id;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function getNavigationItemsForRole(role) {
  if (!role) return [];
  if (role === 'ORGANIZER') {
    return [
      { group: 'Administration', to: '/admin', label: 'Overview & Tournaments', key: 'admin', end: true },
      { group: 'Administration', to: '/admin/registrations', label: 'Registrations', key: 'registrations' },
      { group: 'Administration', to: '/admin/retention', label: 'Document Retention', key: 'retention' },
      { group: 'Participation', to: '/tournaments', label: 'Browse Tournaments', key: 'tournaments' },
      { group: 'Participation', to: '/my-registrations', label: 'My Registrations', key: 'my-registrations' },
      { group: 'Account', to: '/notifications', label: 'Notifications', key: 'notifications' },
      { group: 'Account', to: '/settings', label: 'Account Settings', key: 'settings' }
    ];
  }
  if (role === 'PARENT') {
    return [
      { group: 'Parent', to: '/relationships', label: 'Parent Dashboard', key: 'relationships' },
      { group: 'Parent', to: '/tournaments', label: 'Browse Tournaments', key: 'tournaments' },
      { group: 'Account', to: '/notifications', label: 'Notifications', key: 'notifications' },
      { group: 'Account', to: '/settings', label: 'Account Settings', key: 'settings' }
    ];
  }
  if (role === 'ARBITER' || role === 'CHIEF_ARBITER') {
    return [
      { group: 'Officiating', to: '/official/tournaments', label: 'Assigned Tournaments', key: 'official' },
      { group: 'Participation', to: '/tournaments', label: 'Browse Tournaments', key: 'tournaments' },
      { group: 'Participation', to: '/my-registrations', label: 'My Registrations', key: 'my-registrations' },
      { group: 'Account', to: '/notifications', label: 'Notifications', key: 'notifications' },
      { group: 'Account', to: '/settings', label: 'Account Settings', key: 'settings' }
    ];
  }
  if (role === 'PLAYER') {
    return [
      { group: 'Player', to: '/tournaments', label: 'Browse Tournaments', key: 'tournaments' },
      { group: 'Player', to: '/my-registrations', label: 'My Registrations', key: 'my-registrations' },
      { group: 'Player', to: '/relationships', label: 'Add Parent', key: 'relationships' },
      { group: 'Officiating', to: '/official/tournaments', label: 'Official Appointments', key: 'official' },
      { group: 'Account', to: '/notifications', label: 'Notifications', key: 'notifications' },
      { group: 'Account', to: '/settings', label: 'Account Settings', key: 'settings' }
    ];
  }
  return [
    { group: 'General', to: '/tournaments', label: 'Browse Tournaments', key: 'tournaments' },
    { group: 'Account', to: '/notifications', label: 'Notifications', key: 'notifications' },
    { group: 'Account', to: '/settings', label: 'Account Settings', key: 'settings' }
  ];
}

export function evaluatePublicationReadiness({ tournament, rounds = [], standings = [], publishedSnapshot = null }) {
  const checks = [];
  const totalRounds = Number(tournament?.totalRounds || 0);
  if (!totalRounds || totalRounds < 1) {
    checks.push({ ok: false, label: 'Total rounds configured', detail: 'No rounds configured yet. Set totalRounds in Tournament Settings.' });
    return { ready: false, blocker: 'Total rounds must be configured and completed before publishing final standings.', incompleteRound: null, checks };
  }
  const finalRound = rounds.find((r) => r.roundNumber === totalRounds);
  const incompleteRound = rounds.find((r) => r.status !== 'FINALIZED') || (!finalRound ? { roundNumber: totalRounds, status: 'NOT_STARTED' } : null);
  const allFinalized = Boolean(finalRound && finalRound.status === 'FINALIZED' && !incompleteRound);

  checks.push({
    ok: allFinalized,
    label: `All ${totalRounds} round(s) finalized`,
    detail: allFinalized
      ? `Final round (Round ${totalRounds}) is FINALIZED.`
      : `Round ${incompleteRound.roundNumber} is currently ${incompleteRound.status}. Open and finalize it before publishing.`
  });

  const tiedCount = standings.filter((s) => s.isTied).length;
  checks.push({
    ok: true,
    label: 'Tied participants review',
    detail: tiedCount > 0 ? `${tiedCount} participant(s) share equal points and can be ordered via Manual Final Rank.` : 'No equal-point ties detected.'
  });

  checks.push({
    ok: true,
    label: 'Snapshot status',
    detail: publishedSnapshot ? `Already published (v${publishedSnapshot.version}). Republishing creates immutable v${publishedSnapshot.version + 1}.` : 'Ready for initial v1 publication once final round is finalized.'
  });

  const blocker = !allFinalized
    ? `Cannot publish final standings: Round ${incompleteRound.roundNumber} is ${incompleteRound.status} (must be FINALIZED).`
    : null;

  return { ready: allFinalized, blocker, incompleteRound, checks };
}

export function filterAndSortStandings(rows = [], { query = '', ageCategory = '' } = {}) {
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (ageCategory && row.ageCategory !== ageCategory) return false;
    if (q && !String(row.fullName || '').toLowerCase().includes(q)) return false;
    return true;
  });
}

export function relativeTime(value, nowMs = Date.now()) {
  if (!value) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(value).getTime()) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function relatedNotificationPath(item, userRole) {
  if (!item?.relatedEntityType || !item?.relatedEntityId) return '/notifications';
  if (item.relatedEntityType === 'tournament' || item.relatedEntityType === 'leaderboard') {
    return `/tournaments/${item.relatedEntityId}`;
  }
  if (item.relatedEntityType === 'registration') {
    return userRole === 'ORGANIZER' ? '/admin/registrations' : `/my-registrations/${item.relatedEntityId}`;
  }
  if (item.relatedEntityType === 'relationship') {
    return '/relationships';
  }
  return '/notifications';
}

export function getNextTabIndex(key, currentIndex, count) {
  if (!count || count < 1) return -1;
  const safeIndex = currentIndex >= 0 && currentIndex < count ? currentIndex : 0;
  if (key === 'ArrowRight') return (safeIndex + 1) % count;
  if (key === 'ArrowLeft') return (safeIndex - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return -1;
}

export function getTabA11yIds(prefix, tabId) {
  if (!prefix) return { tabId: undefined, panelId: undefined };
  return {
    tabId: `${prefix}-tab-${tabId}`,
    panelId: `${prefix}-panel-${tabId}`
  };
}

export function getTrapFocusTargetIndex(currentIndex, count, shiftKey) {
  if (!count || count < 1) return -1;
  if (shiftKey) {
    return currentIndex <= 0 ? count - 1 : currentIndex - 1;
  }
  return currentIndex === -1 || currentIndex >= count - 1 ? 0 : currentIndex + 1;
}

export function setTournamentPublishError(errorMap = {}, tournamentId, message) {
  if (!tournamentId) return errorMap;
  if (!message) return clearTournamentPublishError(errorMap, tournamentId);
  return { ...errorMap, [tournamentId]: message };
}

export function clearTournamentPublishError(errorMap = {}, tournamentId) {
  if (!tournamentId || !(tournamentId in errorMap)) return errorMap;
  const next = { ...errorMap };
  delete next[tournamentId];
  return next;
}

export function validateAnnouncementInput({ title = '', body = '' } = {}) {
  const cleanTitle = String(title).trim();
  const cleanBody = String(body).trim();
  if (!cleanTitle || !cleanBody) {
    return { valid: false, error: 'Title and message are required.', title: cleanTitle, body: cleanBody };
  }
  return { valid: true, error: '', title: cleanTitle, body: cleanBody };
}

export function getNotificationsPagination({ skip = 0, limit = 20, itemCount = 0 } = {}) {
  const safeLimit = Math.max(1, Number(limit) || 20);
  const safeSkip = Math.max(0, Number(skip) || 0);
  const page = Math.floor(safeSkip / safeLimit) + 1;
  const hasPrevious = safeSkip > 0;
  const hasNext = itemCount >= safeLimit;
  return {
    page,
    limit: safeLimit,
    skip: safeSkip,
    hasPrevious,
    hasNext,
    prevSkip: Math.max(0, safeSkip - safeLimit),
    nextSkip: safeSkip + safeLimit
  };
}

export function resolveStandingsTab({ selectedTab = null, hasPublished = false, availableTabs = [] } = {}) {
  if (!availableTabs.length) return null;
  if (selectedTab && availableTabs.includes(selectedTab)) return selectedTab;
  if (hasPublished && availableTabs.includes('published')) return 'published';
  if (availableTabs.includes('leaderboard')) return 'leaderboard';
  return availableTabs[0];
}

export function buildWithdrawalConfirmationMessage(tournamentName) {
  const label = tournamentName ? `"${tournamentName}"` : 'this tournament';
  return `Are you sure you want to withdraw from ${label}? Your spot will be released and this action cannot be undone.`;
}

export function createStaleRequestGuard() {
  let latestId = 0;
  return {
    next() {
      latestId += 1;
      return latestId;
    },
    isCurrent(id) {
      return id === latestId;
    },
    invalidate() {
      latestId += 1;
      return latestId;
    }
  };
}

export function createDebouncer(callback, delayMs = 300, scheduleFn = setTimeout, cancelFn = clearTimeout) {
  let timer = null;
  let lastArgs = [];
  return {
    trigger(...args) {
      lastArgs = args;
      if (timer !== null) cancelFn(timer);
      timer = scheduleFn(() => {
        timer = null;
        callback(...lastArgs);
      }, delayMs);
    },
    flush(...args) {
      if (timer !== null) {
        cancelFn(timer);
        timer = null;
      }
      callback(...(args.length ? args : lastArgs));
    },
    cancel() {
      if (timer !== null) {
        cancelFn(timer);
        timer = null;
      }
    }
  };
}

export function classifyPlayerRegistrationLifecycle(registration, nowMs = Date.now()) {
  if (!registration) return 'past';
  if (['REJECTED', 'WITHDRAWN', 'DISQUALIFIED'].includes(registration.status)) return 'past';
  if (registration.tournamentCancelled || registration.standingsStatus === 'PUBLISHED') return 'past';
  const refDate = registration.tournamentEndsAt || registration.tournamentStartsAt;
  if (refDate && new Date(refDate).getTime() < nowMs) return 'past';
  return 'active';
}

export function filterEditableScoreTargets(standings = [], currentUserId = null) {
  const verified = standings.filter((row) => row.status === 'VERIFIED');
  const editable = verified.filter((row) => Number(row.participantId) !== Number(currentUserId));
  const selfExcluded = verified.some((row) => Number(row.participantId) === Number(currentUserId));
  return { editable, selfExcluded };
}

export function getScoreEntrySaveState({ existingScore, draftScore, reason = '', allowedScores = [0, 0.5, 1] } = {}) {
  const hasExisting = existingScore !== null && existingScore !== undefined && existingScore !== '';
  const hasDraft = draftScore !== null && draftScore !== undefined && draftScore !== '';
  if (!hasDraft) return { canSave: false, needsReason: false, error: 'Select a score.' };
  const numeric = Number(draftScore);
  if (!Number.isFinite(numeric) || !allowedScores.includes(numeric)) {
    return { canSave: false, needsReason: false, error: `Score must be one of: ${allowedScores.join(', ')}.` };
  }
  const changedExisting = hasExisting && Number(existingScore) !== numeric;
  const trimmedReason = String(reason || '').trim();
  if (hasExisting && trimmedReason.length < 3) {
    return {
      canSave: false,
      needsReason: true,
      changedExisting,
      error: 'Enter a correction reason (at least 3 characters) to update an existing score.'
    };
  }
  return { canSave: true, needsReason: hasExisting, changedExisting, error: '' };
}

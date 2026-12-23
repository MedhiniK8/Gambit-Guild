import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildWithdrawalConfirmationMessage,
  classifyPlayerRegistrationLifecycle,
  clearTournamentPublishError,
  createDebouncer,
  createStaleRequestGuard,
  evaluatePublicationReadiness,
  filterAndSortStandings,
  filterEditableScoreTargets,
  getNavigationItemsForRole,
  getNextTabIndex,
  getNotificationsPagination,
  getScoreEntrySaveState,
  getTabA11yIds,
  getTrapFocusTargetIndex,
  relatedNotificationPath,
  relativeTime,
  resolveStandingsTab,
  setTournamentPublishError,
  validateAnnouncementInput
} from '../src/utils/uiHelpers.js';

const readFrontendFile = (relPath) =>
  fs.readFileSync(path.join(process.cwd(), 'frontend', 'src', relPath), 'utf8');

test('role navigation preserves Add Parent for PLAYER and isolates role items', () => {
  const playerNav = getNavigationItemsForRole('PLAYER');
  assert.ok(playerNav.some((i) => i.label === 'Add Parent' && i.to === '/relationships'));
  assert.ok(!playerNav.some((i) => /guardian/i.test(i.label)));
  assert.ok(!playerNav.some((i) => i.to.startsWith('/admin')));

  const parentNav = getNavigationItemsForRole('PARENT');
  assert.ok(parentNav.some((i) => i.label === 'Parent Dashboard' && i.to === '/relationships'));
  assert.ok(!parentNav.some((i) => i.to === '/my-registrations'));
  assert.ok(!parentNav.some((i) => i.to === '/official/tournaments'));

  const orgNav = getNavigationItemsForRole('ORGANIZER');
  assert.ok(orgNav.some((i) => i.to === '/admin'));
  assert.ok(orgNav.some((i) => i.to === '/admin/registrations'));
  assert.ok(orgNav.some((i) => i.to === '/admin/retention'));

  const arbiterNav = getNavigationItemsForRole('ARBITER');
  assert.ok(arbiterNav.some((i) => i.to === '/official/tournaments'));
  assert.ok(!arbiterNav.some((i) => i.to.startsWith('/admin')));
});

test('evaluatePublicationReadiness identifies exact incomplete round and clears when finalized', () => {
  const blocked = evaluatePublicationReadiness({
    tournament: { totalRounds: 3 },
    rounds: [
      { roundNumber: 1, status: 'FINALIZED' },
      { roundNumber: 2, status: 'OPEN' },
      { roundNumber: 3, status: 'NOT_STARTED' }
    ],
    standings: [{ participantId: 1, isTied: true }, { participantId: 2, isTied: true }]
  });
  assert.equal(blocked.ready, false);
  assert.equal(blocked.incompleteRound.roundNumber, 2);
  assert.match(blocked.blocker, /Round 2 is OPEN/);

  const ready = evaluatePublicationReadiness({
    tournament: { totalRounds: 2 },
    rounds: [
      { roundNumber: 1, status: 'FINALIZED' },
      { roundNumber: 2, status: 'FINALIZED' }
    ],
    standings: [{ participantId: 1, isTied: false }]
  });
  assert.equal(ready.ready, true);
  assert.equal(ready.blocker, null);
});

test('filterAndSortStandings filters by name and age category', () => {
  const rows = [
    { participantId: 1, fullName: 'Aarav Rao', ageCategory: 'U14' },
    { participantId: 2, fullName: 'Meera Nair', ageCategory: 'U18' }
  ];
  assert.equal(filterAndSortStandings(rows, { query: 'aarav' }).length, 1);
  assert.equal(filterAndSortStandings(rows, { ageCategory: 'U18' }).length, 1);
  assert.equal(filterAndSortStandings(rows, { query: 'meera', ageCategory: 'U14' }).length, 0);
});

test('notification routing and relative timestamps resolve cleanly', () => {
  assert.equal(relatedNotificationPath({ relatedEntityType: 'tournament', relatedEntityId: 5 }, 'PLAYER'), '/tournaments/5');
  assert.equal(relatedNotificationPath({ relatedEntityType: 'registration', relatedEntityId: 9 }, 'ORGANIZER'), '/admin/registrations');
  assert.equal(relatedNotificationPath({ relatedEntityType: 'registration', relatedEntityId: 9 }, 'PLAYER'), '/my-registrations/9');
  assert.equal(relatedNotificationPath({ relatedEntityType: 'relationship', relatedEntityId: 2 }, 'PLAYER'), '/relationships');

  const base = Date.UTC(2026, 11, 23, 12, 0, 0);
  assert.equal(relativeTime(new Date(base - 20_000), base), 'just now');
  assert.equal(relativeTime(new Date(base - 180_000), base), '3m ago');
  assert.equal(relativeTime(new Date(base - 7_200_000), base), '2h ago');
});

test('A: Organizer publish errors are isolated per tournament and cleared on success', () => {
  let map = setTournamentPublishError({}, 101, 'Total rounds required before publish');
  map = setTournamentPublishError(map, 202, 'Start date invalid');
  assert.equal(map[101], 'Total rounds required before publish');
  assert.equal(map[202], 'Start date invalid');

  map = clearTournamentPublishError(map, 101);
  assert.equal(map[101], undefined);
  assert.equal(map[202], 'Start date invalid');

  const tournamentsSrc = readFrontendFile('pages/Tournaments.jsx');
  assert.match(tournamentsSrc, /publishErrors\[t\.id\]/);
  assert.match(tournamentsSrc, /clearTournamentPublishError\(curr, t\.id\)/);
  assert.match(tournamentsSrc, /setTournamentPublishError\(curr, t\.id, err\.message\)/);
});

test('B: Announcement editing validates required fields and wires PATCH endpoint', () => {
  const emptyTitle = validateAnnouncementInput({ title: '   ', body: 'Round 2 starts at 10 AM' });
  assert.equal(emptyTitle.valid, false);
  assert.match(emptyTitle.error, /Title and message are required/);

  const emptyBody = validateAnnouncementInput({ title: 'Schedule Update', body: '' });
  assert.equal(emptyBody.valid, false);

  const ok = validateAnnouncementInput({ title: '  Schedule Update ', body: ' Starts at 10:00 IST  ' });
  assert.equal(ok.valid, true);
  assert.equal(ok.title, 'Schedule Update');
  assert.equal(ok.body, 'Starts at 10:00 IST');

  const phaseSrc = readFrontendFile('pages/Phase5_6.jsx');
  assert.match(phaseSrc, /api\.patch\(`\/tournaments\/\$\{tournamentId\}\/announcements\/\$\{editingAnn\.id\}`/);
  assert.match(phaseSrc, /Save Changes/);
});

test('C: Modal and drawer focus helpers wrap cleanly and ui.jsx manages focus, inert, and Escape', () => {
  assert.equal(getTrapFocusTargetIndex(0, 3, false), 1);
  assert.equal(getTrapFocusTargetIndex(2, 3, false), 0);
  assert.equal(getTrapFocusTargetIndex(0, 3, true), 2);
  assert.equal(getTrapFocusTargetIndex(-1, 3, false), 0);
  assert.equal(getTrapFocusTargetIndex(0, 0, false), -1);

  const uiSrc = readFrontendFile('components/ui.jsx');
  assert.match(uiSrc, /createPortal/);
  assert.match(uiSrc, /rootEl\.inert = true/);
  assert.match(uiSrc, /previousFocus\.focus\(\)/);
  assert.match(uiSrc, /event\.key === 'Escape'/);
  assert.match(uiSrc, /event\.key === 'Tab'/);
  assert.match(uiSrc, /getTrapFocusTargetIndex/);
});

test('D & G: AppShell and NotificationBell handle Escape, outside clicks, focus restore, and desktop collapse', () => {
  const shellSrc = readFrontendFile('components/AppShell.jsx');
  assert.match(shellSrc, /desktopCollapsed/);
  assert.match(shellSrc, /Collapse sidebar/);
  assert.match(shellSrc, /Expand sidebar/);
  assert.match(shellSrc, /mobileTriggerRef/);
  assert.match(shellSrc, /mobileCloseRef/);
  assert.match(shellSrc, /event\.key === 'Escape'/);

  const bellSrc = readFrontendFile('components/NotificationBell.jsx');
  assert.match(bellSrc, /event\.key === 'Escape'/);
  assert.match(bellSrc, /mousedown/);
  assert.match(bellSrc, /wrapRef\.current\.contains\(event\.target\)/);
  assert.match(bellSrc, /triggerRef\.current\?\.focus\(\)/);
});

test('E: SectionTabs keyboard navigation supports ArrowLeft, ArrowRight, Home, End and ARIA IDs', () => {
  assert.equal(getNextTabIndex('ArrowRight', 0, 4), 1);
  assert.equal(getNextTabIndex('ArrowRight', 3, 4), 0);
  assert.equal(getNextTabIndex('ArrowLeft', 0, 4), 3);
  assert.equal(getNextTabIndex('ArrowLeft', 2, 4), 1);
  assert.equal(getNextTabIndex('Home', 2, 4), 0);
  assert.equal(getNextTabIndex('End', 0, 4), 3);
  assert.equal(getNextTabIndex('Enter', 1, 4), -1);

  assert.deepEqual(getTabA11yIds('standings', 'published'), {
    tabId: 'standings-tab-published',
    panelId: 'standings-panel-published'
  });

  const uiSrc = readFrontendFile('components/ui.jsx');
  assert.match(uiSrc, /role="tablist"/);
  assert.match(uiSrc, /role="tab"/);
  assert.match(uiSrc, /tabIndex=\{selected \? 0 : -1\}/);
  assert.match(uiSrc, /aria-controls=\{panelId\}/);
});

test('F: Withdrawal confirmation names the tournament and uses ConfirmModal', () => {
  const msg = buildWithdrawalConfirmationMessage('KLE Open 2026');
  assert.match(msg, /"KLE Open 2026"/);
  assert.match(msg, /cannot be undone/i);
  assert.match(buildWithdrawalConfirmationMessage(''), /this tournament/);

  const tournamentsSrc = readFrontendFile('pages/Tournaments.jsx');
  assert.match(tournamentsSrc, /buildWithdrawalConfirmationMessage\(r\.tournamentName\)/);
  assert.match(tournamentsSrc, /confirmLabel="Confirm Withdrawal"/);
});

test('H: Notifications pagination computes page, Previous/Next bounds, and wires limit/skip', () => {
  const page1 = getNotificationsPagination({ skip: 0, limit: 20, itemCount: 20 });
  assert.equal(page1.page, 1);
  assert.equal(page1.hasPrevious, false);
  assert.equal(page1.hasNext, true);
  assert.equal(page1.nextSkip, 20);

  const page2Last = getNotificationsPagination({ skip: 20, limit: 20, itemCount: 7 });
  assert.equal(page2Last.page, 2);
  assert.equal(page2Last.hasPrevious, true);
  assert.equal(page2Last.hasNext, false);
  assert.equal(page2Last.prevSkip, 0);

  const page3Empty = getNotificationsPagination({ skip: 40, limit: 20, itemCount: 0 });
  assert.equal(page3Empty.page, 3);
  assert.equal(page3Empty.hasPrevious, true);
  assert.equal(page3Empty.hasNext, false);
  assert.equal(page3Empty.prevSkip, 20);

  const phaseSrc = readFrontendFile('pages/Phase5_6.jsx');
  assert.match(phaseSrc, /\/notifications\?\$\{params\.toString\(\)\}/);
  assert.match(phaseSrc, /getNotificationsPagination\(\{ skip, limit, itemCount: items\.length \}\)/);
});

test('I: Registration search debounce collapses rapid inputs and guards stale responses', () => {
  const guard = createStaleRequestGuard();
  const r1 = guard.next();
  const r2 = guard.next();
  assert.equal(guard.isCurrent(r1), false);
  assert.equal(guard.isCurrent(r2), true);

  let scheduledFn = null;
  let clearedCount = 0;
  const results = [];
  const debouncer = createDebouncer(
    (q) => results.push(q),
    300,
    (fn) => {
      scheduledFn = fn;
      return Symbol('t');
    },
    () => {
      clearedCount += 1;
    }
  );
  debouncer.trigger('a');
  debouncer.trigger('aa');
  debouncer.trigger('aarav');
  assert.equal(clearedCount, 2);
  assert.equal(results.length, 0);
  scheduledFn();
  assert.deepEqual(results, ['aarav']);

  const regSrc = readFrontendFile('components/OrganizerRegistrationsWorkflow.jsx');
  assert.match(regSrc, /debouncedQuery/);
  assert.match(regSrc, /createStaleRequestGuard/);
  assert.match(regSrc, /setTimeout\(\(\) => \{\s*setDebouncedQuery\(query\);\s*\}, 300\)/);
});

test('J: Leaderboard defaults to published snapshot when present and live standings otherwise', () => {
  assert.equal(
    resolveStandingsTab({ selectedTab: null, hasPublished: true, availableTabs: ['published', 'leaderboard'] }),
    'published'
  );
  assert.equal(
    resolveStandingsTab({ selectedTab: null, hasPublished: false, availableTabs: ['leaderboard', 'my-scores'] }),
    'leaderboard'
  );
  assert.equal(
    resolveStandingsTab({ selectedTab: 'leaderboard', hasPublished: true, availableTabs: ['published', 'leaderboard'] }),
    'leaderboard'
  );
  assert.equal(
    resolveStandingsTab({ selectedTab: 'published', hasPublished: false, availableTabs: ['leaderboard'] }),
    'leaderboard'
  );

  const phaseSrc = readFrontendFile('pages/Phase5_6.jsx');
  assert.match(phaseSrc, /resolveStandingsTab\(\{/);
});

test('FR-05 & FR-07 & FR-10: tournament cancel/unpublish, configurable documents, and Active/Past filters are wired', () => {
  const tournamentsSrc = readFrontendFile('pages/Tournaments.jsx');
  assert.match(tournamentsSrc, /\/organizer\/tournaments\/\$\{t\.id\}\/unpublish/);
  assert.match(tournamentsSrc, /\/organizer\/tournaments\/\$\{cancelTarget\.id\}\/cancel/);
  assert.match(tournamentsSrc, /requireAadhaar/);
  assert.match(tournamentsSrc, /requireStateAssociationId/);
  assert.match(tournamentsSrc, /allowedScores/);
  assert.match(tournamentsSrc, /classifyPlayerRegistrationLifecycle/);

  const now = Date.UTC(2026, 11, 23, 12, 0, 0);
  assert.equal(classifyPlayerRegistrationLifecycle({ status: 'VERIFIED', tournamentStartsAt: '2026-12-30T10:00:00Z' }, now), 'active');
  assert.equal(classifyPlayerRegistrationLifecycle({ status: 'VERIFIED', tournamentCancelled: true, tournamentStartsAt: '2026-12-30T10:00:00Z' }, now), 'past');
  assert.equal(classifyPlayerRegistrationLifecycle({ status: 'VERIFIED', standingsStatus: 'PUBLISHED', tournamentStartsAt: '2026-12-30T10:00:00Z' }, now), 'past');
  assert.equal(classifyPlayerRegistrationLifecycle({ status: 'WITHDRAWN', tournamentStartsAt: '2026-12-30T10:00:00Z' }, now), 'past');
  assert.equal(classifyPlayerRegistrationLifecycle({ status: 'VERIFIED', tournamentEndsAt: '2026-12-20T10:00:00Z' }, now), 'past');
});

test('FR-11 & FR-12: email change UI and Parent live monitoring UI are wired without Guardian wording', () => {
  const appSrc = readFrontendFile('App.jsx');
  assert.match(appSrc, /\/auth\/change-email\/request/);
  assert.match(appSrc, /\/auth\/change-email\/confirm/);

  const phase4Src = readFrontendFile('pages/Phase4.jsx');
  assert.match(phase4Src, /CHILD_EMAIL_CHANGED/);
  assert.match(phase4Src, /\/parent\/children\/\$\{selectedChild\.id\}\/tournaments\/\$\{tournamentId\}\/monitoring/);
  assert.ok(!/guardian/i.test(phase4Src));
});

test('FR-15 & FR-16: score matrix excludes self-participation, enforces overwrite reason, and uses tournament allowedScores', () => {
  const standings = [
    { participantId: 10, fullName: 'Self Official', status: 'VERIFIED' },
    { participantId: 11, fullName: 'Other Player', status: 'VERIFIED' },
    { participantId: 12, fullName: 'Withdrawn Player', status: 'WITHDRAWN' }
  ];
  const { editable, selfExcluded } = filterEditableScoreTargets(standings, 10);
  assert.equal(selfExcluded, true);
  assert.deepEqual(editable.map((r) => r.participantId), [11]);

  assert.equal(getScoreEntrySaveState({ existingScore: null, draftScore: '2', allowedScores: [0, 1, 2] }).canSave, true);
  assert.equal(getScoreEntrySaveState({ existingScore: null, draftScore: '0.5', allowedScores: [0, 1, 2] }).canSave, false);
  assert.equal(getScoreEntrySaveState({ existingScore: 1, draftScore: '2', reason: '', allowedScores: [0, 1, 2] }).canSave, false);
  assert.equal(getScoreEntrySaveState({ existingScore: 1, draftScore: '2', reason: 'Sheet fix', allowedScores: [0, 1, 2] }).canSave, true);

  const phaseSrc = readFrontendFile('pages/Phase5_6.jsx');
  assert.match(phaseSrc, /Round-Wise Score Matrix/);
  assert.match(phaseSrc, /filterEditableScoreTargets\(data\.standings, user\?\.id\)/);
  assert.match(phaseSrc, /getScoreEntrySaveState\(/);
});

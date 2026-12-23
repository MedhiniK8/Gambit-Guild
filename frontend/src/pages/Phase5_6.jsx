import { useCallback, useEffect, useState } from 'react';
import { NavLink, useParams } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  Check,
  CheckCheck,
  CheckCircle2,
  Lock,
  Megaphone,
  MessageSquare,
  ShieldAlert,
  Trophy,
  XCircle
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { relatedNotificationPath, relativeTime } from '../components/NotificationBell';
import LeaderboardTable from '../components/LeaderboardTable';
import {
  EmptyState,
  InlineAlert,
  LoadingState,
  MetricGrid,
  PageHeader,
  SectionTabs,
  StatusBadge
} from '../components/ui';

import {
  evaluatePublicationReadiness,
  filterEditableScoreTargets,
  getNotificationsPagination,
  getScoreEntrySaveState,
  getTabA11yIds,
  resolveStandingsTab,
  validateAnnouncementInput
} from '../utils/uiHelpers';

export { evaluatePublicationReadiness };

const PARTICIPANT_ROLES = new Set(['PLAYER', 'ORGANIZER', 'ARBITER', 'CHIEF_ARBITER']);
const OFFICIAL_MANAGEMENT_ROLES = new Set(['ORGANIZER', 'PLAYER', 'ARBITER', 'CHIEF_ARBITER']);
const formatDate = (value) => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value)) : '—';

export function NotificationsInbox() {
  const { user } = useAuth();
  const [items, setItems] = useState([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [skip, setSkip] = useState(0);
  const limit = 20;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: String(limit), skip: String(skip) });
      if (unreadOnly) params.set('unreadOnly', 'true');
      const data = await api.get(`/notifications?${params.toString()}`);
      setItems(data.notifications || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [unreadOnly, skip]);

  useEffect(() => { load(); }, [load]);

  const pagination = getNotificationsPagination({ skip, limit, itemCount: items.length });

  const markOne = async (id) => {
    setError('');
    try {
      await api.patch(`/notifications/${id}/read`, {});
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const markAll = async () => {
    setError('');
    setMessage('');
    try {
      await api.post('/notifications/read-all', {});
      setMessage('All notifications marked as read.');
      if (unreadOnly && skip > 0) {
        setSkip(0);
      } else {
        load();
      }
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Notification center"
        title="Inbox"
        subtitle="In-website updates for registrations, rounds, scores, announcements, and appointments."
        actions={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => { setSkip(0); setUnreadOnly((v) => !v); }}>
              {unreadOnly ? 'Show all' : 'Unread only'}
            </button>
            <button type="button" className="btn btn-primary" onClick={markAll}>
              <CheckCheck size={15} /> Mark all read
            </button>
          </>
        )}
      />
      <InlineAlert tone="error" message={error} onDismiss={() => setError('')} />
      <InlineAlert tone="success" message={message} onDismiss={() => setMessage('')} />
      <section className="panel">
        {loading ? (
          <LoadingState message="Loading notifications…" />
        ) : !items.length ? (
          <EmptyState
            title={pagination.hasPrevious ? 'No more notifications on this page' : 'No notifications'}
            description={pagination.hasPrevious
              ? 'Use Previous to return to earlier notifications.'
              : (unreadOnly ? 'You have no unread notifications.' : 'Tournament updates and requests will appear here.')}
            action={pagination.hasPrevious && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSkip(pagination.prevSkip)}>
                Go to previous page
              </button>
            )}
          />
        ) : (
          <div className="list-stack">
            {items.map((item) => (
              <article className={`list-card ${item.isRead ? '' : 'notif-item unread'}`} key={item._id}>
                <div className="list-card-main">
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <StatusBadge tone={item.isRead ? 'neutral' : 'warning'}>{item.isRead ? 'Read' : 'Unread'}</StatusBadge>
                    <span className="eyebrow">{item.type} · {relativeTime(item.createdAt)}</span>
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.message}</p>
                </div>
                <div className="list-card-actions">
                  <NavLink className="btn btn-secondary btn-sm" to={relatedNotificationPath(item, user?.role)}>
                    Open <ArrowRight size={14} />
                  </NavLink>
                  {!item.isRead && (
                    <button type="button" className="btn btn-quiet btn-sm" onClick={() => markOne(item._id)}>
                      <Check size={14} /> Mark read
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
        {!loading && (items.length > 0 || pagination.hasPrevious) && (
          <div className="list-card-actions" style={{ marginTop: 16, justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="muted" style={{ fontSize: 13 }}>
              Page {pagination.page} · Showing {items.length} notification{items.length === 1 ? '' : 's'}
            </span>
            <div className="list-card-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!pagination.hasPrevious}
                onClick={() => setSkip(pagination.prevSkip)}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!pagination.hasNext}
                onClick={() => setSkip(pagination.nextSkip)}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export function TournamentStandingsSection({ tournament }) {
  const { user } = useAuth();
  const [selectedTab, setSelectedTab] = useState(null);
  const [live, setLive] = useState(null);
  const [published, setPublished] = useState(null);
  const [ageCategory, setAgeCategory] = useState('');
  const [myScores, setMyScores] = useState(null);
  const [announcements, setAnnouncements] = useState([]);
  const [queries, setQueries] = useState([]);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  const loadStandings = useCallback(async () => {
    try {
      const qs = ageCategory ? `?ageCategory=${encodeURIComponent(ageCategory)}` : '';
      const [liveData, pubData] = await Promise.all([
        api.get(`/tournaments/${tournament.id}/standings${qs}`),
        api.get(`/tournaments/${tournament.id}/standings/published`)
      ]);
      setLive(liveData);
      setPublished(pubData.snapshot);
    } catch (err) {
      setError(err.message);
    }
  }, [tournament.id, ageCategory]);

  useEffect(() => { loadStandings(); }, [loadStandings]);

  useEffect(() => {
    if (!user) return;
    api.get(`/tournaments/${tournament.id}/announcements`)
      .then((data) => setAnnouncements(data.announcements || []))
      .catch(() => setAnnouncements([]));
    if (PARTICIPANT_ROLES.has(user.role)) {
      api.get(`/tournaments/${tournament.id}/my-scores`)
        .then((data) => setMyScores(data.participant || null))
        .catch(() => setMyScores(null));
      api.get(`/tournaments/${tournament.id}/queries`)
        .then((data) => setQueries(data.queries || []))
        .catch(() => setQueries([]));
    }
  }, [tournament.id, user]);

  const submitQuery = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMsg('');
    try {
      await api.post(`/tournaments/${tournament.id}/queries`, { subject, message });
      setSubject('');
      setMessage('');
      setStatusMsg('Query sent to the Organizer.');
      const data = await api.get(`/tournaments/${tournament.id}/queries`);
      setQueries(data.queries || []);
    } catch (err) {
      setError(err.message);
    }
  };

  const tabs = [
    ...(published ? [{ id: 'published', label: `Published Final (v${published.version})`, icon: <Trophy size={15} /> }] : []),
    { id: 'leaderboard', label: 'Live Standings' },
    ...(myScores ? [{ id: 'my-scores', label: 'My Scores', icon: <Award size={15} /> }] : []),
    ...(announcements.length > 0 ? [{ id: 'announcements', label: 'Announcements', count: announcements.length, icon: <Megaphone size={15} /> }] : []),
    ...(user && PARTICIPANT_ROLES.has(user.role) ? [{ id: 'queries', label: 'Ask Organizer', count: queries.length || null, icon: <MessageSquare size={15} /> }] : [])
  ];

  const resolvedTab = resolveStandingsTab({
    selectedTab,
    hasPublished: Boolean(published),
    availableTabs: tabs.map((t) => t.id)
  });
  const standingsTabA11y = getTabA11yIds('standings', resolvedTab);

  return (
    <div style={{ marginTop: 24 }}>
      <InlineAlert tone="error" message={error} onDismiss={() => setError('')} />
      <SectionTabs tabs={tabs} activeTab={resolvedTab} onChange={setSelectedTab} label="Tournament results and updates" idPrefix="standings" />

      <div role="tabpanel" id={standingsTabA11y.panelId} aria-labelledby={standingsTabA11y.tabId}>
        {resolvedTab === 'published' && published && (
        <LeaderboardTable
          tournamentName={published.tournamentName || tournament.name}
          standings={published.standings}
          totalRounds={published.totalRounds}
          statusMode="PUBLISHED"
          version={published.version}
          publishedAt={published.publishedAt}
          ageCategories={tournament.ageCategories || []}
        />
      )}

      {resolvedTab === 'leaderboard' && live && (
        <LeaderboardTable
          tournamentName={tournament.name}
          standings={live.standings}
          totalRounds={live.totalRounds}
          statusMode={live.standingsStatus}
          ageCategories={tournament.ageCategories || []}
          selectedAgeCategory={ageCategory}
          onAgeCategoryChange={setAgeCategory}
        />
      )}

      {resolvedTab === 'my-scores' && myScores && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>My Round-by-Round Performance</h2>
              <p>Individual round scores and total points for {tournament.name}.</p>
            </div>
            <StatusBadge tone="success">Total: {myScores.totalPoints} pts</StatusBadge>
          </div>
          <div className="metric-grid">
            <div className="metric-card">
              <div className="metric-card-label">Current Rank</div>
              <div className="metric-card-value">#{myScores.rank}</div>
            </div>
            <div className="metric-card">
              <div className="metric-card-label">Total Points</div>
              <div className="metric-card-value">{myScores.totalPoints}</div>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Round</th>
                  <th className="num">Score</th>
                </tr>
              </thead>
              <tbody>
                {myScores.roundScores.map((r) => (
                  <tr key={r.roundNumber}>
                    <td>Round {r.roundNumber}</td>
                    <td className="num">{r.score ?? 'Not recorded'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {resolvedTab === 'announcements' && (
        <section className="panel">
          <div className="panel-header"><h2>Tournament Announcements</h2></div>
          <div className="list-stack">
            {announcements.map((a) => (
              <article className="list-card" key={a._id}>
                <div className="list-card-main">
                  <h3>{a.title}</h3>
                  <p style={{ color: 'var(--ink)' }}>{a.body}</p>
                  <small className="muted">{formatDate(a.createdAt)}</small>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {resolvedTab === 'queries' && user && PARTICIPANT_ROLES.has(user.role) && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Ask Organizer</h2>
              <p>Send a tournament-specific question directly to the Organizer.</p>
            </div>
          </div>
          <InlineAlert tone="success" message={statusMsg} onDismiss={() => setStatusMsg('')} />
          <form className="form-stack" onSubmit={submitQuery}>
            <label className="field"><span>Subject *</span><input value={subject} onChange={(e) => setSubject(e.target.value)} required /></label>
            <label className="field"><span>Question *</span><textarea rows="3" value={message} onChange={(e) => setMessage(e.target.value)} required /></label>
            <div><button className="btn btn-primary">Submit query</button></div>
          </form>
          {queries.length > 0 && (
            <div className="list-stack" style={{ marginTop: 18 }}>
              {queries.map((q) => (
                <article className="list-card" key={q._id}>
                  <div className="list-card-main">
                    <StatusBadge tone={q.status === 'ANSWERED' ? 'success' : 'warning'}>{q.status}</StatusBadge>
                    <h3>{q.subject}</h3>
                    <p style={{ color: 'var(--ink)' }}>{q.message}</p>
                    {q.reply && <InlineAlert tone="info" message={`Organizer reply: ${q.reply}`} />}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
      </div>
    </div>
  );
}

export function TournamentOperationsWorkspace({ tournamentId, activeSection = null, onSectionChange = null }) {
  const { user } = useAuth();
  const [internalTab, setInternalTab] = useState('rounds');
  const currentTab = activeSection || internalTab;
  const setTab = onSectionChange || setInternalTab;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [roundFeedback, setRoundFeedback] = useState({ tone: '', text: '' });
  const [scoreFeedback, setScoreFeedback] = useState({ tone: '', text: '' });
  const [tieFeedback, setTieFeedback] = useState({ tone: '', text: '' });
  const [publishFeedback, setPublishFeedback] = useState({ tone: '', text: '' });
  const [annFeedback, setAnnFeedback] = useState({ tone: '', text: '' });
  const [commFeedback, setCommFeedback] = useState({ tone: '', text: '' });

  const [scoreRound, setScoreRound] = useState(1);
  const [scoreDrafts, setScoreDrafts] = useState({});
  const [scoreReasons, setScoreReasons] = useState({});
  const [savingRowId, setSavingRowId] = useState(null);

  const [tieRanks, setTieRanks] = useState({});
  const [tieReason, setTieReason] = useState('');
  const [publishReason, setPublishReason] = useState('');

  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [announcements, setAnnouncements] = useState([]);
  const [editingAnn, setEditingAnn] = useState(null);
  const [editAnnError, setEditAnnError] = useState('');
  const [editAnnBusy, setEditAnnBusy] = useState(false);

  const [queries, setQueries] = useState([]);
  const [replyText, setReplyText] = useState({});
  const [coordNotes, setCoordNotes] = useState([]);
  const [coordMsg, setCoordMsg] = useState('');

  const [auditLogs, setAuditLogs] = useState([]);
  const [auditFilter, setAuditFilter] = useState('');
  const [auditActor, setAuditActor] = useState('');
  const [auditSkip, setAuditSkip] = useState(0);
  const [auditTotal, setAuditTotal] = useState(0);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const mgmt = await api.get(`/official/tournaments/${tournamentId}/management`);
      setData(mgmt);
      const ranks = {};
      for (const row of mgmt.standings || []) {
        ranks[row.participantId] = row.manualFinalRank || row.rank;
      }
      setTieRanks(ranks);
      if (mgmt.rounds?.length) {
        const open = mgmt.rounds.find((r) => r.status === 'OPEN') || mgmt.rounds[0];
        setScoreRound((prev) => (mgmt.rounds.some((r) => r.roundNumber === prev) ? prev : open.roundNumber));
      }
      const [annRes, coordRes] = await Promise.all([
        api.get(`/tournaments/${tournamentId}/announcements`).catch(() => ({ announcements: [] })),
        api.get(`/tournaments/${tournamentId}/coordination`).catch(() => ({ notes: [] }))
      ]);
      setAnnouncements(annRes.announcements || []);
      setCoordNotes(coordRes.notes || []);
      if (mgmt.actorRole === 'ORGANIZER') {
        const qRes = await api.get(`/tournaments/${tournamentId}/queries`).catch(() => ({ queries: [] }));
        setQueries(qRes.queries || []);
      }
      if (mgmt.actorRole === 'ORGANIZER' || mgmt.actorRole === 'CHIEF_ARBITER') {
        const params = new URLSearchParams();
        if (auditFilter) params.set('actionType', auditFilter);
        if (auditActor.trim()) params.set('actorId', auditActor.trim());
        params.set('limit', '20');
        params.set('skip', String(auditSkip));
        const aRes = await api.get(`/tournaments/${tournamentId}/audit-logs?${params}`).catch(() => ({ logs: [], total: 0 }));
        setAuditLogs(aRes.logs || []);
        setAuditTotal(aRes.total ?? (aRes.logs || []).length);
      }
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, [tournamentId, auditFilter, auditActor, auditSkip]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const runAction = async (setFeedback, fn, successFallback) => {
    setFeedback({ tone: '', text: '' });
    try {
      const res = await fn();
      setFeedback({ tone: 'success', text: res?.message || successFallback });
      await loadAll();
    } catch (err) {
      setFeedback({ tone: 'error', text: err.message });
    }
  };

  if (loading) return <LoadingState message="Loading tournament operations…" />;
  if (!data) return <InlineAlert tone="error" message={loadError || 'Unable to load tournament operations.'} />;

  const isOrganizer = data.actorRole === 'ORGANIZER';
  const isChiefOrOrg = isOrganizer || data.actorRole === 'CHIEF_ARBITER';
  const readiness = evaluatePublicationReadiness({
    tournament: data.tournament,
    rounds: data.rounds,
    standings: data.standings,
    publishedSnapshot: data.publishedSnapshot
  });

  const sections = [
    { id: 'rounds', label: 'Rounds & Scoring', count: data.rounds?.length || 0 },
    { id: 'standings', label: 'Standings Preview', count: data.standings?.length || 0 },
    ...(isChiefOrOrg ? [{ id: 'publication', label: 'Final Publication' }] : []),
    ...(isOrganizer ? [{ id: 'announcements', label: 'Announcements', count: announcements.length }] : []),
    { id: 'coordination', label: isOrganizer ? 'Queries & Coordination' : 'Coordination' },
    ...(isChiefOrOrg ? [{ id: 'audit', label: 'Audit Logs', count: auditTotal }] : [])
  ];

  const resolvedTab = sections.some((s) => s.id === currentTab) ? currentTab : 'rounds';
  const opsTabA11y = !onSectionChange ? getTabA11yIds('ops-workspace', resolvedTab) : {};

  return (
    <div>
      {!onSectionChange && (
        <SectionTabs tabs={sections} activeTab={resolvedTab} onChange={setTab} label="Official workspace sections" idPrefix="ops-workspace" />
      )}

      <div
        role={!onSectionChange ? 'tabpanel' : undefined}
        id={!onSectionChange ? opsTabA11y.panelId : undefined}
        aria-labelledby={!onSectionChange ? opsTabA11y.tabId : undefined}
      >
      {resolvedTab === 'rounds' && (
        <div className="form-stack">
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>Round Lifecycle</h2>
                <p>Open rounds sequentially for score entry and finalize completed rounds.</p>
              </div>
              {data.tournament?.roundsLocked && (
                <StatusBadge tone="info"><Lock size={11} /> Total rounds locked</StatusBadge>
              )}
            </div>
            <InlineAlert tone={roundFeedback.tone || 'info'} message={roundFeedback.text} onDismiss={() => setRoundFeedback({ tone: '', text: '' })} />
            {!data.rounds.length ? (
              <EmptyState title="No rounds configured" description="Set totalRounds in Tournament Settings before opening Round 1." />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Round</th>
                      <th>Status</th>
                      <th>Opened</th>
                      <th>Finalized</th>
                      {isChiefOrOrg && <th className="num">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {data.rounds.map((r) => (
                      <tr key={r.roundNumber}>
                        <td><strong>Round {r.roundNumber}</strong></td>
                        <td>
                          <StatusBadge tone={r.status === 'FINALIZED' ? 'success' : r.status === 'OPEN' ? 'warning' : 'neutral'}>
                            {r.status}
                          </StatusBadge>
                        </td>
                        <td>{r.openedAt ? formatDate(r.openedAt) : '—'}</td>
                        <td>{r.finalizedAt ? formatDate(r.finalizedAt) : '—'}</td>
                        {isChiefOrOrg && (
                          <td className="num">
                            {r.status === 'NOT_STARTED' && (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => runAction(setRoundFeedback, () => api.post(`/tournaments/${tournamentId}/rounds/${r.roundNumber}/open`, {}), `Round ${r.roundNumber} opened.`)}
                              >
                                Open Round
                              </button>
                            )}
                            {r.status === 'OPEN' && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => runAction(setRoundFeedback, () => api.post(`/tournaments/${tournamentId}/rounds/${r.roundNumber}/finalize`, {}), `Round ${r.roundNumber} finalized.`)}
                              >
                                Finalize Round
                              </button>
                            )}
                            {r.status === 'FINALIZED' && <span className="muted">Completed</span>}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>Round-Wise Score Matrix</h2>
                <p>
                  Allowed values for this tournament:{' '}
                  <strong>{(data.tournament?.allowedScores || [0, 0.5, 1]).join(', ')}</strong>.
                  {' '}Changing an existing score requires a correction reason.
                </p>
              </div>
              <label className="field" style={{ minWidth: 220 }}>
                <span>Active round</span>
                <select
                  value={scoreRound}
                  onChange={(e) => {
                    setScoreRound(Number(e.target.value));
                    setScoreDrafts({});
                    setScoreReasons({});
                    setScoreFeedback({ tone: '', text: '' });
                  }}
                >
                  {data.rounds.map((r) => (
                    <option key={r.roundNumber} value={r.roundNumber}>
                      Round {r.roundNumber} ({r.status})
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <InlineAlert tone={scoreFeedback.tone || 'info'} message={scoreFeedback.text} onDismiss={() => setScoreFeedback({ tone: '', text: '' })} />

            {(() => {
              const allowedScores = data.tournament?.allowedScores || [0, 0.5, 1];
              const selectedRoundObj = data.rounds.find((r) => r.roundNumber === scoreRound);
              const { editable, selfExcluded } = filterEditableScoreTargets(data.standings, user?.id);
              const roundNotStarted = !selectedRoundObj || selectedRoundObj.status === 'NOT_STARTED';
              const roundFinalizedReadonly = selectedRoundObj?.status === 'FINALIZED' && !isChiefOrOrg;

              return (
                <div className="form-stack">
                  {selfExcluded && (
                    <InlineAlert
                      tone="info"
                      message="Your own verified tournament participation is excluded from score entry to enforce self-scoring prevention."
                    />
                  )}
                  {roundNotStarted && data.rounds.length > 0 && (
                    <InlineAlert tone="warning" message={`Round ${scoreRound} has not started yet. Open the round before entering scores.`} />
                  )}
                  {roundFinalizedReadonly && (
                    <InlineAlert tone="warning" message={`Round ${scoreRound} is FINALIZED. Only an Organizer or Chief Arbiter may correct finalized scores.`} />
                  )}
                  {!data.rounds.length ? (
                    <EmptyState title="No rounds available" description="Configure totalRounds before recording scores." />
                  ) : !editable.length ? (
                    <EmptyState title="No editable participants" description="Verified participants (excluding yourself) appear here for score entry." />
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Player</th>
                            <th className="num">Total</th>
                            <th>R{scoreRound} Current</th>
                            <th>Set Score</th>
                            <th>Correction Reason</th>
                            <th className="num">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {editable.map((row) => {
                            const existingEntry = (row.roundScores || []).find((r) => r.roundNumber === scoreRound);
                            const existingScore = existingEntry?.score ?? null;
                            const draftVal = scoreDrafts[row.participantId] !== undefined
                              ? scoreDrafts[row.participantId]
                              : (existingScore !== null ? String(existingScore) : '');
                            const reasonVal = scoreReasons[row.participantId] ?? '';
                            const saveCheck = getScoreEntrySaveState({
                              existingScore,
                              draftScore: draftVal,
                              reason: reasonVal,
                              allowedScores
                            });
                            const rowDisabled = roundNotStarted || roundFinalizedReadonly || savingRowId === row.participantId;
                            return (
                              <tr key={row.participantId}>
                                <td>
                                  <strong>{row.fullName}</strong>
                                  <div className="muted">#{row.participantId} · {row.ageCategory || 'Open'}</div>
                                </td>
                                <td className="num tabular">{row.totalPoints}</td>
                                <td className="tabular">
                                  {existingScore !== null ? (
                                    <StatusBadge tone="success">{existingScore}</StatusBadge>
                                  ) : (
                                    <span className="muted">Not set</span>
                                  )}
                                </td>
                                <td>
                                  <select
                                    className="select-input"
                                    aria-label={`Round ${scoreRound} score for ${row.fullName}`}
                                    disabled={rowDisabled}
                                    value={draftVal}
                                    onChange={(e) => setScoreDrafts((curr) => ({ ...curr, [row.participantId]: e.target.value }))}
                                  >
                                    <option value="">Select score</option>
                                    {allowedScores.map((val) => (
                                      <option key={val} value={String(val)}>{val}</option>
                                    ))}
                                  </select>
                                </td>
                                <td>
                                  <input
                                    className="text-input"
                                    aria-label={`Correction reason for ${row.fullName}`}
                                    disabled={rowDisabled}
                                    value={reasonVal}
                                    onChange={(e) => setScoreReasons((curr) => ({ ...curr, [row.participantId]: e.target.value }))}
                                    placeholder={existingScore !== null ? 'Required to overwrite existing score *' : 'Optional note'}
                                  />
                                </td>
                                <td className="num">
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={rowDisabled || !saveCheck.canSave}
                                    title={saveCheck.error || undefined}
                                    onClick={async () => {
                                      setSavingRowId(row.participantId);
                                      await runAction(
                                        setScoreFeedback,
                                        () => api.put(`/tournaments/${tournamentId}/rounds/${scoreRound}/scores`, {
                                          participantId: row.participantId,
                                          score: Number(draftVal),
                                          reason: reasonVal
                                        }),
                                        existingScore !== null ? `Round ${scoreRound} score updated for ${row.fullName}.` : `Round ${scoreRound} score saved for ${row.fullName}.`
                                      );
                                      setScoreReasons((curr) => ({ ...curr, [row.participantId]: '' }));
                                      setSavingRowId(null);
                                    }}
                                  >
                                    {savingRowId === row.participantId ? 'Saving…' : existingScore !== null ? 'Update' : 'Save'}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })()}
          </section>
        </div>
      )}

      {resolvedTab === 'standings' && (
        <LeaderboardTable
          tournamentName={data.tournament?.name}
          standings={data.standings}
          totalRounds={data.tournament?.totalRounds || 0}
          statusMode={data.standingsStatus}
          ageCategories={data.tournament?.ageCategories || []}
        />
      )}

      {resolvedTab === 'publication' && isChiefOrOrg && (
        <div className="form-stack">
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>Publication Readiness &amp; Final Publication</h2>
                <p>Explicit publication creates an immutable snapshot in standings history.</p>
              </div>
              <StatusBadge tone={readiness.ready ? 'success' : 'warning'}>
                {readiness.ready ? 'Ready to publish' : 'Action required'}
              </StatusBadge>
            </div>

            <div className="readiness-list">
              {readiness.checks.map((item) => (
                <div className="readiness-item" key={item.label}>
                  <div className="readiness-item-left">
                    {item.ok ? <CheckCircle2 size={16} color="var(--success)" /> : <XCircle size={16} color="var(--danger)" />}
                    <div>
                      <strong>{item.label}</strong>
                      <div className="muted">{item.detail}</div>
                    </div>
                  </div>
                  {!item.ok && readiness.incompleteRound && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTab('rounds')}>
                      Go to Round {readiness.incompleteRound.roundNumber}
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="form-stack" style={{ marginTop: 14 }}>
              <label className="field">
                <span>Publication note {data.publishedSnapshot ? '(required when publishing a new version) *' : '(optional)'}</span>
                <input
                  value={publishReason}
                  onChange={(e) => setPublishReason(e.target.value)}
                  placeholder="Describe final standings publication or version update"
                />
              </label>

              <div className="list-card-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  onClick={() => runAction(
                    setPublishFeedback,
                    () => api.post(`/tournaments/${tournamentId}/publish-standings`, {
                      republish: Boolean(data.publishedSnapshot),
                      reason: publishReason
                    }),
                    'Final standings published.'
                  )}
                >
                  <Trophy size={16} />
                  {data.publishedSnapshot
                    ? `Publish New Version (v${data.publishedSnapshot.version + 1})`
                    : 'Publish Final Standings'}
                </button>
              </div>

              {!readiness.ready && !publishFeedback.text && (
                <InlineAlert
                  tone="warning"
                  message={readiness.blocker}
                  action={readiness.incompleteRound && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTab('rounds')}>
                      Open Rounds &amp; Scoring to finalize Round {readiness.incompleteRound.roundNumber}
                    </button>
                  )}
                />
              )}
              <InlineAlert
                tone={publishFeedback.tone || 'error'}
                message={publishFeedback.text}
                action={publishFeedback.tone === 'error' && readiness.incompleteRound && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTab('rounds')}>
                    Resolve in Rounds &amp; Scoring (Round {readiness.incompleteRound.roundNumber})
                  </button>
                )}
                onDismiss={() => setPublishFeedback({ tone: '', text: '' })}
              />
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>Manual Tie-Break Rank Ordering</h2>
                <p>Assign manualFinalRank positions for equal-point participants without altering round scores or total points.</p>
              </div>
            </div>
            <InlineAlert tone={tieFeedback.tone || 'info'} message={tieFeedback.text} onDismiss={() => setTieFeedback({ tone: '', text: '' })} />
            {!data.standings.length ? (
              <EmptyState title="No participants to rank" description="Verified participants appear here once registered." />
            ) : (
              <>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Current</th>
                        <th>Player</th>
                        <th className="num">Total Points</th>
                        <th>Tie Status</th>
                        <th className="num">Manual Final Rank</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.standings.map((row) => (
                        <tr key={row.participantId}>
                          <td className="tabular">#{row.rank}</td>
                          <td><strong>{row.fullName}</strong></td>
                          <td className="num total-points">{row.totalPoints}</td>
                          <td>{row.isTied ? <StatusBadge tone="warning">Tie Group {row.tieGroup}</StatusBadge> : <span className="muted">—</span>}</td>
                          <td className="num">
                            <input
                              type="number"
                              min="1"
                              className="text-input tabular"
                              aria-label={`Manual rank for ${row.fullName}`}
                              style={{ width: 84, textAlign: 'right' }}
                              value={tieRanks[row.participantId] ?? ''}
                              onChange={(e) => setTieRanks((curr) => ({ ...curr, [row.participantId]: Number(e.target.value) }))}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="toolbar" style={{ marginTop: 14, marginBottom: 0 }}>
                  <input
                    className="text-input"
                    style={{ flex: 1 }}
                    placeholder="Reason for manual tie-break rank adjustment *"
                    value={tieReason}
                    onChange={(e) => setTieReason(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => runAction(
                      setTieFeedback,
                      () => api.put(`/tournaments/${tournamentId}/tie-breaks`, {
                        rankings: data.standings.map((r) => ({ participantId: r.participantId, manualFinalRank: Number(tieRanks[r.participantId]) })),
                        reason: tieReason
                      }),
                      'Manual tie-break order saved.'
                    )}
                  >
                    Save Tie-Break Order
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {resolvedTab === 'announcements' && isOrganizer && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Tournament Announcements</h2>
              <p>Post updates delivered via in-website notifications to eligible participants and linked parents.</p>
            </div>
          </div>
          <InlineAlert tone={annFeedback.tone || 'info'} message={annFeedback.text} onDismiss={() => setAnnFeedback({ tone: '', text: '' })} />
          <form
            className="form-stack"
            onSubmit={(e) => {
              e.preventDefault();
              runAction(setAnnFeedback, async () => {
                await api.post(`/tournaments/${tournamentId}/announcements`, { title: annTitle, body: annBody });
                setAnnTitle('');
                setAnnBody('');
                return { message: 'Announcement posted.' };
              });
            }}
          >
            <label className="field"><span>Title *</span><input value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} required /></label>
            <label className="field"><span>Message *</span><textarea rows="3" value={annBody} onChange={(e) => setAnnBody(e.target.value)} required /></label>
            <div><button className="btn btn-primary">Post Announcement</button></div>
          </form>
          {announcements.length > 0 && (
            <div className="list-stack" style={{ marginTop: 16 }}>
              {announcements.map((a) => {
                const isEditingThis = editingAnn?.id === a._id;
                return (
                  <article className="list-card" key={a._id}>
                    <div className="list-card-main">
                      {isEditingThis ? (
                        <form
                          className="form-stack"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (editAnnBusy) return;
                            const check = validateAnnouncementInput({ title: editingAnn.title, body: editingAnn.body });
                            if (!check.valid) {
                              setEditAnnError(check.error);
                              return;
                            }
                            setEditAnnBusy(true);
                            setEditAnnError('');
                            setAnnFeedback({ tone: '', text: '' });
                            try {
                              await api.patch(`/tournaments/${tournamentId}/announcements/${editingAnn.id}`, {
                                title: check.title,
                                body: check.body
                              });
                              setEditingAnn(null);
                              setAnnFeedback({ tone: 'success', text: 'Announcement updated.' });
                              await loadAll();
                            } catch (err) {
                              setEditAnnError(err.message);
                            } finally {
                              setEditAnnBusy(false);
                            }
                          }}
                        >
                          <InlineAlert tone="error" message={editAnnError} onDismiss={() => setEditAnnError('')} />
                          <label className="field">
                            <span>Title *</span>
                            <input
                              value={editingAnn.title}
                              onChange={(e) => setEditingAnn((curr) => ({ ...curr, title: e.target.value }))}
                              required
                            />
                          </label>
                          <label className="field">
                            <span>Message *</span>
                            <textarea
                              rows="3"
                              value={editingAnn.body}
                              onChange={(e) => setEditingAnn((curr) => ({ ...curr, body: e.target.value }))}
                              required
                            />
                          </label>
                          <div className="list-card-actions">
                            <button type="submit" className="btn btn-primary btn-sm" disabled={editAnnBusy}>
                              {editAnnBusy ? 'Saving…' : 'Save Changes'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-quiet btn-sm"
                              disabled={editAnnBusy}
                              onClick={() => { setEditingAnn(null); setEditAnnError(''); }}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <h3>{a.title}</h3>
                          <p style={{ color: 'var(--ink)' }}>{a.body}</p>
                          <small className="muted">{formatDate(a.createdAt)}</small>
                        </>
                      )}
                    </div>
                    {!isEditingThis && (
                      <div className="list-card-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setEditAnnError('');
                            setAnnFeedback({ tone: '', text: '' });
                            setEditingAnn({ id: a._id, title: a.title || '', body: a.body || '' });
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => runAction(setAnnFeedback, () => api.delete(`/tournaments/${tournamentId}/announcements/${a._id}`), 'Announcement deleted.')}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {resolvedTab === 'coordination' && (
        <div className="form-stack">
          <InlineAlert tone={commFeedback.tone || 'info'} message={commFeedback.text} onDismiss={() => setCommFeedback({ tone: '', text: '' })} />
          {isOrganizer && (
            <section className="panel">
              <div className="panel-header"><h2>Player Ask Queries</h2></div>
              {!queries.length ? (
                <EmptyState title="No player queries" description="Questions submitted by players appear here." />
              ) : (
                <div className="list-stack">
                  {queries.map((q) => (
                    <article className="list-card" key={q._id}>
                      <div className="list-card-main">
                        <StatusBadge tone={q.status === 'ANSWERED' ? 'success' : 'warning'}>{q.status}</StatusBadge>
                        <h3>{q.subject}</h3>
                        <p style={{ color: 'var(--ink)' }}>{q.message}</p>
                        {q.reply ? (
                          <InlineAlert tone="info" message={`Reply: ${q.reply}`} />
                        ) : (
                          <div className="toolbar" style={{ marginTop: 8, marginBottom: 0 }}>
                            <input
                              className="text-input"
                              style={{ flex: 1 }}
                              placeholder="Write reply to player…"
                              value={replyText[q._id] || ''}
                              onChange={(e) => setReplyText((curr) => ({ ...curr, [q._id]: e.target.value }))}
                            />
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => runAction(setCommFeedback, () => api.post(`/tournaments/${tournamentId}/queries/${q._id}/reply`, { reply: replyText[q._id] }), 'Reply sent.')}
                            >
                              Send Reply
                            </button>
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>Official Coordination Thread</h2>
                <p>Internal coordination notes visible only to Organizers and appointed Arbiters/Chief Arbiters.</p>
              </div>
            </div>
            <form
              className="toolbar"
              onSubmit={(e) => {
                e.preventDefault();
                runAction(setCommFeedback, async () => {
                  await api.post(`/tournaments/${tournamentId}/coordination`, { message: coordMsg });
                  setCoordMsg('');
                  return { message: 'Coordination note sent.' };
                });
              }}
            >
              <input className="text-input" style={{ flex: 1 }} placeholder="Post note to tournament officials & Organizers" value={coordMsg} onChange={(e) => setCoordMsg(e.target.value)} required />
              <button className="btn btn-secondary">Send Note</button>
            </form>
            {!coordNotes.length ? (
              <EmptyState title="No coordination notes yet" description="Use this thread to coordinate round openings or score checks." />
            ) : (
              <div className="list-stack">
                {coordNotes.map((n) => (
                  <article className="list-card" key={n._id}>
                    <div className="list-card-main">
                      <StatusBadge tone="neutral">{n.authorRole}</StatusBadge>
                      <p style={{ color: 'var(--ink)', marginTop: 6 }}>{n.message}</p>
                      <small className="muted">{formatDate(n.createdAt)}</small>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {resolvedTab === 'audit' && isChiefOrOrg && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2><ShieldAlert size={16} /> Immutable Tournament Audit Log</h2>
              <p>Append-only administrative history. Sensitive documents and secrets are excluded.</p>
            </div>
            <StatusBadge tone="neutral">{auditTotal} records</StatusBadge>
          </div>
          <div className="toolbar">
            <input className="text-input" style={{ flex: 1 }} placeholder="Filter by actionType (e.g. SCORE_CORRECTED)" value={auditFilter} onChange={(e) => { setAuditSkip(0); setAuditFilter(e.target.value); }} />
            <input className="text-input" style={{ width: 140 }} placeholder="Actor ID" value={auditActor} onChange={(e) => { setAuditSkip(0); setAuditActor(e.target.value); }} />
          </div>
          {!auditLogs.length ? (
            <EmptyState title="No audit logs found" description="Administrative actions for this tournament are recorded automatically." />
          ) : (
            <>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Action</th>
                      <th>Actor</th>
                      <th>Reason / Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditLogs.map((log) => (
                      <tr key={log._id}>
                        <td className="tabular">{formatDate(log.timestamp)}</td>
                        <td><StatusBadge tone="info" dot={false}>{log.actionType}</StatusBadge></td>
                        <td className="tabular">{log.actorRole} #{log.actorId}</td>
                        <td>
                          {log.reason && <div><strong>Reason:</strong> {log.reason}</div>}
                          {(log.previousValue || log.newValue) && (
                            <div className="muted">
                              {log.previousValue ? `Prev: ${JSON.stringify(log.previousValue)} ` : ''}
                              {log.newValue ? `New: ${JSON.stringify(log.newValue)}` : ''}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="list-card-actions" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary btn-sm" disabled={auditSkip === 0} onClick={() => setAuditSkip((s) => Math.max(0, s - 20))}>
                  Previous
                </button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={auditSkip + 20 >= auditTotal} onClick={() => setAuditSkip((s) => s + 20)}>
                  Next
                </button>
              </div>
            </>
          )}
        </section>
      )}
      </div>
    </div>
  );
}

export function OfficialTournamentManagePage() {
  const { user } = useAuth();
  const { id } = useParams();
  if (!user || !OFFICIAL_MANAGEMENT_ROLES.has(user.role)) {
    return (
      <EmptyState
        title="Access restricted"
        description="Only appointed officials or Organizers can access tournament operations."
        action={<NavLink className="btn btn-secondary" to="/">Return home</NavLink>}
      />
    );
  }
  return (
    <div>
      <PageHeader
        eyebrow="Official operations"
        title={`Tournament #${id} Workspace`}
        subtitle="Manage round scoring, standings, and official coordination for your appointed tournament."
        breadcrumbs={[
          { to: '/official/tournaments', label: 'Official Appointments' },
          { label: `Tournament #${id}` }
        ]}
      />
      <TournamentOperationsWorkspace tournamentId={id} />
    </div>
  );
}

export function OrganizerRetentionMonitor() {
  const [jobs, setJobs] = useState([]);
  const [eligible, setEligible] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get('/organizer/retention/jobs');
      setJobs(data.jobs || []);
      setEligible(data.eligibleTournaments || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const run = async (tournamentId = undefined) => {
    setError('');
    setMessage('');
    try {
      const res = await api.post('/organizer/retention/run', tournamentId ? { tournamentId } : {});
      setMessage(`Retention check processed ${res.results?.length || 0} tournament(s).`);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Sensitive Document Retention (1 Month Post-Event)</h2>
          <p>Runs automatically via background scheduler; use manual trigger only for immediate operational verification or retry.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => run()}>Run Eligible Cleanup Now</button>
      </div>
      <InlineAlert tone="error" message={error} onDismiss={() => setError('')} />
      <InlineAlert tone="success" message={message} onDismiss={() => setMessage('')} />
      <MetricGrid
        items={[
          { label: 'Eligible Tournaments', value: eligible.length, note: '> 1 month past end date' },
          { label: 'Recorded Jobs', value: jobs.length },
          { label: 'Failed Jobs', value: jobs.filter((j) => j.status === 'FAILED').length }
        ]}
      />
      {loading ? (
        <LoadingState message="Loading retention jobs…" />
      ) : !jobs.length ? (
        <EmptyState title="No retention jobs recorded yet" description="Jobs appear automatically once a tournament is 1 month past its end date." />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Tournament</th>
                <th>Status</th>
                <th className="num">Attempts</th>
                <th className="num">Purged Docs</th>
                <th>Details</th>
                <th className="num">Action</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job._id}>
                  <td className="tabular">#{job.tournamentId}</td>
                  <td>
                    <StatusBadge tone={job.status === 'COMPLETED' ? 'success' : job.status === 'FAILED' ? 'danger' : 'warning'}>
                      {job.status}
                    </StatusBadge>
                  </td>
                  <td className="num">{job.attempts}</td>
                  <td className="num">{job.deletedCount}</td>
                  <td className="muted">{job.lastError || (job.completedAt ? `Completed ${formatDate(job.completedAt)}` : '—')}</td>
                  <td className="num">
                    {job.status === 'FAILED' && (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => run(job.tournamentId)}>
                        Retry
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

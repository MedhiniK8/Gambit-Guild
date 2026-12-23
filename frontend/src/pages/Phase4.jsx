import { useCallback, useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { ArrowRight, CalendarDays, MapPin, Shield, Trophy, UserPlus } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { getTabA11yIds } from '../utils/uiHelpers';
import {
  EmptyState,
  InlineAlert,
  LoadingState,
  MetricGrid,
  PageHeader,
  SectionTabs,
  StatusBadge
} from '../components/ui';

const labels = { PENDING: 'Pending', ACTIVE: 'Active', REJECTED: 'Rejected', REVOKED: 'Revoked' };
const tones = { PENDING: 'warning', ACTIVE: 'success', REJECTED: 'danger', REVOKED: 'neutral' };
const OFFICIAL_ROLES = new Set(['PLAYER', 'ARBITER', 'CHIEF_ARBITER']);
const formatDate = (value) => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value)) : null;

export function Relationships() {
  const { user } = useAuth();
  const isParent = user?.role === 'PARENT';
  const isPlayer = user?.role === 'PLAYER';
  const allowed = isParent || isPlayer;

  const [items, setItems] = useState([]);
  const [activity, setActivity] = useState(null);
  const [selectedChild, setSelectedChild] = useState(null);
  const [monitoring, setMonitoring] = useState(null);
  const [monitoringLoading, setMonitoringLoading] = useState(false);
  const [monitoringError, setMonitoringError] = useState('');
  const [activityLoading, setActivityLoading] = useState(false);
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(allowed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    try {
      const data = await api.get(isParent ? '/parent/relationships' : '/player/relationships');
      setItems(data.relationships || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [allowed, isParent]);

  useEffect(() => {
    if (!allowed) {
      setLoading(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError('');
    setMessage('');
    setActivity(null);
    api.get(isParent ? '/parent/relationships' : '/player/relationships')
      .then((data) => { if (active) setItems(data.relationships || []); })
      .catch((e) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [allowed, isParent]);

  if (!allowed) {
    return (
      <EmptyState
        title="Access restricted"
        description="Parent–Child relationship management is available only to Parent and Player accounts."
        action={<NavLink className="btn btn-secondary" to="/">Return home</NavLink>}
      />
    );
  }

  const request = async (event) => {
    event.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      await api.post('/parent/relationships', { email });
      setEmail('');
      setMessage('Link request sent. Access begins once the child accepts.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const update = async (id, status) => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      await api.patch(`/player/relationships/${id}`, { status });
      setMessage(status === 'ACTIVE' ? 'Parent request accepted.' : 'Parent request rejected.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id) => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      await api.post(`${isParent ? '/parent' : '/player'}/relationships/${id}/revoke`, {});
      setActivity(null);
      setSelectedChild(null);
      setMonitoring(null);
      setMonitoringError('');
      setMessage('Relationship revoked. Access was removed immediately.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const showActivity = async (item) => {
    setError('');
    setMessage('');
    setSelectedChild(item.child || { id: item.childId, name: `Child #${item.childId}` });
    setMonitoring(null);
    setMonitoringError('');
    setActivityLoading(true);
    try {
      const data = await api.get(`/parent/children/${item.childId}/activity`);
      setActivity(data.activity || []);
    } catch (err) {
      setActivity(null);
      setError(err.message);
    } finally {
      setActivityLoading(false);
    }
  };

  const viewMonitoring = async (tournamentId) => {
    if (!selectedChild) return;
    setMonitoringError('');
    setMonitoringLoading(true);
    try {
      const data = await api.get(`/parent/children/${selectedChild.id}/tournaments/${tournamentId}/monitoring`);
      setMonitoring(data);
    } catch (err) {
      setMonitoringError(err.message);
    } finally {
      setMonitoringLoading(false);
    }
  };

  const activeCount = items.filter((i) => i.status === 'ACTIVE').length;
  const pendingCount = items.filter((i) => i.status === 'PENDING').length;

  return (
    <div>
      <PageHeader
        eyebrow={isParent ? 'Parent Dashboard' : 'Player account'}
        title={isParent ? 'Parent Dashboard & Linked Players' : 'Parent–Child Relationships'}
        subtitle={
          isParent
            ? 'Link registered child accounts and monitor permitted tournament registrations, statuses, and published results.'
            : 'Review incoming parent link requests or revoke an active link anytime.'
        }
      />

      <MetricGrid
        items={[
          { label: 'Active Links', value: activeCount },
          { label: 'Pending Requests', value: pendingCount },
          { label: 'Total Records', value: items.length }
        ]}
      />

      <InlineAlert tone="error" message={error} onDismiss={() => setError('')} />
      <InlineAlert tone="success" message={message} onDismiss={() => setMessage('')} />

      {isParent && (
        <section className="panel" style={{ marginBottom: 16 }}>
          <div className="panel-header">
            <div>
              <h2>Link a Child Account</h2>
              <p>Enter the child Player&apos;s registered email address to send an in-website linking request.</p>
            </div>
          </div>
          <form className="toolbar" style={{ marginBottom: 0 }} onSubmit={request}>
            <input
              className="text-input"
              style={{ flex: 1 }}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Child registered email address"
              required
            />
            <button className="btn btn-primary" disabled={busy}>
              <UserPlus size={15} /> Request Link
            </button>
          </form>
        </section>
      )}

      <section className="panel">
        <div className="panel-header">
          <h2>{isParent ? 'Linked Players' : 'Parent Link Requests & History'}</h2>
        </div>
        {loading ? (
          <LoadingState message="Loading relationships…" />
        ) : !items.length ? (
          <EmptyState
            title="No Parent–Child links yet"
            description={isParent ? 'Request a link above to monitor your child’s tournament activity.' : 'Parent linking requests will appear here when received.'}
          />
        ) : (
          <div className="list-stack">
            {items.map((item) => {
              const displayName = isParent
                ? (item.child?.name || `Child #${item.childId}`)
                : (item.parent?.name || `Parent #${item.parentId}`);
              const displayEmail = isParent ? item.child?.email : item.parent?.email;
              return (
                <article className="list-card" key={item._id}>
                  <div className="list-card-main">
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <StatusBadge tone={tones[item.status] || 'neutral'}>{labels[item.status] || item.status}</StatusBadge>
                      {item.status === 'PENDING' && item.reverificationReason === 'CHILD_EMAIL_CHANGED' && (
                        <StatusBadge tone="warning">Re-verification required (email changed)</StatusBadge>
                      )}
                    </div>
                    <h3>{displayName}</h3>
                    {displayEmail && <p>{displayEmail}</p>}
                  </div>
                  <div className="list-card-actions">
                    {isParent && item.status === 'ACTIVE' && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy || activityLoading}
                        onClick={() => showActivity(item)}
                      >
                        View Activity &amp; Results
                      </button>
                    )}
                    {!isParent && item.status === 'PENDING' && (
                      <>
                        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => update(item._id, 'ACTIVE')}>
                          Accept
                        </button>
                        <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => update(item._id, 'REJECTED')}>
                          Reject
                        </button>
                      </>
                    )}
                    {item.status === 'ACTIVE' && (
                      <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => revoke(item._id)}>
                        Revoke
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {isParent && (activityLoading || activity !== null) && (
        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-header">
            <div>
              <h2>Tournament Activity — {selectedChild?.name}</h2>
              <p>Sanitized registration statuses and published final standings only. Sensitive documents and payment proofs are hidden.</p>
            </div>
          </div>
          {activityLoading ? (
            <LoadingState message="Loading linked child activity…" />
          ) : !activity.length ? (
            <EmptyState title="No tournament activity yet" description="Registrations for this child will appear here." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Registration</th>
                    <th>Tournament</th>
                    <th>Status</th>
                    <th className="num">Standings</th>
                  </tr>
                </thead>
                <tbody>
                  {activity.map((item) => (
                    <tr key={item.id}>
                      <td className="tabular">#{item.id}</td>
                      <td><strong>{item.tournamentName || `Tournament #${item.tournamentId}`}</strong></td>
                      <td><StatusBadge tone={item.status === 'Verified' ? 'success' : item.status === 'Rejected' ? 'danger' : 'info'}>{item.status}</StatusBadge></td>
                      <td className="num">
                        <div className="list-card-actions" style={{ justifyContent: 'flex-end' }}>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => viewMonitoring(item.tournamentId)}>
                            <Trophy size={14} /> Live &amp; Final Results
                          </button>
                          <NavLink className="btn btn-quiet btn-sm" to={`/tournaments/${item.tournamentId}`}>
                            Leaderboard
                          </NavLink>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <InlineAlert tone="error" message={monitoringError} onDismiss={() => setMonitoringError('')} />
          {monitoringLoading && <LoadingState message="Loading live scores, announcements, and standings…" />}
          {monitoring && !monitoringLoading && (
            <div className="panel" style={{ marginTop: 14, background: 'var(--surface-subtle)' }}>
              <div className="panel-header">
                <div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <StatusBadge tone={monitoring.tournament?.cancelled ? 'danger' : 'info'}>
                      {monitoring.tournament?.cancelled ? 'Cancelled' : `Live Status: ${monitoring.tournament?.standingsStatus || 'LIVE'} (Provisional)`}
                    </StatusBadge>
                    <StatusBadge tone="neutral">Registration: {monitoring.registrationStatus}</StatusBadge>
                  </div>
                  <h3 style={{ margin: '8px 0 4px' }}>{monitoring.tournament?.name}</h3>
                </div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => viewMonitoring(monitoring.tournament.id)}>
                  Refresh
                </button>
              </div>

              {monitoring.tournament?.cancelled && monitoring.tournament?.cancellationReason && (
                <InlineAlert tone="error" message={`Cancellation notice: ${monitoring.tournament.cancellationReason}`} />
              )}

              <div className="form-stack">
                <div>
                  <h4>Linked Child Live Round Scores (Provisional)</h4>
                  {!monitoring.childLiveStanding ? (
                    <p className="muted">Live round scores will appear once registration is verified and rounds are scored.</p>
                  ) : (
                    <>
                      <p>
                        <strong>Live Rank #{monitoring.childLiveStanding.rank}</strong> · Total Points:{' '}
                        <strong className="tabular">{monitoring.childLiveStanding.totalPoints}</strong>
                      </p>
                      <p className="muted tabular">
                        {monitoring.childLiveStanding.roundScores.map((r) => `R${r.roundNumber}: ${r.score ?? '—'}`).join(' · ')}
                      </p>
                    </>
                  )}
                </div>

                <div>
                  <h4>Official Published Final Result</h4>
                  {!monitoring.publishedSnapshot ? (
                    <p className="muted">Final standings have not been published yet for this tournament.</p>
                  ) : !monitoring.publishedSnapshot.childStanding ? (
                    <p className="muted">No published standing entry found for this child.</p>
                  ) : (
                    <div style={{ padding: 10, borderRadius: 'var(--radius-sm)', background: 'var(--surface)', border: '1px solid var(--border)' }}>
                      <StatusBadge tone="success">Published Final · v{monitoring.publishedSnapshot.version}</StatusBadge>
                      <p style={{ margin: '8px 0 4px' }}>
                        <strong>Final Rank #{monitoring.publishedSnapshot.childStanding.finalRank}</strong> · Total Points:{' '}
                        <strong className="tabular">{monitoring.publishedSnapshot.childStanding.totalPoints}</strong>
                      </p>
                      <p className="muted tabular">
                        {monitoring.publishedSnapshot.childStanding.roundScores.map((r) => `R${r.roundNumber}: ${r.score ?? '—'}`).join(' · ')}
                      </p>
                    </div>
                  )}
                </div>

                <div>
                  <h4>Tournament Announcements</h4>
                  {!monitoring.announcements?.length ? (
                    <p className="muted">No announcements posted for this tournament.</p>
                  ) : (
                    <div className="list-stack">
                      {monitoring.announcements.map((a) => (
                        <article className="list-card" key={a._id}>
                          <div className="list-card-main">
                            <strong>{a.title}</strong>
                            <p style={{ margin: '4px 0' }}>{a.body}</p>
                            <small className="muted">{formatDate(a.createdAt)}</small>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>

                {monitoring.liveStandings?.length > 0 && (
                  <div>
                    <h4>Live Standings Snapshot (Provisional)</h4>
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Rank</th>
                            <th>Player</th>
                            <th className="num">Points</th>
                          </tr>
                        </thead>
                        <tbody>
                          {monitoring.liveStandings.slice(0, 15).map((row) => (
                            <tr key={row.participantId}>
                              <td className="tabular">#{row.rank}</td>
                              <td><strong>{row.fullName}</strong></td>
                              <td className="num tabular">{row.totalPoints}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export function OfficialTournaments() {
  const { user } = useAuth();
  const allowed = Boolean(user && OFFICIAL_ROLES.has(user.role));

  const [tab, setTab] = useState('appointments');
  const [items, setItems] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [applications, setApplications] = useState([]);
  const [loading, setLoading] = useState(allowed);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    setError('');
    try {
      const [appts, reqs] = await Promise.all([
        api.get('/official/tournaments'),
        api.get('/official/staff-requests').catch(() => ({ invitations: [], applications: [] }))
      ]);
      setItems(appts.appointments || []);
      setInvitations(reqs.invitations || []);
      setApplications(reqs.applications || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [allowed]);

  useEffect(() => {
    if (!allowed) {
      setLoading(false);
      return undefined;
    }
    load();
    return undefined;
  }, [allowed, load]);

  if (!allowed) {
    return (
      <EmptyState
        title="Access restricted"
        description="Official appointments are available only to Player, Arbiter, and Chief Arbiter accounts."
        action={<NavLink className="btn btn-secondary" to="/">Return home</NavLink>}
      />
    );
  }

  const respondInvitation = async (requestId, decision) => {
    setError('');
    setMessage('');
    try {
      const res = await api.patch(`/official/staff-invitations/${requestId}`, { decision });
      setMessage(res.message || 'Invitation updated.');
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const pendingInvitations = invitations.filter((i) => i.status === 'PENDING');

  return (
    <div>
      <PageHeader
        eyebrow="Officiating workspace"
        title="Assigned Tournaments &amp; Invitations"
        subtitle="Manage your active Arbiter / Chief Arbiter appointments, respond to Organizer invitations, and track applications."
      />

      <MetricGrid
        items={[
          { label: 'Active Appointments', value: items.length },
          { label: 'Pending Invitations', value: pendingInvitations.length },
          { label: 'Applications', value: applications.length }
        ]}
      />

      <InlineAlert tone="error" message={error} onDismiss={() => setError('')} />
      <InlineAlert tone="success" message={message} onDismiss={() => setMessage('')} />

      <SectionTabs
        activeTab={tab}
        onChange={setTab}
        label="Official sections"
        idPrefix="official-dashboard"
        tabs={[
          { id: 'appointments', label: 'Active Appointments', count: items.length, icon: <Shield size={15} /> },
          { id: 'invitations', label: 'Invitations', count: pendingInvitations.length || invitations.length },
          { id: 'applications', label: 'My Applications', count: applications.length }
        ]}
      />

      <section
        className="panel"
        role="tabpanel"
        id={getTabA11yIds('official-dashboard', tab).panelId}
        aria-labelledby={getTabA11yIds('official-dashboard', tab).tabId}
      >
        {loading ? (
          <LoadingState message="Loading official assignments…" />
        ) : tab === 'appointments' ? (
          !items.length ? (
            <EmptyState
              title="No active tournament appointments"
              description="Apply on any public tournament page or accept an Organizer invitation."
              action={<NavLink className="btn btn-secondary" to="/tournaments">Browse tournaments</NavLink>}
            />
          ) : (
            <div className="list-stack">
              {items.map((item) => (
                <article className="list-card" key={item._id}>
                  <div className="list-card-main">
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <StatusBadge tone={item.role === 'CHIEF_ARBITER' ? 'info' : 'success'}>
                        {item.role === 'CHIEF_ARBITER' ? 'Chief Arbiter' : 'Arbiter'}
                      </StatusBadge>
                      <span className="eyebrow">Tournament #{item.tournamentId}</span>
                    </div>
                    <h3>{item.tournament?.name || `Tournament #${item.tournamentId}`}</h3>
                    <p>
                      {item.tournament?.startsAt && <><CalendarDays size={13} /> {formatDate(item.tournament.startsAt)} IST · </>}
                      {item.tournament?.venue && <><MapPin size={13} /> {item.tournament.venue}</>}
                    </p>
                  </div>
                  <div className="list-card-actions">
                    <NavLink className="btn btn-primary btn-sm" to={`/official/tournaments/${item.tournamentId}/manage`}>
                      Open Scoring &amp; Rounds <ArrowRight size={14} />
                    </NavLink>
                    {item.tournament?.published !== false && (
                      <NavLink className="btn btn-secondary btn-sm" to={`/tournaments/${item.tournamentId}`}>
                        Public Page
                      </NavLink>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )
        ) : tab === 'invitations' ? (
          !invitations.length ? (
            <EmptyState title="No staff invitations" description="Organizer invitations to officiate a tournament appear here." />
          ) : (
            <div className="list-stack">
              {invitations.map((inv) => (
                <article className="list-card" key={inv._id}>
                  <div className="list-card-main">
                    <StatusBadge tone={inv.status === 'ACCEPTED' ? 'success' : inv.status === 'REJECTED' ? 'danger' : 'warning'}>
                      {inv.status} · {inv.role === 'CHIEF_ARBITER' ? 'Chief Arbiter' : 'Arbiter'}
                    </StatusBadge>
                    <h3>{inv.tournamentName}</h3>
                  </div>
                  {inv.status === 'PENDING' && (
                    <div className="list-card-actions">
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => respondInvitation(inv._id, 'ACCEPTED')}>
                        Accept
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => respondInvitation(inv._id, 'REJECTED')}>
                        Decline
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )
        ) : !applications.length ? (
          <EmptyState title="No staff applications submitted" description="You can apply to serve as an Arbiter or Chief Arbiter from any published tournament page." />
        ) : (
          <div className="list-stack">
            {applications.map((appItem) => (
              <article className="list-card" key={appItem._id}>
                <div className="list-card-main">
                  <StatusBadge tone={appItem.status === 'ACCEPTED' ? 'success' : appItem.status === 'REJECTED' ? 'danger' : 'warning'}>
                    {appItem.status} · {appItem.role === 'CHIEF_ARBITER' ? 'Chief Arbiter' : 'Arbiter'}
                  </StatusBadge>
                  <h3>{appItem.tournamentName}</h3>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Search, UserCheck } from 'lucide-react';
import { api } from '../services/api';
import { ConfirmModal, EmptyState, InlineAlert, LoadingState, SectionTabs, StatusBadge } from './ui';
import { getTabA11yIds } from '../utils/uiHelpers';

const ROLE_LABELS = { ARBITER: 'Arbiter', CHIEF_ARBITER: 'Chief Arbiter' };
const ACCOUNT_ROLE_LABELS = { PLAYER: 'Player', ARBITER: 'Arbiter', CHIEF_ARBITER: 'Chief Arbiter' };
const formatDate = (value) => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value)) : '—';

export default function OrganizerStaffAppointments({ tournamentId }) {
  const [subTab, setSubTab] = useState('active');
  const [appointments, setAppointments] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [pageMessage, setPageMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const [lookupEmail, setLookupEmail] = useState('');
  const [lookupResult, setLookupResult] = useState(null);
  const [lookupError, setLookupError] = useState('');
  const [selectedRole, setSelectedRole] = useState('ARBITER');

  const [changing, setChanging] = useState(null);
  const [changeRole, setChangeRole] = useState('ARBITER');
  const [changeEmail, setChangeEmail] = useState('');
  const [changeAccount, setChangeAccount] = useState(null);
  const [changeError, setChangeError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setPageError('');
    try {
      const [staffData, reqData] = await Promise.all([
        api.get(`/organizer/tournaments/${tournamentId}/staff`),
        api.get(`/organizer/tournaments/${tournamentId}/staff-requests`).catch(() => ({ requests: [] }))
      ]);
      setAppointments(staffData.appointments || []);
      setRequests(reqData.requests || []);
    } catch (err) {
      setPageError(err.message);
    } finally {
      setLoading(false);
    }
  }, [tournamentId]);

  useEffect(() => { load(); }, [load]);

  const lookup = async (event) => {
    event.preventDefault();
    setLookupError('');
    setPageMessage('');
    setLookupResult(null);
    setBusy(true);
    try {
      const data = await api.get(`/organizer/staff/lookup?email=${encodeURIComponent(lookupEmail.trim())}`);
      setLookupResult(data.account);
    } catch (err) {
      setLookupError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const appoint = async () => {
    if (!lookupResult) return;
    setLookupError('');
    setPageMessage('');
    setBusy(true);
    try {
      await api.post(`/organizer/tournaments/${tournamentId}/staff`, {
        accountId: lookupResult.id,
        role: selectedRole
      });
      setPageMessage(`${lookupResult.name} appointed as ${ROLE_LABELS[selectedRole]}.`);
      setLookupEmail('');
      setLookupResult(null);
      setSelectedRole('ARBITER');
      setSubTab('active');
      await load();
    } catch (err) {
      setLookupError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const invite = async () => {
    if (!lookupResult) return;
    setLookupError('');
    setPageMessage('');
    setBusy(true);
    try {
      await api.post(`/organizer/tournaments/${tournamentId}/staff-invitations`, {
        email: lookupResult.email,
        role: selectedRole
      });
      setPageMessage(`Invitation sent to ${lookupResult.name} for ${ROLE_LABELS[selectedRole]}.`);
      setLookupEmail('');
      setLookupResult(null);
      setSelectedRole('ARBITER');
      setSubTab('requests');
      await load();
    } catch (err) {
      setLookupError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const decideApplication = async (requestId, decision) => {
    setPageError('');
    setPageMessage('');
    setBusy(true);
    try {
      const res = await api.patch(`/organizer/tournaments/${tournamentId}/staff-applications/${requestId}`, { decision });
      setPageMessage(res.message || 'Application updated.');
      await load();
    } catch (err) {
      setPageError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (appointment) => {
    setPageError('');
    setPageMessage('');
    setBusy(true);
    try {
      await api.patch(`/organizer/tournaments/${tournamentId}/staff/${appointment._id}/revoke`, {});
      setPageMessage('Appointment revoked.');
      await load();
    } catch (err) {
      setPageError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const startChange = (appointment) => {
    setChangeError('');
    setChanging(appointment);
    setChangeRole(appointment.role);
    setChangeEmail('');
    setChangeAccount(appointment.account || {
      id: appointment.accountId,
      name: `Account #${appointment.accountId}`,
      email: '',
      role: ''
    });
  };

  const lookupReplacement = async () => {
    if (!changeEmail.trim()) return;
    setChangeError('');
    setBusy(true);
    try {
      const data = await api.get(`/organizer/staff/lookup?email=${encodeURIComponent(changeEmail.trim())}`);
      setChangeAccount(data.account);
    } catch (err) {
      setChangeError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitChange = async () => {
    if (!changing || !changeAccount) return;
    setChangeError('');
    setPageMessage('');
    setBusy(true);
    try {
      await api.patch(`/organizer/tournaments/${tournamentId}/staff/${changing._id}/change`, {
        accountId: changeAccount.id,
        role: changeRole
      });
      setPageMessage('Appointment changed atomically.');
      setChanging(null);
      await load();
    } catch (err) {
      setChangeError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const activeAppointments = appointments.filter((item) => item.status === 'ACTIVE');
  const revokedAppointments = appointments.filter((item) => item.status === 'REVOKED');
  const pendingApplications = requests.filter((r) => r.kind === 'APPLICATION' && r.status === 'PENDING');

  return (
    <div className="form-stack">
      <InlineAlert tone="error" message={pageError} onDismiss={() => setPageError('')} />
      <InlineAlert tone="success" message={pageMessage} onDismiss={() => setPageMessage('')} />

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Appoint or Invite Tournament Official</h2>
            <p>Look up a verified Player, Arbiter, or Chief Arbiter account by email. Parents and Organizers are ineligible.</p>
          </div>
        </div>
        <form className="toolbar" onSubmit={lookup}>
          <label className="search-box">
            <Search size={15} aria-hidden="true" />
            <span className="sr-only">Registered account email</span>
            <input
              type="email"
              value={lookupEmail}
              onChange={(e) => setLookupEmail(e.target.value)}
              placeholder="Search eligible account by email"
              required
            />
          </label>
          <button className="btn btn-secondary" disabled={busy}>Look up account</button>
        </form>
        <InlineAlert tone="error" message={lookupError} onDismiss={() => setLookupError('')} />
        {lookupResult && (
          <div className="list-card">
            <div className="list-card-main">
              <StatusBadge tone="info">{ACCOUNT_ROLE_LABELS[lookupResult.role] || lookupResult.role}</StatusBadge>
              <h3>{lookupResult.name}</h3>
              <p>{lookupResult.email}</p>
            </div>
            <div className="list-card-actions">
              <select
                className="select-input"
                aria-label="Appointment role"
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value)}
              >
                <option value="ARBITER">Arbiter</option>
                <option value="CHIEF_ARBITER">Chief Arbiter</option>
              </select>
              <button className="btn btn-primary" type="button" disabled={busy} onClick={appoint}>
                <UserCheck size={15} /> Appoint directly
              </button>
              <button className="btn btn-secondary" type="button" disabled={busy} onClick={invite}>
                Send invitation
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="panel">
        <SectionTabs
          activeTab={subTab}
          onChange={setSubTab}
          label="Staff management views"
          idPrefix="staff-mgmt"
          tabs={[
            { id: 'active', label: 'Active Staff', count: activeAppointments.length },
            { id: 'requests', label: 'Applications & Invitations', count: pendingApplications.length || requests.length },
            { id: 'history', label: 'Revoked History', count: revokedAppointments.length }
          ]}
        />

        <div
          role="tabpanel"
          id={getTabA11yIds('staff-mgmt', subTab).panelId}
          aria-labelledby={getTabA11yIds('staff-mgmt', subTab).tabId}
        >
        {loading ? (
          <LoadingState message="Loading tournament staff…" />
        ) : subTab === 'active' ? (
          !activeAppointments.length ? (
            <EmptyState title="No active officials" description="Appoint or invite an eligible account above." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Official</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Appointed</th>
                    <th className="num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {activeAppointments.map((item) => (
                    <tr key={item._id}>
                      <td><strong>{item.account?.name || `Account #${item.accountId}`}</strong></td>
                      <td>{item.account?.email || '—'}</td>
                      <td>
                        <StatusBadge tone={item.role === 'CHIEF_ARBITER' ? 'info' : 'success'}>
                          {ROLE_LABELS[item.role] || item.role}
                        </StatusBadge>
                      </td>
                      <td>{formatDate(item.appointedAt)}</td>
                      <td className="num">
                        <div className="list-card-actions" style={{ justifyContent: 'flex-end' }}>
                          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => startChange(item)}>
                            Change
                          </button>
                          <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => revoke(item)}>
                            Revoke
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : subTab === 'requests' ? (
          !requests.length ? (
            <EmptyState title="No applications or invitations" description="Applications from officials and invitations you send appear here." />
          ) : (
            <div className="list-stack">
              {requests.map((reqItem) => (
                <article className="list-card" key={reqItem._id}>
                  <div className="list-card-main">
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <StatusBadge tone={reqItem.status === 'ACCEPTED' ? 'success' : reqItem.status === 'REJECTED' ? 'danger' : 'warning'}>
                        {reqItem.kind} · {reqItem.status}
                      </StatusBadge>
                      <StatusBadge tone="neutral">{ROLE_LABELS[reqItem.role] || reqItem.role}</StatusBadge>
                    </div>
                    <h3>{reqItem.account?.name || `Account #${reqItem.accountId}`}</h3>
                    <p>{reqItem.account?.email || ''}</p>
                  </div>
                  {reqItem.kind === 'APPLICATION' && reqItem.status === 'PENDING' && (
                    <div className="list-card-actions">
                      <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => decideApplication(reqItem._id, 'ACCEPTED')}>
                        Approve
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => decideApplication(reqItem._id, 'REJECTED')}>
                        Reject
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )
        ) : !revokedAppointments.length ? (
          <EmptyState title="No revoked appointments" description="Previous appointments that were revoked or replaced appear here." />
        ) : (
          <div className="list-stack">
            {revokedAppointments.map((item) => (
              <article className="list-card" key={item._id}>
                <div className="list-card-main">
                  <StatusBadge tone="neutral">Revoked · {ROLE_LABELS[item.role] || item.role}</StatusBadge>
                  <h3>{item.account?.name || `Account #${item.accountId}`}</h3>
                  <p>Appointed {formatDate(item.appointedAt)} · Revoked {formatDate(item.revokedAt)}</p>
                </div>
              </article>
            ))}
          </div>
        )}
        </div>
      </section>

      <ConfirmModal
        open={Boolean(changing)}
        title="Change official appointment"
        description={changing ? `Revokes appointment #${changing._id} and creates its replacement atomically.` : ''}
        confirmLabel="Save change"
        busy={busy}
        error={changeError}
        onCancel={() => { setChanging(null); setChangeError(''); }}
        onConfirm={submitChange}
      >
        <p className="helper-text">
          Selected official: <strong>{changeAccount?.name}</strong> {changeAccount?.email ? `(${changeAccount.email})` : ''}
        </p>
        <div className="toolbar" style={{ marginBottom: 0 }}>
          <input
            className="text-input"
            style={{ flex: 1 }}
            type="email"
            value={changeEmail}
            onChange={(e) => setChangeEmail(e.target.value)}
            placeholder="Optional: look up replacement account email"
          />
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !changeEmail.trim()} onClick={lookupReplacement}>
            Find
          </button>
        </div>
        <label className="field">
          <span>New role</span>
          <select value={changeRole} onChange={(e) => setChangeRole(e.target.value)}>
            <option value="ARBITER">Arbiter</option>
            <option value="CHIEF_ARBITER">Chief Arbiter</option>
          </select>
        </label>
      </ConfirmModal>
    </div>
  );
}

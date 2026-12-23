import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { api, assetUrl } from '../services/api';
import { createStaleRequestGuard, getTabA11yIds } from '../utils/uiHelpers';
import {
  ConfirmModal,
  DetailDrawer,
  EmptyState,
  InlineAlert,
  LoadingState,
  PageHeader,
  SectionTabs,
  StatusBadge
} from './ui';

const STATUS_LABELS = {
  PENDING_VERIFICATION: 'Request Pending',
  CLARIFICATION_REQUESTED: 'Clarification Requested',
  VERIFIED: 'Verified',
  APPROVED: 'Verified',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
  DISQUALIFIED: 'Disqualified'
};
const STATUS_TONES = {
  PENDING_VERIFICATION: 'warning',
  CLARIFICATION_REQUESTED: 'info',
  VERIFIED: 'success',
  APPROVED: 'success',
  REJECTED: 'danger',
  WITHDRAWN: 'neutral',
  DISQUALIFIED: 'danger'
};
const statusLabel = (status) => STATUS_LABELS[status] || status || 'Unknown';
const formatDate = (value) => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value)) : '—';
const formatDateOnly = (value) => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value)) : null;
const hasValue = (value) => value !== undefined && value !== null && value !== '';

function ReviewFact({ label, value }) {
  return hasValue(value) ? (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  ) : null;
}

export default function OrganizerRegistrationsWorkflow({ initialTournamentId = null, embedded = false } = {}) {
  const [subTab, setSubTab] = useState('queue');
  const [state, setState] = useState({ loading: true, registrations: [], error: '' });
  const [selected, setSelected] = useState(null);
  const [status, setStatus] = useState('ALL');
  const [filter, setFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [tournamentId, setTournamentId] = useState(initialTournamentId || 'ALL');
  const [tournaments, setTournaments] = useState([]);
  const [participants, setParticipants] = useState([]);
  const [participantsLoading, setParticipantsLoading] = useState(false);

  const [dialog, setDialog] = useState(null);
  const [reason, setReason] = useState('');
  const [destination, setDestination] = useState('PENDING_VERIFICATION');
  const [actionError, setActionError] = useState('');
  const [pageMessage, setPageMessage] = useState('');
  const [pageError, setPageError] = useState('');
  const [busy, setBusy] = useState(false);
  const requestGuardRef = useRef(createStaleRequestGuard());

  useEffect(() => {
    if (query === debouncedQuery) return undefined;
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, debouncedQuery]);

  const load = useCallback((explicitSearch = debouncedQuery) => {
    const reqId = requestGuardRef.current.next();
    setState((curr) => ({ ...curr, loading: true, error: '' }));
    const params = new URLSearchParams();
    if (status !== 'ALL') params.set('status', status);
    if (explicitSearch) params.set('search', explicitSearch);
    if (tournamentId !== 'ALL') params.set('tournamentId', tournamentId);
    api.get(`/organizer/registrations?${params}`)
      .then((data) => {
        if (!requestGuardRef.current.isCurrent(reqId)) return;
        setState({ loading: false, registrations: data.registrations || [], error: '' });
      })
      .catch((err) => {
        if (!requestGuardRef.current.isCurrent(reqId)) return;
        setState({ loading: false, registrations: [], error: err.message });
      });
  }, [status, debouncedQuery, tournamentId]);

  const applySearchNow = () => {
    if (query !== debouncedQuery) {
      setDebouncedQuery(query);
    } else {
      load(query);
    }
  };

  useEffect(() => {
    if (!initialTournamentId) {
      api.get('/organizer/tournaments')
        .then((data) => setTournaments(data.tournaments || []))
        .catch((err) => setPageError(err.message));
    }
  }, [initialTournamentId]);

  useEffect(() => { load(); }, [load]);

  const participantTournamentId = initialTournamentId || selected?.tournamentId || (tournamentId !== 'ALL' ? tournamentId : null);

  const loadParticipants = useCallback(async (tid) => {
    if (!tid || tid === 'ALL') return;
    setPageError('');
    setParticipantsLoading(true);
    try {
      const data = await api.get(`/organizer/tournaments/${tid}/participants`);
      setParticipants(data.participants || []);
    } catch (err) {
      setPageError(err.message);
    } finally {
      setParticipantsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (subTab === 'participants' && participantTournamentId) {
      loadParticipants(participantTournamentId);
    }
  }, [subTab, participantTournamentId, loadParticipants]);

  const openDrawer = async (id) => {
    setPageError('');
    setActionError('');
    try {
      const data = await api.get(`/organizer/registrations/${id}`);
      setSelected(data.registration);
    } catch (err) {
      setPageError(err.message);
    }
  };

  const closeDialog = () => {
    setDialog(null);
    setReason('');
    setDestination('PENDING_VERIFICATION');
    setActionError('');
  };

  const act = async () => {
    const requiresReason = ['REJECT', 'CLARIFICATION', 'REVOKE', 'DISQUALIFY', 'PAYMENT_REJECT', 'PAYMENT_VERIFY'].includes(dialog?.type);
    if (requiresReason && reason.trim().length < 3) {
      setActionError('Please provide a reason of at least 3 characters.');
      return;
    }
    setBusy(true);
    setActionError('');
    setPageError('');
    setPageMessage('');
    const id = selected.id;
    const routes = {
      VERIFY: [`/organizer/registrations/${id}/verify`, {}],
      REJECT: [`/organizer/registrations/${id}/reject`, { reason: reason.trim() }],
      CLARIFICATION: [`/organizer/registrations/${id}/clarification`, { reason: reason.trim() }],
      REVOKE: [`/organizer/registrations/${id}/revoke-verification`, { destinationStatus: destination, reason: reason.trim() }],
      DISQUALIFY: [`/organizer/registrations/${id}/disqualify`, { reason: reason.trim() }],
      PAYMENT_REJECT: [`/organizer/registrations/${id}/payment`, { status: 'REJECTED', reason: reason.trim() }],
      PAYMENT_VERIFY: [`/organizer/registrations/${id}/payment`, { status: 'VERIFIED', reason: reason.trim() }]
    };
    try {
      const result = await api.patch(routes[dialog.type][0], routes[dialog.type][1]);
      closeDialog();
      setSelected(null);
      setPageMessage(result.message || 'Registration updated.');
      load();
      if (subTab === 'participants' && participantTournamentId) loadParticipants(participantTournamentId);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const downloadDocument = async (file) => {
    setActionError('');
    try {
      const token = localStorage.getItem('gambit_token');
      const response = await fetch(assetUrl(`/api/organizer/registrations/${selected.id}/documents/${file.id}`), {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || 'Document download failed.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = window.document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setActionError(err.message);
    }
  };

  const filtered = state.registrations.filter(
    (item) => filter !== 'RESUBMITTED' || item.submissionHistory?.some((entry) => entry.action === 'RESUBMIT')
  );
  const dialogTitles = {
    VERIFY: 'Verify registration',
    REJECT: 'Reject registration',
    CLARIFICATION: 'Request clarification',
    REVOKE: 'Revoke verification',
    DISQUALIFY: 'Disqualify participant',
    PAYMENT_REJECT: 'Reject payment evidence',
    PAYMENT_VERIFY: 'Correct rejected payment'
  };

  return (
    <div>
      {!embedded && (
        <PageHeader
          eyebrow="Organizer workspace"
          title="Registrations & Participants"
          subtitle="Review registration details, payment proofs, private identity documents, and verified participants."
        />
      )}

      <InlineAlert tone="error" message={pageError || state.error} onDismiss={() => setPageError('')} />
      <InlineAlert tone="success" message={pageMessage} onDismiss={() => setPageMessage('')} />

      <SectionTabs
        activeTab={subTab}
        onChange={setSubTab}
        label="Registration sections"
        idPrefix="reg-review"
        tabs={[
          { id: 'queue', label: 'Registration Queue', count: filtered.length },
          ...(participantTournamentId ? [{ id: 'participants', label: 'Verified Participants', count: participants.length || null }] : [])
        ]}
      />

      <div
        role="tabpanel"
        id={getTabA11yIds('reg-review', subTab).panelId}
        aria-labelledby={getTabA11yIds('reg-review', subTab).tabId}
      >
      {subTab === 'queue' && (
        <section className="panel">
          <div className="tabs-bar" role="tablist" aria-label="Registration status filter" style={{ marginBottom: 14 }}>
            {[
              ['ALL', 'All'],
              ['PENDING_VERIFICATION', 'Pending'],
              ['CLARIFICATION_REQUESTED', 'Clarification'],
              ['VERIFIED', 'Verified'],
              ['REJECTED', 'Rejected'],
              ['RESUBMITTED', 'Resubmitted']
            ].map(([value, text]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={filter === value}
                className="tab-btn"
                onClick={() => { setFilter(value); setStatus(value === 'RESUBMITTED' ? 'ALL' : value); }}
              >
                {text}
              </button>
            ))}
          </div>

          <div className="toolbar">
            <label className="search-box">
              <Search size={15} aria-hidden="true" />
              <span className="sr-only">Search registrations</span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && applySearchNow()}
                placeholder="Search player name or registration ID"
              />
            </label>
            {!initialTournamentId && (
              <select
                className="select-input"
                aria-label="Filter by tournament"
                value={tournamentId}
                onChange={(e) => setTournamentId(e.target.value)}
              >
                <option value="ALL">All tournaments</option>
                {tournaments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            )}
            <button type="button" className="btn btn-secondary" onClick={applySearchNow}>Apply</button>
          </div>

          {state.loading ? (
            <LoadingState message="Loading registrations…" />
          ) : !filtered.length ? (
            <EmptyState
              title="No registrations match"
              description="Adjust your status tab, tournament filter, or search query."
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Player</th>
                    {!initialTournamentId && <th>Tournament</th>}
                    <th>Registration</th>
                    <th>Payment</th>
                    <th className="num">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((item) => (
                    <tr key={item.id}>
                      <td className="tabular">#{item.id}</td>
                      <td>
                        <strong>{item.fullName}</strong>
                        {item.submissionHistory?.some((e) => e.action === 'RESUBMIT') && (
                          <div className="eyebrow">Resubmitted</div>
                        )}
                      </td>
                      {!initialTournamentId && <td>{item.tournamentName || `Tournament #${item.tournamentId}`}</td>}
                      <td>
                        <StatusBadge tone={STATUS_TONES[item.status] || 'neutral'}>
                          {statusLabel(item.status)}
                        </StatusBadge>
                      </td>
                      <td>
                        <StatusBadge tone={item.paymentStatus === 'VERIFIED' ? 'success' : item.paymentStatus === 'REJECTED' ? 'danger' : 'neutral'}>
                          {item.paymentStatus === 'NOT_REQUIRED' ? 'Free' : (item.paymentStatus || 'Pending')}
                        </StatusBadge>
                      </td>
                      <td className="num">
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => openDrawer(item.id)}>
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {subTab === 'participants' && participantTournamentId && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Verified Participants</h2>
              <p>Approved participants eligible for round-wise scoring and standings.</p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadParticipants(participantTournamentId)}>
              Refresh
            </button>
          </div>
          {participantsLoading ? (
            <LoadingState message="Loading verified participants…" />
          ) : !participants.length ? (
            <EmptyState title="No verified participants yet" description="Verify pending registrations to populate the participant list." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Reg #</th>
                    <th>Player</th>
                    <th>Category</th>
                    <th>Section</th>
                    <th>FIDE ID</th>
                    <th className="num">Ratings (R/B/S)</th>
                  </tr>
                </thead>
                <tbody>
                  {participants.map((p) => (
                    <tr key={p.registrationId}>
                      <td className="tabular">#{p.registrationId}</td>
                      <td><strong>{p.fullName}</strong></td>
                      <td>{p.ageCategory || 'Open'}</td>
                      <td>{p.section || '—'}</td>
                      <td className="tabular">{p.fideId || '—'}</td>
                      <td className="num">{[p.rapidRating ?? '—', p.blitzRating ?? '—', p.standardRating ?? '—'].join(' / ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      </div>

      <DetailDrawer
        open={Boolean(selected)}
        title={selected ? `${selected.fullName}` : ''}
        subtitle={selected ? `Registration #${selected.id} · ${selected.tournamentName || `Tournament #${selected.tournamentId}`}` : ''}
        onClose={() => { setSelected(null); setActionError(''); }}
      >
        {selected && (
          <RegistrationDrawerContent
            selected={selected}
            actionError={actionError}
            onDismissError={() => setActionError('')}
            onAction={(nextDialog) => { setActionError(''); setDialog(nextDialog); }}
            onDownloadDocument={downloadDocument}
          />
        )}
      </DetailDrawer>

      <ConfirmModal
        open={Boolean(dialog)}
        title={dialogTitles[dialog?.type] || 'Confirm action'}
        description={selected ? `Registration #${selected.id} · ${selected.fullName}` : ''}
        confirmLabel={dialogTitles[dialog?.type] || 'Confirm'}
        confirmTone={['REJECT', 'DISQUALIFY', 'PAYMENT_REJECT'].includes(dialog?.type) ? 'danger' : 'primary'}
        busy={busy}
        confirmDisabled={dialog?.type !== 'VERIFY' && reason.trim().length < 3}
        error={actionError}
        onCancel={closeDialog}
        onConfirm={act}
      >
        {dialog?.type === 'REVOKE' && (
          <label className="field">
            <span>Destination status</span>
            <select value={destination} onChange={(e) => setDestination(e.target.value)}>
              <option value="PENDING_VERIFICATION">Request Pending</option>
              <option value="CLARIFICATION_REQUESTED">Clarification Requested</option>
            </select>
          </label>
        )}
        {dialog?.type !== 'VERIFY' && (
          <label className="field">
            <span>{dialog?.type === 'CLARIFICATION' ? 'Clarification message *' : 'Reason (minimum 3 characters) *'}</span>
            <textarea rows="3" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Explain the decision clearly for the player and audit log." />
          </label>
        )}
      </ConfirmModal>
    </div>
  );
}

function RegistrationDrawerContent({ selected, actionError, onDismissError, onAction, onDownloadDocument }) {
  const reviewable = ['PENDING_VERIFICATION', 'CLARIFICATION_REQUESTED'].includes(selected.status);
  const rejectedPayment = selected.paymentRequired && selected.paymentStatus === 'REJECTED';

  return (
    <div className="form-stack">
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <StatusBadge tone={STATUS_TONES[selected.status] || 'neutral'}>{statusLabel(selected.status)}</StatusBadge>
        <StatusBadge tone={selected.paymentStatus === 'VERIFIED' ? 'success' : selected.paymentStatus === 'REJECTED' ? 'danger' : 'neutral'}>
          Payment: {selected.paymentStatus === 'NOT_REQUIRED' ? 'Not required' : selected.paymentStatus || 'Pending'}
        </StatusBadge>
      </div>

      {selected.paymentStatus === 'PENDING' && (
        <InlineAlert tone="info" message="Selecting Verify Registration will verify both the registration and pending payment together." />
      )}
      {rejectedPayment && (
        <InlineAlert
          tone="warning"
          message={`Payment was rejected (${selected.paymentReviewReason || 'no reason recorded'}). Request clarification so the player can resubmit payment proof, or correct the payment status below before verifying.`}
        />
      )}
      {selected.reviewReason && (
        <InlineAlert tone="info" message={`Review message: ${selected.reviewReason}`} />
      )}

      <dl className="facts-grid">
        <ReviewFact label="Date of birth" value={formatDateOnly(selected.dob)} />
        <ReviewFact label="Age at tournament" value={selected.ageAtTournament} />
        <ReviewFact label="Mobile" value={selected.mobile} />
        <ReviewFact label="Alternative mobile" value={selected.alternativeMobile} />
        <ReviewFact label="Gender" value={selected.gender} />
        <ReviewFact label="State / federation" value={selected.stateFederation} />
        <ReviewFact label="FIDE ID" value={selected.fideId} />
        <ReviewFact label="Category / Section" value={[selected.ageCategory, selected.selectedSection].filter(Boolean).join(' · ') || null} />
        <ReviewFact label="Amount paid" value={selected.amountPaid} />
        <ReviewFact label="UPI transaction ID" value={selected.upiTransactionId} />
        <ReviewFact label="Sender UPI VPA" value={selected.senderUpiVpa} />
        <ReviewFact label="Refund details" value={selected.refundDetails} />
        <ReviewFact label="Address" value={selected.address} />
        <ReviewFact label="Submitted" value={formatDate(selected.createdAt)} />
      </dl>

      {selected.documents?.length > 0 && (
        <div>
          <strong style={{ fontSize: 12 }}>Submitted private documents</strong>
          <div className="list-card-actions" style={{ marginTop: 8 }}>
            {selected.documents.map((file) => (
              <button
                key={file.id}
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={Boolean(file.purgedAt)}
                onClick={() => onDownloadDocument(file)}
              >
                <Download size={14} /> {file.name} ({file.kind}){file.purgedAt ? ' — Purged' : ''}
              </button>
            ))}
          </div>
        </div>
      )}

      {selected.statusHistory?.length > 0 && (
        <div>
          <strong style={{ fontSize: 12 }}>Status history</strong>
          <div className="list-stack" style={{ marginTop: 6 }}>
            {selected.statusHistory.map((entry, idx) => (
              <div key={idx} className="helper-text">
                {statusLabel(entry.previousStatus)} → {statusLabel(entry.newStatus)} ({entry.action}) · {formatDate(entry.changedAt)}
                {entry.reason ? ` — ${entry.reason}` : ''}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="sticky-action-bar">
        <InlineAlert tone="error" message={actionError} onDismiss={onDismissError} />
        <div className="list-card-actions">
          {reviewable && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={rejectedPayment}
              title={rejectedPayment ? 'Resolve the rejected payment before verifying.' : undefined}
              onClick={() => onAction({ type: 'VERIFY' })}
            >
              Verify Registration
            </button>
          )}
          {reviewable && (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => onAction({ type: 'CLARIFICATION' })}>
                Request Clarification
              </button>
              <button type="button" className="btn btn-danger" onClick={() => onAction({ type: 'REJECT' })}>
                Reject Registration
              </button>
              {selected.paymentRequired && selected.paymentStatus === 'PENDING' && (
                <button type="button" className="btn btn-quiet" onClick={() => onAction({ type: 'PAYMENT_REJECT' })}>
                  Reject Payment
                </button>
              )}
              {rejectedPayment && (
                <button type="button" className="btn btn-secondary" onClick={() => onAction({ type: 'PAYMENT_VERIFY' })}>
                  Correct Rejected Payment
                </button>
              )}
            </>
          )}
          {selected.status === 'VERIFIED' && (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => onAction({ type: 'REVOKE' })}>
                Revoke Verification
              </button>
              <button type="button" className="btn btn-danger" onClick={() => onAction({ type: 'DISQUALIFY' })}>
                Disqualify
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

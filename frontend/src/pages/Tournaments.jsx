import { useEffect, useState } from 'react';
import { NavLink, Navigate, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  CalendarDays,
  ExternalLink,
  FileText,
  MapPin,
  Plus,
  Search,
  SlidersHorizontal
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api, assetUrl } from '../services/api';
import OrganizerRegistrationsWorkflow from '../components/OrganizerRegistrationsWorkflow';
import OrganizerStaffAppointments from '../components/OrganizerStaffAppointments';
import AppShell from '../components/AppShell';
import { OrganizerRetentionMonitor, TournamentOperationsWorkspace, TournamentStandingsSection } from './Phase5_6';
import {
  buildWithdrawalConfirmationMessage,
  classifyPlayerRegistrationLifecycle,
  clearTournamentPublishError,
  getTabA11yIds,
  setTournamentPublishError
} from '../utils/uiHelpers';
import {
  ConfirmModal,
  EmptyState,
  InlineAlert,
  LoadingState,
  MetricGrid,
  PageHeader,
  SectionTabs,
  StatusBadge
} from '../components/ui';

export function SiteLayout() {
  return <AppShell />;
}

const dateLabel = (value) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value));
const PARTICIPANT_ROLES = new Set(['PLAYER', 'ORGANIZER', 'ARBITER', 'CHIEF_ARBITER']);
const OFFICIAL_ELIGIBLE_ROLES = new Set(['PLAYER', 'ARBITER', 'CHIEF_ARBITER']);
const hasValue = (value) => value !== undefined && value !== null && value !== '' && (!Array.isArray(value) || value.length > 0);
const dateText = (value) => hasValue(value) ? dateLabel(value) : null;
const toDateInputValue = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) ? value.slice(0, 10) : '';

function isPastRegistrationDeadline(tournament, current = new Date()) {
  if (!tournament) return false;
  if (tournament.registrationClosesAt) return current >= new Date(tournament.registrationClosesAt);
  return Boolean(tournament.startsAt && current >= new Date(tournament.startsAt));
}

function Fact({ label, value }) {
  return hasValue(value) ? (
    <div>
      <dt>{label}</dt>
      <dd>{Array.isArray(value) ? value.join(', ') : value}</dd>
    </div>
  ) : null;
}

function InfoSection({ title, children }) {
  return (
    <section className="panel">
      <div className="panel-header"><h2>{title}</h2></div>
      <dl className="facts-grid">{children}</dl>
    </section>
  );
}

const registrationStatusLabel = (status) => ({
  PENDING_VERIFICATION: 'Request Pending',
  CLARIFICATION_REQUESTED: 'Clarification Requested',
  VERIFIED: 'Verified',
  APPROVED: 'Verified',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
  DISQUALIFIED: 'Disqualified'
}[status] || status || 'Unknown');

const registrationStatusTone = (status) => ({
  PENDING_VERIFICATION: 'warning',
  CLARIFICATION_REQUESTED: 'info',
  VERIFIED: 'success',
  APPROVED: 'success',
  REJECTED: 'danger',
  WITHDRAWN: 'neutral',
  DISQUALIFIED: 'danger'
}[status] || 'neutral');

function Field({ label, name, type = 'text', required = false, ...props }) {
  return (
    <label className="field">
      <span>{label}{required ? ' *' : ''}</span>
      <input name={name} type={type} required={required} {...props} />
    </label>
  );
}

async function encodeFile(file, kind) {
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read attachment. Please select it again.'));
    reader.readAsDataURL(file);
  });
  return { name: file.name, mimeType: file.type, kind, data };
}

export function Tournaments() {
  const [status, setStatus] = useState('upcoming');
  const [query, setQuery] = useState('');
  const [type, setType] = useState('ALL');
  const [format, setFormat] = useState('ALL');
  const [state, setState] = useState({ loading: true, tournaments: [], error: '' });

  useEffect(() => {
    let active = true;
    setState({ loading: true, tournaments: [], error: '' });
    api.get(`/tournaments?status=${status}`)
      .then((data) => { if (active) setState({ tournaments: data.tournaments || [], loading: false, error: '' }); })
      .catch((error) => { if (active) setState({ loading: false, tournaments: [], error: error.message }); });
    return () => { active = false; };
  }, [status]);

  const visible = state.tournaments.filter((t) => {
    const searchable = `${t.name || ''} ${t.venue || ''}`.toLowerCase();
    return (!query || searchable.includes(query.toLowerCase())) &&
      (type === 'ALL' || t.tournamentType === type) &&
      (format === 'ALL' || t.format === format);
  });

  return (
    <div>
      <PageHeader
        eyebrow="Tournament directory"
        title="Tournaments"
        subtitle="Explore upcoming events and revisit past tournament standings. All times are in IST."
      />

      <div className="tabs-bar" role="tablist" aria-label="Tournament status filter">
        {['upcoming', 'past', 'all'].map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={status === value}
            className="tab-btn"
            onClick={() => setStatus(value)}
          >
            {value === 'all' ? 'All tournaments' : `${value[0].toUpperCase()}${value.slice(1)} tournaments`}
          </button>
        ))}
      </div>

      <div className="toolbar">
        <label className="search-box">
          <Search size={15} aria-hidden="true" />
          <span className="sr-only">Search tournaments</span>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by tournament name or venue" />
        </label>
        <select className="select-input" aria-label="Filter by type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="ALL">All types</option>
          <option value="CLASSICAL">Classical</option>
          <option value="RAPID">Rapid</option>
          <option value="BLITZ">Blitz</option>
        </select>
        <select className="select-input" aria-label="Filter by format" value={format} onChange={(e) => setFormat(e.target.value)}>
          <option value="ALL">All formats</option>
          <option value="SWISS">Swiss</option>
          <option value="ROUND_WISE_POINTS">Round-wise points</option>
        </select>
        <button type="button" className="btn btn-quiet" onClick={() => { setQuery(''); setType('ALL'); setFormat('ALL'); setStatus('upcoming'); }}>
          <SlidersHorizontal size={14} /> Reset
        </button>
      </div>

      <InlineAlert tone="error" message={state.error} />

      {state.loading ? (
        <div className="skeleton-grid" role="status" aria-label="Loading tournaments">
          {[1, 2, 3].map((item) => <div className="skeleton-card" key={item} />)}
        </div>
      ) : !state.error && !state.tournaments.length ? (
        <EmptyState
          icon={<CalendarDays size={28} />}
          title="No published tournaments yet"
          description="Published events will appear here when scheduled by Organizers."
        />
      ) : !visible.length ? (
        <EmptyState
          icon={<Search size={28} />}
          title="No matching tournaments"
          description="Try clearing your search or selecting another time filter."
        />
      ) : (
        <div className="card-grid">
          {visible.map((t) => (
            <article className="tournament-card" key={t.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <StatusBadge tone={t.cancelled ? 'danger' : t.upcoming ? 'success' : 'neutral'}>
                  {t.cancelled ? 'Cancelled' : t.upcoming ? 'Upcoming' : 'Past'}
                </StatusBadge>
                {t.published && <span className="eyebrow">Published</span>}
              </div>
              <h2><NavLink to={`/tournaments/${t.id}`}>{t.name}</NavLink></h2>
              <p className="muted"><CalendarDays size={13} /> {dateText(t.startsAt)} IST</p>
              <p className="muted"><MapPin size={13} /> {t.venue}</p>
              <div className="tournament-card-meta">
                {hasValue(t.tournamentType) && <span className="meta-chip">{t.tournamentType}</span>}
                {hasValue(t.format) && <span className="meta-chip">{t.format.replaceAll('_', ' ')}</span>}
                {hasValue(t.totalRounds) && <span className="meta-chip">{t.totalRounds} rounds</span>}
                {hasValue(t.entryFee) && <span className="meta-chip">Fee: {t.entryFee}</span>}
              </div>
              <div style={{ marginTop: 'auto', paddingTop: 6 }}>
                <NavLink className="text-link" to={`/tournaments/${t.id}`}>
                  View tournament &amp; standings <ArrowRight size={14} />
                </NavLink>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function useTournament() {
  const { id } = useParams();
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let active = true;
    setState({ loading: true });
    api.get(`/tournaments/${id}`)
      .then((data) => { if (active) setState({ ...data, loading: false }); })
      .catch((error) => { if (active) setState({ error: error.message, loading: false }); });
    return () => { active = false; };
  }, [id]);
  return state;
}

export function TournamentDetails() {
  const { user } = useAuth();
  const { tournament: t, loading, error } = useTournament();
  const [staffRole, setStaffRole] = useState('ARBITER');
  const [staffMsg, setStaffMsg] = useState('');
  const [staffErr, setStaffErr] = useState('');

  if (loading) return <LoadingState message="Loading tournament details…" />;
  if (error) return <InlineAlert tone="error" message={error} action={<NavLink className="text-link" to="/tournaments">Back to tournaments</NavLink>} />;

  const upcoming = t.upcoming && new Date(t.startsAt) >= new Date();
  const deadlinePassed = isPastRegistrationDeadline(t);
  const assets = t.assets || [];
  const hasEligibility = [t.maxParticipants, t.ageCategories, t.sections, t.ratingEligibility].some(hasValue);
  const hasFinancial = [t.prizePool, t.entryFee, t.upiPaymentInstructions].some(hasValue);

  const applyAsStaff = async (e) => {
    e.preventDefault();
    setStaffErr('');
    setStaffMsg('');
    try {
      await api.post(`/tournaments/${t.id}/staff-applications`, { role: staffRole });
      setStaffMsg('Staff application submitted for Organizer review.');
    } catch (err) {
      setStaffErr(err.message);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow={t.cancelled ? 'Cancelled tournament' : upcoming ? 'Upcoming tournament' : 'Past tournament'}
        title={t.name}
        subtitle={`${dateText(t.startsAt)} IST · ${t.venue}`}
        breadcrumbs={[{ to: '/tournaments', label: 'Tournaments' }, { label: t.name }]}
        actions={(
          <>
            {upcoming && !t.cancelled && !deadlinePassed && (!user || PARTICIPANT_ROLES.has(user.role)) && (
              <NavLink
                className="btn btn-primary"
                to={user ? `/tournaments/${t.id}/register` : `/login?redirect=${encodeURIComponent(`/tournaments/${t.id}/register`)}`}
              >
                Register now <ArrowRight size={15} />
              </NavLink>
            )}
            {user?.role === 'ORGANIZER' && (
              <NavLink className="btn btn-secondary" to={`/admin/tournaments/${t.id}/manage`}>
                Manage tournament
              </NavLink>
            )}
          </>
        )}
      />

      {t.cancelled && (
        <InlineAlert
          tone="error"
          message={`Tournament Cancelled${t.cancellationReason ? `: ${t.cancellationReason}` : '.'}`}
        />
      )}

      <div className="form-grid">
        <InfoSection title="Event Overview">
          <Fact label="Tournament type" value={t.tournamentType} />
          <Fact label="Format" value={t.format?.replaceAll('_', ' ')} />
          <Fact label="Rating category" value={t.ratingCategory} />
          <Fact label="Total rounds" value={t.totalRounds} />
          <Fact label="Time control" value={t.timeControlMinutes !== undefined ? `${t.timeControlMinutes} min + ${t.incrementSeconds || 0}s` : null} />
          <Fact label="Organizing associations" value={t.associations} />
          <Fact label="Description" value={t.description} />
        </InfoSection>

        <InfoSection title="Schedule &amp; Registration">
          <Fact label="Starts" value={dateText(t.startsAt)} />
          <Fact label="Ends" value={dateText(t.endsAt)} />
          <Fact label="Registration opens" value={dateText(t.registrationOpensAt)} />
          <Fact label="Registration closes" value={dateText(t.registrationClosesAt)} />
          {hasEligibility && <Fact label="Max participants" value={t.maxParticipants} />}
          {hasEligibility && <Fact label="Age categories" value={t.ageCategories} />}
          {hasEligibility && <Fact label="Sections" value={t.sections} />}
          {hasFinancial && <Fact label="Prize pool" value={t.prizePool} />}
          {hasFinancial && <Fact label="Entry fee" value={t.entryFee} />}
        </InfoSection>
      </div>

      {user && !PARTICIPANT_ROLES.has(user.role) && upcoming && !t.cancelled && (
        <InlineAlert tone="info" message="Parent accounts cannot register players for tournaments." />
      )}

      {user && !t.cancelled && OFFICIAL_ELIGIBLE_ROLES.has(user.role) && (
        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-header">
            <div>
              <h2>Officiating Application</h2>
              <p>Apply to serve as an Arbiter or Chief Arbiter for this tournament without changing your global account role.</p>
            </div>
          </div>
          <InlineAlert tone="error" message={staffErr} onDismiss={() => setStaffErr('')} />
          <InlineAlert tone="success" message={staffMsg} onDismiss={() => setStaffMsg('')} />
          <form className="toolbar" style={{ marginBottom: 0 }} onSubmit={applyAsStaff}>
            <select className="select-input" aria-label="Apply role" value={staffRole} onChange={(e) => setStaffRole(e.target.value)}>
              <option value="ARBITER">Arbiter</option>
              <option value="CHIEF_ARBITER">Chief Arbiter</option>
            </select>
            <button className="btn btn-secondary">Apply as Official</button>
          </form>
        </section>
      )}

      {assets.length > 0 && (
        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-header"><h2>Brochure &amp; Attachments</h2></div>
          <div className="list-card-actions">
            {assets.filter((a) => a.kind === 'BROCHURE').map((a) => (
              <a className="btn btn-secondary btn-sm" key={a.id} href={assetUrl(a.url)} target="_blank" rel="noreferrer">
                <FileText size={15} /> {a.name}
              </a>
            ))}
          </div>
          {assets.some((a) => a.kind === 'IMAGE') && (
            <div className="event-gallery">
              {assets.filter((a) => a.kind === 'IMAGE').map((a) => (
                <a key={a.id} href={assetUrl(a.url)} target="_blank" rel="noreferrer">
                  <img src={assetUrl(a.url)} alt={a.name} />
                </a>
              ))}
            </div>
          )}
        </section>
      )}

      <TournamentStandingsSection tournament={t} />
    </div>
  );
}

export function TournamentRegistration() {
  const { user } = useAuth();
  const { tournament: t, loading, error } = useTournament();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [submitError, setSubmitError] = useState('');

  if (loading) return <LoadingState message="Loading registration form…" />;
  if (error) return <InlineAlert tone="error" message={error} />;
  if (!t.upcoming || t.cancelled || new Date(t.startsAt) < new Date() || isPastRegistrationDeadline(t)) {
    return <Navigate to={`/tournaments/${t.id}`} replace />;
  }
  const aadhaarRequired = t.requireAadhaar !== false;
  const stateIdRequired = t.requireStateAssociationId === true;
  if (!PARTICIPANT_ROLES.has(user.role)) {
    return (
      <EmptyState
        title="Eligible participant account required"
        description="Parent accounts cannot register players for tournaments."
        action={<NavLink className="btn btn-secondary" to={`/tournaments/${t.id}`}>Back to tournament</NavLink>}
      />
    );
  }

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setSubmitError('');
    setMessage('');
    const form = new FormData(event.currentTarget);
    try {
      const documents = [];
      for (const [field, kind] of [['aadhaarDocument', 'AADHAAR'], ['paymentScreenshot', 'PAYMENT_SCREENSHOT'], ['stateAssociationDocument', 'STATE_ASSOCIATION_ID']]) {
        const file = form.get(field);
        if (file?.size) documents.push(await encodeFile(file, kind));
      }
      const payload = {
        fullName: form.get('fullName'),
        dob: form.get('dob'),
        fideId: form.get('fideId'),
        gender: form.get('gender'),
        stateFederation: form.get('stateFederation'),
        address: form.get('address'),
        rapidRating: form.get('rapidRating'),
        blitzRating: form.get('blitzRating'),
        standardRating: form.get('standardRating'),
        mobile: form.get('mobile'),
        alternativeMobile: form.get('alternativeMobile'),
        amountPaid: form.get('amountPaid'),
        upiTransactionId: form.get('upiTransactionId'),
        senderUpiVpa: form.get('senderUpiVpa'),
        refundDetails: form.get('refundDetails'),
        selectedSection: form.get('selectedSection'),
        ageCategory: form.get('ageCategory'),
        documents
      };
      const result = await api.post(`/tournaments/${t.id}/registrations`, payload);
      setMessage(result.message);
      setTimeout(() => navigate('/my-registrations'), 700);
    } catch (err) {
      setSubmitError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Player registration"
        title={`Register — ${t.name}`}
        subtitle="Submit your details and private documents for Organizer review. Registration remains pending until verified."
        breadcrumbs={[
          { to: '/tournaments', label: 'Tournaments' },
          { to: `/tournaments/${t.id}`, label: t.name },
          { label: 'Register' }
        ]}
      />

      <section className="panel">
        <InlineAlert tone="error" message={submitError} onDismiss={() => setSubmitError('')} />
        <InlineAlert tone="success" message={message} />
        <form className="form-stack" onSubmit={submit}>
          <fieldset>
            <legend>Player Details</legend>
            <div className="form-grid">
              <Field label="Full name" name="fullName" autoComplete="name" defaultValue={user.name} required />
              <Field label="Date of birth" name="dob" type="date" max={new Date().toLocaleDateString('en-CA')} required />
              <Field label="FIDE ID" name="fideId" />
              <Field label="Gender" name="gender" />
              <Field label="State / Federation" name="stateFederation" />
              <Field label="Mobile number" name="mobile" type="tel" autoComplete="tel" required />
              <Field label="Alternative mobile number" name="alternativeMobile" type="tel" />
              <label className="field full-width"><span>Address *</span><textarea name="address" autoComplete="street-address" required rows="2" /></label>
            </div>
          </fieldset>

          {(t.ageCategories?.length || t.sections?.length) && (
            <fieldset>
              <legend>Tournament Selection</legend>
              <div className="form-grid">
                {t.ageCategories?.length ? (
                  <label className="field">
                    <span>Age category *</span>
                    <select name="ageCategory" required>
                      <option value="">Select category</option>
                      {t.ageCategories.map((item) => <option key={item}>{item}</option>)}
                    </select>
                  </label>
                ) : null}
                {t.sections?.length ? (
                  <label className="field">
                    <span>Section *</span>
                    <select name="selectedSection" required>
                      <option value="">Select section</option>
                      {t.sections.map((item) => <option key={item}>{item}</option>)}
                    </select>
                  </label>
                ) : null}
              </div>
            </fieldset>
          )}

          <fieldset>
            <legend>Ratings</legend>
            <div className="form-grid ratings-grid">
              {['Rapid', 'Blitz', 'Standard'].map((rating) => (
                <Field key={rating} label={`${rating} rating`} name={`${rating.toLowerCase()}Rating`} type="number" min="0" max="4000" />
              ))}
            </div>
            {t.ratingEligibility && <p className="helper-text">Eligibility: {t.ratingEligibility}</p>}
          </fieldset>

          <fieldset>
            <legend>Manual Payment</legend>
            {Number(t.entryFee || 0) > 0 ? (
              <>
                <InlineAlert tone="info" message={`Entry fee: ${t.entryFee}${t.upiPaymentInstructions ? ` · ${t.upiPaymentInstructions}` : ''}`} />
                <div className="form-grid">
                  <Field label="Amount paid" name="amountPaid" type="number" min="0" step="0.01" required />
                  <Field label="UPI transaction ID" name="upiTransactionId" required />
                  <Field label="Sender UPI VPA" name="senderUpiVpa" />
                  <Field label="Refund details" name="refundDetails" />
                  <Field label="Payment screenshot (PDF, PNG, JPEG)" name="paymentScreenshot" type="file" accept="application/pdf,image/jpeg,image/png" required />
                </div>
              </>
            ) : (
              <p className="helper-text">No payment is required for this tournament.</p>
            )}
          </fieldset>

          <fieldset>
            <legend>Private Identity Documents</legend>
            <div className="form-grid">
              <Field
                label={`Aadhaar / identity document (PDF, PNG, JPEG)${aadhaarRequired ? '' : ' (optional)'}`}
                name="aadhaarDocument"
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                required={aadhaarRequired}
              />
              <Field
                label={`State association document (PDF, PNG, JPEG)${stateIdRequired ? '' : ' (optional)'}`}
                name="stateAssociationDocument"
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                required={stateIdRequired}
              />
            </div>
          </fieldset>

          <div>
            <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
              {busy ? 'Submitting…' : 'Submit Registration'} <ArrowRight size={16} />
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function TournamentFields({ values = {} }) {
  return (
    <div className="form-grid">
      <Field label="Tournament name" name="name" maxLength="200" required defaultValue={values.name} />
      <Field label="Venue" name="venue" maxLength="300" required defaultValue={values.venue} />
      <Field label="Start date and time" name="startsAt" type="datetime-local" required defaultValue={values.startsAt?.slice(0, 16)} />
      <Field label="End date and time" name="endsAt" type="datetime-local" defaultValue={values.endsAt?.slice(0, 16)} />
      <Field label="Registration opening" name="registrationOpensAt" type="datetime-local" defaultValue={values.registrationOpensAt?.slice(0, 16)} />
      <Field label="Registration closing" name="registrationClosesAt" type="datetime-local" defaultValue={values.registrationClosesAt?.slice(0, 16)} />
      <Field label="Prize pool" name="prizePool" maxLength="100" defaultValue={values.prizePool} />
      <Field label="Organizing associations" name="associations" maxLength="500" required defaultValue={values.associations} />
      <label className="field">
        <span>Tournament type</span>
        <select name="tournamentType" defaultValue={values.tournamentType || 'CLASSICAL'}>
          <option value="CLASSICAL">Classical</option>
          <option value="RAPID">Rapid</option>
          <option value="BLITZ">Blitz</option>
        </select>
      </label>
      <label className="field">
        <span>Rating category</span>
        <select name="ratingCategory" defaultValue={values.ratingCategory || 'UNRATED'}>
          <option value="UNRATED">Unrated</option>
          <option value="FIDE_RATED">FIDE-rated</option>
        </select>
      </label>
      <label className="field">
        <span>Format</span>
        <select name="format" defaultValue={values.format || 'SWISS'}>
          <option value="SWISS">Swiss</option>
          <option value="ROUND_WISE_POINTS">Round-Wise Point Format</option>
        </select>
      </label>
      <Field label="Total rounds" name="totalRounds" type="number" min="1" defaultValue={values.totalRounds} />
      <Field label="Time control (minutes)" name="timeControlMinutes" type="number" min="0" defaultValue={values.timeControlMinutes} />
      <Field label="Increment (seconds)" name="incrementSeconds" type="number" min="0" defaultValue={values.incrementSeconds} />
      <Field label="Default arrival grace (minutes)" name="defaultArrivalGraceMinutes" type="number" min="0" defaultValue={values.defaultArrivalGraceMinutes} />
      <Field label="Max participants" name="maxParticipants" type="number" min="1" defaultValue={values.maxParticipants} />
      <Field label="Entry fee" name="entryFee" type="number" min="0" step="0.01" defaultValue={values.entryFee} />
      <Field label="Age categories (comma-separated)" name="ageCategories" defaultValue={values.ageCategories?.join(', ')} />
      <Field label="Sections (comma-separated)" name="sections" defaultValue={values.sections?.join(', ')} />
      <Field label="Rating eligibility" name="ratingEligibility" defaultValue={values.ratingEligibility} />
      <Field
        label="Allowed round scores (comma-separated)"
        name="allowedScores"
        defaultValue={(values.allowedScores || [0, 0.5, 1]).join(', ')}
      />
      <label className="field">
        <span>Require Aadhaar / identity document</span>
        <select name="requireAadhaar" defaultValue={values.requireAadhaar !== false ? 'true' : 'false'}>
          <option value="true">Required (default)</option>
          <option value="false">Optional</option>
        </select>
      </label>
      <label className="field">
        <span>Require State Chess Association ID</span>
        <select name="requireStateAssociationId" defaultValue={values.requireStateAssociationId === true ? 'true' : 'false'}>
          <option value="false">Optional (default)</option>
          <option value="true">Required</option>
        </select>
      </label>
      <label className="field full-width"><span>UPI payment instructions</span><textarea name="upiPaymentInstructions" rows="2" defaultValue={values.upiPaymentInstructions} /></label>
      <label className="field full-width"><span>Short description</span><textarea name="description" rows="3" maxLength="5000" defaultValue={values.description} /></label>
      <Field label="Tournament brochure" name="brochure" type="file" accept="application/pdf,image/jpeg,image/png" />
      <Field label="Tournament images (up to 3)" name="images" type="file" accept="image/jpeg,image/png" multiple />
    </div>
  );
}

export function OrganizerAdmin() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [publishErrors, setPublishErrors] = useState({});
  const [publishingId, setPublishingId] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [message, setMessage] = useState('');
  const [owned, setOwned] = useState({ loading: true, tournaments: [], error: '' });
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  useEffect(() => {
    if (user?.role !== 'ORGANIZER') return undefined;
    let active = true;
    api.get('/organizer/tournaments')
      .then((data) => active && setOwned({ loading: false, tournaments: data.tournaments || [], error: '' }))
      .catch((err) => active && setOwned({ loading: false, error: err.message, tournaments: [] }));
    return () => { active = false; };
  }, [user?.role]);

  if (user?.role !== 'ORGANIZER') return <Navigate to="/" replace />;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');
    const form = new FormData(e.currentTarget);
    const brochure = form.get('brochure');
    const images = form.getAll('images').filter((file) => file.size);
    const selected = [...(brochure?.size ? [{ file: brochure, kind: 'BROCHURE' }] : []), ...images.map((file) => ({ file, kind: 'IMAGE' }))];
    if (images.length > 3 || selected.some(({ file, kind }) => file.size > (kind === 'BROCHURE' ? 1500000 : 750000)) || selected.reduce((sum, { file }) => sum + file.size, 0) > 3000000) {
      setError('Attach one brochure (max 1.5 MB), up to three images (max 750 KB each), and max 3 MB total.');
      return;
    }
    setBusy(true);
    try {
      const attachments = await Promise.all(selected.map(({ file, kind }) => encodeFile(file, kind)));
      const csv = (key) => form.get(key).split(',').map((value) => value.trim()).filter(Boolean);
      await api.post('/tournaments', {
        name: form.get('name'),
        venue: form.get('venue'),
        startsAt: new Date(form.get('startsAt')).toISOString(),
        endsAt: form.get('endsAt') ? new Date(form.get('endsAt')).toISOString() : undefined,
        registrationOpensAt: form.get('registrationOpensAt') ? new Date(form.get('registrationOpensAt')).toISOString() : undefined,
        registrationClosesAt: form.get('registrationClosesAt') ? new Date(form.get('registrationClosesAt')).toISOString() : undefined,
        prizePool: form.get('prizePool'),
        associations: form.get('associations'),
        description: form.get('description'),
        attachments,
        tournamentType: form.get('tournamentType'),
        ratingCategory: form.get('ratingCategory'),
        format: form.get('format'),
        totalRounds: form.get('totalRounds') || undefined,
        timeControlMinutes: form.get('timeControlMinutes') || undefined,
        incrementSeconds: form.get('incrementSeconds') || undefined,
        defaultArrivalGraceMinutes: form.get('defaultArrivalGraceMinutes') || undefined,
        maxParticipants: form.get('maxParticipants') || undefined,
        entryFee: form.get('entryFee') || undefined,
        upiPaymentInstructions: form.get('upiPaymentInstructions'),
        ageCategories: csv('ageCategories'),
        sections: csv('sections'),
        ratingEligibility: form.get('ratingEligibility'),
        allowedScores: form.get('allowedScores') || undefined,
        requireAadhaar: form.get('requireAadhaar') !== 'false',
        requireStateAssociationId: form.get('requireStateAssociationId') === 'true'
      });
      const refreshed = await api.get('/organizer/tournaments');
      setCreateOpen(false);
      setMessage('Tournament created as unpublished draft.');
      setOwned({ loading: false, tournaments: refreshed.tournaments || [], error: '' });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const filtered = owned.tournaments.filter(
    (t) => (!query || `${t.name || ''} ${t.venue || ''}`.toLowerCase().includes(query.toLowerCase())) &&
      (statusFilter === 'ALL' || (statusFilter === 'PUBLISHED' ? t.published : !t.published))
  );
  const publishedCount = owned.tournaments.filter((t) => t.published).length;

  return (
    <div>
      <PageHeader
        eyebrow="Organizer console"
        title="Overview &amp; Tournaments"
        subtitle="Manage all Gambit Guild tournaments. Select a tournament to open its dedicated management workspace."
        actions={(
          <button type="button" className="btn btn-primary" onClick={() => { setError(''); setCreateOpen(true); }}>
            <Plus size={16} /> Create Tournament
          </button>
        )}
      />

      <MetricGrid
        items={[
          { label: 'Total Tournaments', value: owned.tournaments.length },
          { label: 'Published', value: publishedCount },
          { label: 'Drafts', value: owned.tournaments.length - publishedCount }
        ]}
      />

      <InlineAlert tone="error" message={owned.error} />
      <InlineAlert tone="success" message={message} onDismiss={() => setMessage('')} />

      <section className="panel">
        <div className="toolbar">
          <label className="search-box">
            <Search size={15} aria-hidden="true" />
            <span className="sr-only">Search tournaments</span>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tournaments by name or venue" />
          </label>
          <select className="select-input" aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="ALL">All statuses</option>
            <option value="PUBLISHED">Published</option>
            <option value="UNPUBLISHED">Drafts</option>
          </select>
        </div>

        {owned.loading ? (
          <LoadingState message="Loading tournaments…" />
        ) : !filtered.length ? (
          <EmptyState
            title="No matching tournaments"
            description="Create a new tournament or adjust your search filter."
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Tournament</th>
                  <th>Start (IST)</th>
                  <th>Rounds</th>
                  <th>Status</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((t) => (
                  <tr key={t.id}>
                    <td className="tabular">#{t.id}</td>
                    <td>
                      <strong>{t.name}</strong>
                      <div className="muted">{t.venue}</div>
                    </td>
                    <td>{dateText(t.startsAt)}</td>
                    <td className="tabular">{t.totalRounds || '—'}</td>
                    <td>
                      <StatusBadge tone={t.cancelled ? 'danger' : t.published ? 'success' : 'warning'}>
                        {t.cancelled ? 'Cancelled' : t.published ? 'Published' : 'Draft'}
                      </StatusBadge>
                    </td>
                    <td className="num">
                      <div className="list-card-actions" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate(`/admin/tournaments/${t.id}/manage`)}>
                          Workspace
                        </button>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate(`/admin/tournaments/${t.id}/edit`)}>
                          Edit
                        </button>
                        {!t.published && !t.cancelled && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={publishingId === t.id}
                            onClick={async () => {
                              setPublishingId(t.id);
                              setPublishErrors((curr) => clearTournamentPublishError(curr, t.id));
                              setMessage('');
                              try {
                                await api.post(`/organizer/tournaments/${t.id}/publish`, {});
                                setMessage(`"${t.name}" published.`);
                                setOwned((curr) => ({ ...curr, tournaments: curr.tournaments.map((item) => (item.id === t.id ? { ...item, published: true } : item)) }));
                              } catch (err) {
                                setPublishErrors((curr) => setTournamentPublishError(curr, t.id, err.message));
                              } finally {
                                setPublishingId(null);
                              }
                            }}
                          >
                            {publishingId === t.id ? 'Publishing…' : 'Publish'}
                          </button>
                        )}
                        {t.published && !t.cancelled && !t.roundsLocked && t.standingsStatus !== 'PUBLISHED' && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={publishingId === t.id}
                            onClick={async () => {
                              setPublishingId(t.id);
                              setPublishErrors((curr) => clearTournamentPublishError(curr, t.id));
                              setMessage('');
                              try {
                                await api.post(`/organizer/tournaments/${t.id}/unpublish`, {});
                                setMessage(`"${t.name}" unpublished.`);
                                setOwned((curr) => ({ ...curr, tournaments: curr.tournaments.map((item) => (item.id === t.id ? { ...item, published: false } : item)) }));
                              } catch (err) {
                                setPublishErrors((curr) => setTournamentPublishError(curr, t.id, err.message));
                              } finally {
                                setPublishingId(null);
                              }
                            }}
                          >
                            {publishingId === t.id ? 'Working…' : 'Unpublish'}
                          </button>
                        )}
                        {!t.cancelled && t.standingsStatus !== 'PUBLISHED' && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => { setCancelTarget(t); setCancelReason(''); setCancelError(''); }}
                          >
                            Cancel
                          </button>
                        )}
                        <button type="button" className="btn btn-quiet btn-sm" onClick={() => navigate(`/tournaments/${t.id}`)}>
                          <ExternalLink size={14} />
                        </button>
                      </div>
                      {publishErrors[t.id] && (
                        <div style={{ marginTop: 8, textAlign: 'left' }}>
                          <InlineAlert
                            tone="error"
                            message={publishErrors[t.id]}
                            onDismiss={() => setPublishErrors((curr) => clearTournamentPublishError(curr, t.id))}
                          />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmModal
        open={createOpen}
        title="Create tournament"
        description="New tournaments are saved as private drafts until published."
        confirmLabel="Create Tournament"
        busy={busy}
        error={error}
        onCancel={() => setCreateOpen(false)}
        onConfirm={() => {
          const formEl = document.getElementById('create-tournament-form');
          if (formEl) formEl.requestSubmit();
        }}
      >
        <form id="create-tournament-form" onSubmit={submit}>
          <TournamentFields />
        </form>
      </ConfirmModal>

      <ConfirmModal
        open={Boolean(cancelTarget)}
        title={`Cancel ${cancelTarget?.name || 'tournament'}`}
        description="Cancelling preserves all historical registrations and sends an in-website cancellation notice to registered players, active parents, and officials."
        confirmLabel="Confirm Cancellation"
        confirmTone="danger"
        busy={busy}
        confirmDisabled={cancelReason.trim().length < 5}
        error={cancelError}
        onCancel={() => { if (!busy) setCancelTarget(null); }}
        onConfirm={async () => {
          if (busy || !cancelTarget) return;
          setBusy(true);
          setCancelError('');
          try {
            await api.post(`/organizer/tournaments/${cancelTarget.id}/cancel`, { reason: cancelReason.trim() });
            setOwned((curr) => ({
              ...curr,
              tournaments: curr.tournaments.map((item) => (
                item.id === cancelTarget.id ? { ...item, cancelled: true, cancellationReason: cancelReason.trim() } : item
              ))
            }));
            setMessage(`"${cancelTarget.name}" cancelled and affected users notified.`);
            setCancelTarget(null);
          } catch (err) {
            setCancelError(err.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span>Cancellation &amp; refund notice (minimum 5 characters) *</span>
          <textarea
            rows="3"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Explain the cancellation reason, refund process, and organizer contact details."
          />
        </label>
      </ConfirmModal>
    </div>
  );
}

export function OrganizerRetentionPage() {
  const { user } = useAuth();
  if (user?.role !== 'ORGANIZER') return <Navigate to="/" replace />;
  return (
    <div>
      <PageHeader
        eyebrow="Administration"
        title="Document Retention"
        subtitle="Monitor the automatic one-month post-tournament sensitive document deletion scheduler."
      />
      <OrganizerRetentionMonitor />
    </div>
  );
}

export function OrganizerTournamentEdit() {
  const { user } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (user?.role !== 'ORGANIZER') return undefined;
    let active = true;
    api.get(`/organizer/tournaments/${id}`)
      .then((data) => active && setState({ loading: false, tournament: data.tournament }))
      .catch((err) => active && setState({ loading: false, error: err.message }));
    return () => { active = false; };
  }, [id, user?.role]);

  if (user?.role !== 'ORGANIZER') return <Navigate to="/" replace />;
  if (state.loading) return <LoadingState message="Loading tournament configuration…" />;
  if (state.error) return <InlineAlert tone="error" message={state.error} />;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(e.currentTarget);
    const csv = (key) => form.get(key).split(',').map((value) => value.trim()).filter(Boolean);
    const body = {};
    for (const key of ['name', 'venue', 'prizePool', 'associations', 'description', 'tournamentType', 'ratingCategory', 'format', 'totalRounds', 'timeControlMinutes', 'incrementSeconds', 'defaultArrivalGraceMinutes', 'maxParticipants', 'entryFee', 'upiPaymentInstructions', 'ratingEligibility']) {
      if (form.get(key) !== '') body[key] = form.get(key);
    }
    for (const key of ['startsAt', 'endsAt', 'registrationOpensAt', 'registrationClosesAt']) {
      if (form.get(key)) body[key] = new Date(form.get(key)).toISOString();
    }
    body.ageCategories = csv('ageCategories');
    body.sections = csv('sections');
    body.requireAadhaar = form.get('requireAadhaar') !== 'false';
    body.requireStateAssociationId = form.get('requireStateAssociationId') === 'true';
    if (!state.tournament.roundsLocked && form.get('allowedScores')) {
      body.allowedScores = form.get('allowedScores');
    }
    try {
      await api.patch(`/organizer/tournaments/${id}`, body);
      const brochure = form.get('brochure');
      const images = form.getAll('images').filter((file) => file.size);
      if (brochure?.size || images.length) {
        const selected = [...(brochure?.size ? [{ file: brochure, kind: 'BROCHURE' }] : []), ...images.map((file) => ({ file, kind: 'IMAGE' }))];
        if (images.length > 3 || selected.some(({ file, kind }) => file.size > (kind === 'BROCHURE' ? 1500000 : 750000)) || selected.reduce((sum, { file }) => sum + file.size, 0) > 3000000) {
          throw new Error('Attach one brochure (max 1.5 MB), up to three images (max 750 KB each), and max 3 MB total.');
        }
        await api.put(`/organizer/tournaments/${id}/assets`, { attachments: await Promise.all(selected.map(({ file, kind }) => encodeFile(file, kind))) });
      }
      navigate(`/admin/tournaments/${id}/manage`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Tournament settings"
        title={`Edit ${state.tournament.name}`}
        subtitle="Round count becomes locked once Round 1 opens."
        breadcrumbs={[
          { to: '/admin', label: 'Overview & Tournaments' },
          { to: `/admin/tournaments/${id}/manage`, label: state.tournament.name },
          { label: 'Edit Settings' }
        ]}
      />
      <section className="panel">
        <InlineAlert tone="error" message={error} onDismiss={() => setError('')} />
        <form className="form-stack" onSubmit={submit}>
          <TournamentFields values={state.tournament} />
          <div>
            <button className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save Changes'} <ArrowRight size={15} />
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export function OrganizerTournamentManagement() {
  const { user } = useAuth();
  const { id } = useParams();
  const [state, setState] = useState({ loading: true });
  const [section, setSection] = useState('overview');

  useEffect(() => {
    if (user?.role !== 'ORGANIZER') return undefined;
    let active = true;
    api.get(`/organizer/tournaments/${id}`)
      .then((data) => active && setState({ loading: false, tournament: data.tournament }))
      .catch((error) => active && setState({ loading: false, error: error.message }));
    return () => { active = false; };
  }, [id, user?.role]);

  if (user?.role !== 'ORGANIZER') return <Navigate to="/" replace />;
  if (state.loading) return <LoadingState message="Loading tournament workspace…" />;
  if (state.error) return <InlineAlert tone="error" message={state.error} />;

  const t = state.tournament;
  const workspaceTabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'registrations', label: 'Registrations & Participants' },
    { id: 'staff', label: 'Staff' },
    { id: 'rounds', label: 'Rounds & Scoring' },
    { id: 'standings', label: 'Standings' },
    { id: 'publication', label: 'Final Publication' },
    { id: 'announcements', label: 'Announcements' },
    { id: 'coordination', label: 'Queries & Coordination' },
    { id: 'audit', label: 'Audit Logs' }
  ];

  const isOpsTab = ['rounds', 'standings', 'publication', 'announcements', 'coordination', 'audit'].includes(section);

  return (
    <div>
      <PageHeader
        eyebrow={`Tournament #${t.id}`}
        title={t.name}
        subtitle={`${dateText(t.startsAt)} IST · ${t.venue}`}
        breadcrumbs={[
          { to: '/admin', label: 'Overview & Tournaments' },
          { label: t.name }
        ]}
        actions={(
          <>
            <StatusBadge tone={t.cancelled ? 'danger' : t.published ? 'success' : 'warning'}>
              {t.cancelled ? 'Cancelled' : t.published ? 'Published' : 'Draft'}
            </StatusBadge>
            <NavLink className="btn btn-secondary" to={`/admin/tournaments/${id}/edit`}>Edit Settings</NavLink>
            <NavLink className="btn btn-quiet" to={`/tournaments/${id}`}>Public View</NavLink>
          </>
        )}
      />

      {t.cancelled && (
        <InlineAlert
          tone="error"
          message={`Tournament Cancelled${t.cancellationReason ? `: ${t.cancellationReason}` : '.'}`}
        />
      )}

      <SectionTabs tabs={workspaceTabs} activeTab={section} onChange={setSection} label="Tournament workspace sections" idPrefix="org-workspace" />

      <div
        role="tabpanel"
        id={getTabA11yIds('org-workspace', section).panelId}
        aria-labelledby={getTabA11yIds('org-workspace', section).tabId}
      >
        {section === 'overview' && (
          <div className="form-stack">
            <MetricGrid
              items={[
                { label: 'Total Rounds', value: t.totalRounds || 'Not set', note: t.roundsLocked ? 'Locked' : 'Editable before R1' },
                { label: 'Standings Status', value: t.standingsStatus || 'LIVE' },
                { label: 'Max Capacity', value: t.maxParticipants || 'Unlimited' },
                { label: 'Entry Fee', value: t.entryFee ?? 'Free' }
              ]}
            />
            <InfoSection title="Tournament Configuration Summary">
              <Fact label="Start date" value={dateText(t.startsAt)} />
              <Fact label="End date" value={dateText(t.endsAt)} />
              <Fact label="Registration deadline" value={dateText(t.registrationClosesAt)} />
              <Fact label="Format" value={t.format?.replaceAll('_', ' ')} />
              <Fact label="Type" value={t.tournamentType} />
              <Fact label="Age categories" value={t.ageCategories} />
              <Fact label="Sections" value={t.sections} />
            </InfoSection>
            <section className="panel">
              <div className="panel-header"><h2>Quick Navigation</h2></div>
              <div className="list-card-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setSection('registrations')}>Review Registrations</button>
                <button type="button" className="btn btn-secondary" onClick={() => setSection('staff')}>Manage Staff</button>
                <button type="button" className="btn btn-secondary" onClick={() => setSection('rounds')}>Manage Rounds &amp; Scores</button>
                <button type="button" className="btn btn-primary" onClick={() => setSection('publication')}>Tie-Breaks &amp; Final Publication</button>
              </div>
            </section>
          </div>
        )}

        {section === 'registrations' && <OrganizerRegistrationsWorkflow initialTournamentId={id} embedded />}
        {section === 'staff' && <OrganizerStaffAppointments tournamentId={id} />}
        {isOpsTab && <TournamentOperationsWorkspace tournamentId={id} activeSection={section} onSectionChange={setSection} />}
      </div>
    </div>
  );
}

export function MyRegistrations() {
  const { user } = useAuth();
  const [state, setState] = useState({ loading: true, registrations: [], error: '' });
  const [lifecycleFilter, setLifecycleFilter] = useState('active');

  useEffect(() => {
    let active = true;
    api.get('/my/registrations')
      .then((data) => active && setState({ loading: false, registrations: data.registrations || [], error: '' }))
      .catch((error) => active && setState({ loading: false, registrations: [], error: error.message }));
    return () => { active = false; };
  }, []);

  if (!user || !PARTICIPANT_ROLES.has(user.role)) return <Navigate to="/" replace />;

  const activeItems = state.registrations.filter((item) => classifyPlayerRegistrationLifecycle(item) === 'active');
  const pastItems = state.registrations.filter((item) => classifyPlayerRegistrationLifecycle(item) === 'past');
  const visibleItems = lifecycleFilter === 'active' ? activeItems : lifecycleFilter === 'past' ? pastItems : state.registrations;
  const tabA11y = getTabA11yIds('my-tournaments', lifecycleFilter);

  return (
    <div>
      <PageHeader
        eyebrow="Participation"
        title="My Registrations"
        subtitle="Track active registrations, past tournaments, clarification requests, and manual payment status."
      />
      <InlineAlert tone="error" message={state.error} />
      {state.loading ? (
        <LoadingState message="Loading your registrations…" />
      ) : !state.registrations.length ? (
        <EmptyState
          title="No tournament registrations yet"
          description="Browse published upcoming tournaments to register."
          action={<NavLink className="btn btn-primary" to="/tournaments">Browse Tournaments</NavLink>}
        />
      ) : (
        <>
          <SectionTabs
            activeTab={lifecycleFilter}
            onChange={setLifecycleFilter}
            label="My tournaments lifecycle filter"
            idPrefix="my-tournaments"
            tabs={[
              { id: 'active', label: 'Active Tournaments', count: activeItems.length },
              { id: 'past', label: 'Past Tournaments', count: pastItems.length },
              { id: 'all', label: 'All', count: state.registrations.length }
            ]}
          />
          <div role="tabpanel" id={tabA11y.panelId} aria-labelledby={tabA11y.tabId}>
            {!visibleItems.length ? (
              <EmptyState
                title={`No ${lifecycleFilter === 'active' ? 'active' : 'past'} tournaments`}
                description={lifecycleFilter === 'active' ? 'Browse upcoming published tournaments to register.' : 'Completed, cancelled, withdrawn, or rejected registrations appear here.'}
              />
            ) : (
              <div className="list-stack">
                {visibleItems.map((item) => (
                  <article className="list-card" key={item.id}>
                    <div className="list-card-main">
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <StatusBadge tone={registrationStatusTone(item.status)}>{registrationStatusLabel(item.status)}</StatusBadge>
                        {item.tournamentCancelled && <StatusBadge tone="danger">Tournament Cancelled</StatusBadge>}
                        <span className="eyebrow">Registration #{item.id}</span>
                      </div>
                      <h3>{item.tournamentName || `Tournament #${item.tournamentId}`}</h3>
                      <p>{item.fullName} · Payment: {item.paymentStatus?.replaceAll('_', ' ')} · Submitted {dateText(item.createdAt)}</p>
                      {item.tournamentCancellationReason && (
                        <InlineAlert tone="error" message={`Cancellation notice: ${item.tournamentCancellationReason}`} />
                      )}
                      {item.reviewReason && <InlineAlert tone="warning" message={item.reviewReason} />}
                    </div>
                    <NavLink className="btn btn-secondary btn-sm" to={`/my-registrations/${item.id}`}>
                      View Details <ArrowRight size={14} />
                    </NavLink>
                  </article>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function MyRegistrationDetails() {
  const { user } = useAuth();
  const { id } = useParams();
  const [state, setState] = useState({ loading: true });
  const [busy, setBusy] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawError, setWithdrawError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionMsg, setActionMsg] = useState('');

  const load = () => {
    api.get(`/my/registrations/${id}`).then(async (data) => {
      const registration = data.registration;
      let tournament = null;
      if (registration?.tournamentId) {
        try {
          tournament = (await api.get(`/tournaments/${registration.tournamentId}`)).tournament || null;
        } catch {
          tournament = null;
        }
      }
      setState({ loading: false, registration, tournament });
    }).catch((error) => setState({ loading: false, error: error.message }));
  };

  useEffect(() => {
    let active = true;
    api.get(`/my/registrations/${id}`).then(async (data) => {
      const registration = data.registration;
      let tournament = null;
      if (registration?.tournamentId) {
        try {
          tournament = (await api.get(`/tournaments/${registration.tournamentId}`)).tournament || null;
        } catch {
          tournament = null;
        }
      }
      if (active) setState({ loading: false, registration, tournament });
    }).catch((error) => active && setState({ loading: false, error: error.message }));
    return () => { active = false; };
  }, [id]);

  if (!user || !PARTICIPANT_ROLES.has(user.role)) return <Navigate to="/" replace />;
  if (state.loading) return <LoadingState message="Loading registration…" />;
  if (state.error) return <InlineAlert tone="error" message={state.error} />;

  const r = state.registration;
  const deadlinePassed = isPastRegistrationDeadline(state.tournament);

  const withdraw = async () => {
    if (busy) return;
    setBusy(true);
    setWithdrawError('');
    setActionError('');
    setActionMsg('');
    try {
      const res = await api.post(`/my/registrations/${r.id}/withdraw`, {});
      setWithdrawOpen(false);
      setActionMsg(res.message || 'Participant withdrawn.');
      load();
    } catch (err) {
      setWithdrawError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow={`Registration #${r.id}`}
        title={r.tournamentName || `Registration #${r.id}`}
        subtitle={`Submitted ${dateText(r.createdAt)}`}
        breadcrumbs={[
          { to: '/my-registrations', label: 'My Registrations' },
          { label: `#${r.id}` }
        ]}
        actions={<StatusBadge tone={registrationStatusTone(r.status)}>{registrationStatusLabel(r.status)}</StatusBadge>}
      />

      <InlineAlert tone="error" message={actionError} onDismiss={() => setActionError('')} />
      <InlineAlert tone="success" message={actionMsg} onDismiss={() => setActionMsg('')} />

      <section className="panel">
        {r.reviewReason && <InlineAlert tone="warning" message={`Organizer review message: ${r.reviewReason}`} />}
        <dl className="facts-grid">
          <Fact label="Payment status" value={r.paymentStatus?.replaceAll('_', ' ')} />
          <Fact label="Payment review reason" value={r.paymentReviewReason} />
          <Fact label="Full name" value={r.fullName} />
          <Fact label="Date of birth" value={toDateInputValue(r.dob) || r.dob} />
          <Fact label="Age at tournament" value={r.ageAtTournament} />
          <Fact label="Mobile" value={r.mobile} />
          <Fact label="Section" value={r.selectedSection} />
          <Fact label="Age category" value={r.ageCategory} />
          <Fact label="Amount paid" value={r.amountPaid} />
          <Fact label="UPI transaction ID" value={r.upiTransactionId} />
          <Fact label="Address" value={r.address} />
        </dl>

        {r.documents?.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <strong style={{ fontSize: 12 }}>Submitted documents</strong>
            <div className="list-card-actions" style={{ marginTop: 6 }}>
              {r.documents.map((doc) => (
                <StatusBadge key={doc.id} tone="neutral" dot={false}>{doc.name} · {doc.kind}</StatusBadge>
              ))}
            </div>
          </div>
        )}

        <div className="list-card-actions" style={{ marginTop: 16 }}>
          {r.status === 'VERIFIED' && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => { setWithdrawError(''); setWithdrawOpen(true); }}
            >
              Withdraw from Tournament
            </button>
          )}
          {r.status === 'CLARIFICATION_REQUESTED' && (
            deadlinePassed ? (
              <InlineAlert tone="error" message="The registration deadline has passed. Clarification can no longer be resubmitted." />
            ) : (
              <NavLink className="btn btn-primary" to={`/my-registrations/${r.id}/resubmit`}>
                Edit and Resubmit <ArrowRight size={15} />
              </NavLink>
            )
          )}
        </div>
      </section>

      <ConfirmModal
        open={withdrawOpen}
        title="Withdraw from tournament"
        description={buildWithdrawalConfirmationMessage(r.tournamentName)}
        confirmLabel="Confirm Withdrawal"
        confirmTone="danger"
        busy={busy}
        error={withdrawError}
        onCancel={() => { if (!busy) setWithdrawOpen(false); }}
        onConfirm={withdraw}
      />
    </div>
  );
}

export function RegistrationResubmit() {
  const { user } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState(null);

  useEffect(() => {
    let active = true;
    api.get(`/my/registrations/${id}`).then(async (data) => {
      const registration = data.registration;
      let tournament = null;
      if (registration?.tournamentId) {
        try {
          tournament = (await api.get(`/tournaments/${registration.tournamentId}`)).tournament || null;
        } catch {
          tournament = null;
        }
      }
      if (active) setState({ loading: false, registration, tournament });
    }).catch((err) => active && setState({ loading: false, error: err.message }));
    return () => { active = false; };
  }, [id]);

  if (!user || !PARTICIPANT_ROLES.has(user.role)) return <Navigate to="/" replace />;
  if (state.loading) return <LoadingState message="Loading clarification form…" />;
  if (state.error) return <InlineAlert tone="error" message={state.error} />;

  const r = state.registration;
  const t = state.tournament;
  if (r.status !== 'CLARIFICATION_REQUESTED') {
    return <InlineAlert tone="error" message="Only registrations requesting clarification can be corrected and resubmitted." />;
  }
  if (isPastRegistrationDeadline(t)) {
    return (
      <div>
        <NavLink className="text-link" to={`/my-registrations/${id}`}>← Back to registration details</NavLink>
        <InlineAlert tone="error" message="The registration deadline has passed. Clarification can no longer be resubmitted." />
      </div>
    );
  }

  const existingKinds = new Set((r.documents || []).map((doc) => doc.kind));
  const paymentRequired = Boolean(r.paymentRequired || Number(t?.entryFee || 0) > 0);
  const aadhaarRequired = (t?.requireAadhaar !== false) && !existingKinds.has('AADHAAR');
  const stateIdRequired = (t?.requireStateAssociationId === true) && !existingKinds.has('STATE_ASSOCIATION_ID');
  const paymentScreenshotRequired = paymentRequired && !existingKinds.has('PAYMENT_SCREENSHOT');

  const submit = async (event, confirm = false) => {
    if (!confirm) {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setReview(Object.fromEntries(form.entries()));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const form = event;
      const documents = [];
      for (const [field, kind] of [['aadhaarDocument', 'AADHAAR'], ['paymentScreenshot', 'PAYMENT_SCREENSHOT'], ['stateAssociationDocument', 'STATE_ASSOCIATION_ID']]) {
        const file = form[field];
        if (file?.size) documents.push(await encodeFile(file, kind));
      }
      const payload = {};
      for (const key of ['fullName', 'dob', 'fideId', 'gender', 'stateFederation', 'address', 'rapidRating', 'blitzRating', 'standardRating', 'mobile', 'alternativeMobile', 'amountPaid', 'upiTransactionId', 'senderUpiVpa', 'refundDetails', 'selectedSection', 'ageCategory']) {
        payload[key] = form[key] || '';
      }
      payload.documents = documents;
      await api.post(`/my/registrations/${id}/resubmit`, payload);
      navigate('/my-registrations');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const values = {
    fullName: r.fullName,
    dob: toDateInputValue(r.dob),
    fideId: r.fideId,
    gender: r.gender,
    stateFederation: r.stateFederation,
    address: r.address,
    rapidRating: r.rapidRating,
    blitzRating: r.blitzRating,
    standardRating: r.standardRating,
    mobile: r.mobile,
    alternativeMobile: r.alternativeMobile,
    amountPaid: r.amountPaid,
    upiTransactionId: r.upiTransactionId,
    senderUpiVpa: r.senderUpiVpa,
    refundDetails: r.refundDetails,
    selectedSection: r.selectedSection,
    ageCategory: r.ageCategory
  };

  return (
    <div>
      <PageHeader
        eyebrow="Correct and resubmit"
        title={r.tournamentName}
        subtitle="Update requested details and resubmit before the original registration deadline. Your registration ID and history are preserved."
        breadcrumbs={[
          { to: '/my-registrations', label: 'My Registrations' },
          { to: `/my-registrations/${id}`, label: `#${id}` },
          { label: 'Resubmit' }
        ]}
      />
      <InlineAlert tone="error" message={error} onDismiss={() => setError('')} />

      {review ? (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Review Before Submitting</h2>
              <p>Confirm the corrected values below. Registration #{id} will remain unchanged.</p>
            </div>
          </div>
          <dl className="facts-grid">
            <Fact label="Full name" value={review.fullName} />
            <Fact label="Date of birth" value={review.dob} />
            <Fact label="Address" value={review.address} />
            <Fact label="Mobile" value={review.mobile} />
            <Fact label="Age category" value={review.ageCategory} />
            <Fact label="Section" value={review.selectedSection} />
            <Fact label="Amount paid" value={review.amountPaid} />
            <Fact label="UPI transaction ID" value={review.upiTransactionId} />
          </dl>
          <div className="list-card-actions" style={{ marginTop: 16 }}>
            <button type="button" className="btn btn-quiet" onClick={() => setReview(null)}>Back to edit</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => submit(review, true)}>
              {busy ? 'Submitting…' : 'Confirm and Resubmit'} <ArrowRight size={15} />
            </button>
          </div>
        </section>
      ) : (
        <section className="panel">
          <form className="form-stack" onSubmit={submit}>
            <div className="form-grid">
              <Field label="Full name" name="fullName" required defaultValue={values.fullName} />
              <Field label="Date of birth" name="dob" type="date" max={new Date().toLocaleDateString('en-CA')} required defaultValue={values.dob} />
              <Field label="FIDE ID" name="fideId" defaultValue={values.fideId} />
              <Field label="Gender" name="gender" defaultValue={values.gender} />
              <Field label="State / federation" name="stateFederation" defaultValue={values.stateFederation} />
              <Field label="Mobile" name="mobile" required defaultValue={values.mobile} />
              <Field label="Alternative mobile" name="alternativeMobile" defaultValue={values.alternativeMobile} />
              <label className="field full-width"><span>Address *</span><textarea name="address" required defaultValue={values.address} /></label>
              <Field label="Rapid rating" name="rapidRating" type="number" defaultValue={values.rapidRating} />
              <Field label="Blitz rating" name="blitzRating" type="number" defaultValue={values.blitzRating} />
              <Field label="Standard rating" name="standardRating" type="number" defaultValue={values.standardRating} />
              <Field label="Amount paid" name="amountPaid" type="number" min="0" step="0.01" required={paymentRequired} defaultValue={values.amountPaid} />
              <Field label="UPI transaction ID" name="upiTransactionId" required={paymentRequired} defaultValue={values.upiTransactionId} />
              <Field label="Sender UPI VPA" name="senderUpiVpa" defaultValue={values.senderUpiVpa} />
              <Field label="Refund details" name="refundDetails" defaultValue={values.refundDetails} />
              {t?.sections?.length ? (
                <label className="field">
                  <span>Section *</span>
                  <select name="selectedSection" required defaultValue={values.selectedSection || ''}>
                    <option value="">Select section</option>
                    {t.sections.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
              ) : (
                <Field label="Section" name="selectedSection" defaultValue={values.selectedSection} />
              )}
              {t?.ageCategories?.length ? (
                <label className="field">
                  <span>Age category *</span>
                  <select name="ageCategory" required defaultValue={values.ageCategory || ''}>
                    <option value="">Select category</option>
                    {t.ageCategories.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
              ) : (
                <Field label="Age category" name="ageCategory" defaultValue={values.ageCategory} />
              )}
              <div className="full-width helper-text">
                Documents already on file remain attached unless you upload a replacement.
              </div>
              <Field
                label={aadhaarRequired ? 'Aadhaar / identity document' : existingKinds.has('AADHAAR') ? 'Aadhaar / identity document (on file — replace if needed)' : 'Aadhaar / identity document (optional)'}
                name="aadhaarDocument"
                type="file"
                accept="image/jpeg,image/png,application/pdf"
                required={aadhaarRequired}
              />
              <Field label={paymentScreenshotRequired ? 'Payment screenshot' : existingKinds.has('PAYMENT_SCREENSHOT') ? 'Payment screenshot (on file — replace if needed)' : 'Payment screenshot (optional)'} name="paymentScreenshot" accept="image/jpeg,image/png,application/pdf" type="file" required={paymentScreenshotRequired} />
              <Field
                label={stateIdRequired ? 'State association ID' : existingKinds.has('STATE_ASSOCIATION_ID') ? 'State association ID (on file — replace if needed)' : 'State association ID (optional)'}
                name="stateAssociationDocument"
                type="file"
                accept="image/jpeg,image/png,application/pdf"
                required={stateIdRequired}
              />
            </div>
            <div>
              <button className="btn btn-primary">Review Corrected Submission <ArrowRight size={15} /></button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}

export function OrganizerRegistrations(props) {
  const { user } = useAuth();
  if (user?.role !== 'ORGANIZER') return <Navigate to="/" replace />;
  return <OrganizerRegistrationsWorkflow {...props} />;
}

export function About() {
  return (
    <div>
      <PageHeader
        eyebrow="Our community"
        title="About Gambit Guild"
        subtitle="A structured home for players, parents, Arbiters, Chief Arbiters, and organizers."
      />
      <section className="panel">
        <h2>Tournament administration with clarity</h2>
        <p className="muted">
          Gambit Guild unifies tournament setup, manual registration verification, Parent–Child monitoring,
          tournament-scoped staff appointments, individual round-wise scoring, manual tie-breaks, and immutable official standings.
        </p>
        <div style={{ marginTop: 14 }}>
          <NavLink className="btn btn-primary" to="/tournaments">
            Explore Tournaments <ArrowRight size={15} />
          </NavLink>
        </div>
      </section>
    </div>
  );
}

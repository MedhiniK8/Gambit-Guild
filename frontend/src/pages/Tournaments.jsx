import { useEffect, useState } from 'react';
import { NavLink, Navigate, Outlet, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, CalendarDays, MapPin, LogOut, Plus, FileText, Search, SlidersHorizontal, ExternalLink } from 'lucide-react';
import Brand from '../components/Brand';
import Toast from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { api, assetUrl } from '../services/api';

const dateLabel = (value) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value));
const hasValue = (value) => value !== undefined && value !== null && value !== '' && (!Array.isArray(value) || value.length > 0);
const dateText = (value) => hasValue(value) ? dateLabel(value) : null;
function Fact({ label, value }) { return hasValue(value) ? <div><dt>{label}</dt><dd>{Array.isArray(value) ? value.join(', ') : value}</dd></div> : null; }
function InfoSection({ title, children }) { return <section className="profile-panel"><h2>{title}</h2><dl className="event-facts">{children}</dl></section>; }

export function SiteLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  return <><header className="site-header"><NavLink to="/" aria-label="Gambit Guild home"><Brand /></NavLink>
    <nav aria-label="Main navigation"><NavLink to="/" end>Home</NavLink><NavLink to="/tournaments">Tournaments</NavLink><NavLink to="/about">About us</NavLink><NavLink to="/settings">Settings</NavLink>{user?.role === 'ORGANIZER' && <NavLink to="/admin">Admin options</NavLink>}</nav>
    <div className="site-account">{user ? <><span className="member-name">{user.name}</span><button className="icon-button" aria-label="Log out" onClick={() => { logout(); navigate('/'); }}><LogOut size={18} /></button></> : <><NavLink to="/login">Log in</NavLink><NavLink className="nav-cta" to="/register">Sign up</NavLink></>}</div>
  </header><Outlet /></>;
}

function Heading({ eyebrow, title, children }) { return <div className="page-heading"><span className="eyebrow">{eyebrow}</span><h1>{title}</h1>{children}</div>; }

export function Tournaments() {
  const [status, setStatus] = useState('upcoming');
  const [query, setQuery] = useState('');
  const [type, setType] = useState('ALL');
  const [format, setFormat] = useState('ALL');
  const [state, setState] = useState({ loading: true, tournaments: [], error: '' });
  useEffect(() => {
    let active = true;
    setState({ loading: true, tournaments: [], error: '' });
    api.get(`/tournaments?status=${status}`).then((data) => { if (active) setState({ ...data, loading: false, error: '' }); }).catch((error) => { if (active) setState({ loading: false, tournaments: [], error: error.message }); });
    return () => { active = false; };
  }, [status]);
  const visible = state.tournaments.filter((t) => {
    const searchable = `${t.name || ''} ${t.venue || ''}`.toLowerCase();
    return (!query || searchable.includes(query.toLowerCase())) && (type === 'ALL' || t.tournamentType === type) && (format === 'ALL' || t.format === format);
  });
  return <main className="content-page"><Heading eyebrow="Find your next challenge" title="Tournaments"><p>Explore upcoming events and revisit past tournaments. All times are in IST.</p></Heading>
    <section className="tournament-toolbar" aria-label="Tournament search and filters"><label className="search-control"><Search size={17} /><span className="sr-only">Search tournaments</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or venue" /></label><label className="compact-select"><span>Type</span><select value={type} onChange={(e) => setType(e.target.value)}><option value="ALL">All types</option><option value="CLASSICAL">Classical</option><option value="RAPID">Rapid</option><option value="BLITZ">Blitz</option></select></label><label className="compact-select"><span>Format</span><select value={format} onChange={(e) => setFormat(e.target.value)}><option value="ALL">All formats</option><option value="SWISS">Swiss</option><option value="ROUND_WISE_POINTS">Round-wise points</option></select></label><button className="button button-quiet clear-filters" onClick={() => { setQuery(''); setType('ALL'); setFormat('ALL'); setStatus('upcoming'); }}><SlidersHorizontal size={15} /> Clear</button></section><div className="filter-bar" role="group" aria-label="Filter tournaments">{['upcoming', 'past', 'all'].map((value) => <button key={value} aria-pressed={status === value} className={status === value ? 'filter active' : 'filter'} onClick={() => setStatus(value)}>{value === 'all' ? 'All tournaments' : `${value[0].toUpperCase()}${value.slice(1)} tournaments`}</button>)}</div>
    <Toast message={state.error} />{state.loading ? <div className="skeleton-grid" role="status" aria-label="Loading tournaments">{[1, 2, 3].map((item) => <div className="tournament-skeleton" key={item} />)}</div> : !state.error && !state.tournaments.length ? <div className="empty-state"><CalendarDays size={30} /><h2>No published tournaments yet</h2><p>Published events will appear here. Check back for your next game.</p></div> : !visible.length ? <div className="empty-state"><Search size={30} /><h2>No matching tournaments</h2><p>Try another search term or clear the filters.</p></div> : <div className="tournament-grid">{visible.map((t) => <article className="tournament-card" key={t.id}><div className="card-topline"><span className={`event-status ${t.upcoming ? '' : 'past'}`}>{t.upcoming ? 'Upcoming' : 'Past'}</span>{t.published && <span className="published-label">Published</span>}</div><h2><NavLink to={`/tournaments/${t.id}`}>{t.name}</NavLink></h2><p><CalendarDays size={16} />{dateText(t.startsAt)}{t.endsAt && ` – ${dateText(t.endsAt)}`} IST</p><p><MapPin size={16} />{t.venue}</p><div className="card-meta">{hasValue(t.tournamentType) && <span>{t.tournamentType}</span>}{hasValue(t.format) && <span>{t.format.replaceAll('_', ' ')}</span>}{hasValue(t.totalRounds) && <span>{t.totalRounds} rounds</span>}</div>{hasValue(t.prizePool) && <p>Prize pool: {t.prizePool}</p>}{hasValue(t.entryFee) && <p>Entry fee: {t.entryFee}</p>}{hasValue(t.associations) && <p>Organized by {t.associations}</p>}<p className="card-description">{t.description}</p><NavLink className="text-link" to={`/tournaments/${t.id}`}>View tournament <ArrowRight size={16} /></NavLink></article>)}</div>}
  </main>;
}

function useTournament() {
  const { id } = useParams();
  const [state, setState] = useState({ loading: true });
  useEffect(() => { let active = true; setState({ loading: true }); api.get(`/tournaments/${id}`).then((data) => { if (active) setState({ ...data, loading: false }); }).catch((error) => { if (active) setState({ error: error.message, loading: false }); }); return () => { active = false; }; }, [id]);
  return state;
}

export function TournamentDetails() {
  const { user } = useAuth();
  const { tournament: t, loading, error } = useTournament();
  if (loading) return <main className="content-page" role="status">Loading tournament…</main>;
  if (error) return <main className="content-page"><Toast message={error} /><NavLink to="/tournaments">Back to tournaments</NavLink></main>;
  const upcoming = t.upcoming && new Date(t.startsAt) >= new Date();
  const assets = t.assets || [];
  const hasEligibility = [t.maxParticipants, t.ageCategories, t.sections, t.ratingEligibility].some(hasValue);
  const hasFinancial = [t.prizePool, t.entryFee, t.upiPaymentInstructions].some(hasValue);
  return <main className="content-page"><NavLink className="text-link" to="/tournaments">← All tournaments</NavLink><Heading eyebrow={upcoming ? 'Upcoming tournament' : 'Past tournament'} title={t.name}><p>{dateText(t.startsAt)} IST</p></Heading>
    <div className="event-layout"><InfoSection title="Basic information"><Fact label="Tournament type" value={t.tournamentType} /><Fact label="Venue" value={t.venue} /><Fact label="Organizing associations" value={t.associations} /><Fact label="Description" value={t.description} /></InfoSection><aside className="profile-panel registration-callout"><CalendarDays size={28} /><h2>{upcoming ? 'Take your seat' : 'Tournament completed'}</h2><p>{upcoming ? 'Sign in with your Player account to fill out the tournament registration form.' : 'Registration is closed for this past tournament.'}</p>{upcoming && (!user || user.role === 'PLAYER') && <NavLink className="button button-primary" to={user ? `/tournaments/${t.id}/register` : `/login?redirect=${encodeURIComponent(`/tournaments/${t.id}/register`)}`}>Register now <ArrowRight size={16} /></NavLink>}{upcoming && user && user.role !== 'PLAYER' && <p className="muted">Tournament registration is available to Player accounts.</p>}</aside></div>
    <div className="event-layout"><InfoSection title="Schedule"><Fact label="Starts" value={dateText(t.startsAt)} /><Fact label="Ends" value={dateText(t.endsAt)} /><Fact label="Registration opens" value={dateText(t.registrationOpensAt)} /><Fact label="Registration closes" value={dateText(t.registrationClosesAt)} /></InfoSection><InfoSection title="Tournament configuration"><Fact label="Format" value={t.format?.replaceAll('_', ' ')} /><Fact label="Rating category" value={t.ratingCategory} /><Fact label="Total rounds" value={t.totalRounds} /><Fact label="Time control (minutes)" value={t.timeControlMinutes} /><Fact label="Increment (seconds)" value={t.incrementSeconds} /></InfoSection></div>
    {hasEligibility && <InfoSection title="Eligibility and participation"><Fact label="Maximum participants" value={t.maxParticipants} /><Fact label="Age categories" value={t.ageCategories} /><Fact label="Sections" value={t.sections} /><Fact label="Rating eligibility" value={t.ratingEligibility} /></InfoSection>}
    {hasFinancial && <InfoSection title="Financial information"><Fact label="Prize pool" value={t.prizePool} /><Fact label="Entry fee" value={t.entryFee} /><Fact label="Payment instructions" value={t.upiPaymentInstructions} /></InfoSection>}
    {hasValue(t.defaultArrivalGraceMinutes) && <InfoSection title="Additional regulations"><Fact label="Default arrival grace (minutes)" value={t.defaultArrivalGraceMinutes} /></InfoSection>}
    <section className="profile-panel"><h2>Attachments</h2>{assets.filter((a) => a.kind === 'BROCHURE').map((a) => <a className="button button-secondary" key={a.id} href={assetUrl(a.url)} target="_blank" rel="noreferrer"><FileText size={17} /> View brochure: {a.name}</a>)}{!assets.some((a) => a.kind === 'BROCHURE') && <p className="muted">No brochure attached.</p>}</section>
    {assets.some((a) => a.kind === 'IMAGE') && <section className="event-gallery" aria-label="Tournament images">{assets.filter((a) => a.kind === 'IMAGE').map((a) => <a key={a.id} href={assetUrl(a.url)} target="_blank" rel="noreferrer"><img src={assetUrl(a.url)} alt={a.name} /></a>)}</section>}
  </main>;
}

function Field({ label, name, type = 'text', required = false, ...props }) { return <label className="field"><span>{label}{required ? ' *' : ''}</span><input name={name} type={type} required={required} {...props} /></label>; }

export function TournamentRegistration() {
  const { user } = useAuth();
  const { tournament: t, loading, error } = useTournament();
  if (loading) return <main className="content-page" role="status">Loading registration…</main>;
  if (error) return <main className="content-page"><Toast message={error} /></main>;
  if (!t.upcoming || new Date(t.startsAt) < new Date()) return <Navigate to={`/tournaments/${t.id}`} replace />;
  if (user.role !== 'PLAYER') return <main className="content-page"><Heading title="Player account required"><p>Sign in with a Player account to register for a tournament.</p></Heading><NavLink to={`/tournaments/${t.id}`}>Back to tournament</NavLink></main>;
  return <main className="content-page form-page"><NavLink className="text-link" to={`/tournaments/${t.id}`}>← Tournament details</NavLink><Heading eyebrow="Player registration" title={t.name}><p>Fields marked * are required. Registration submission is currently inactive.</p></Heading>
    <form className="profile-panel event-form" onSubmit={(e) => e.preventDefault()}>
      <fieldset><legend>Player details</legend><div className="form-grid"><Field label="Full name" name="fullName" autoComplete="name" defaultValue={user.name} required /><Field label="Date of birth" name="dob" type="date" max={new Date().toLocaleDateString('en-CA')} required /><Field label="FIDE ID" name="fideId" /><Field label="State Chess Association ID" name="associationId" required /><label className="field full-width"><span>Address *</span><textarea name="address" autoComplete="street-address" required rows="3" /></label><Field label="Mobile number" name="mobile" type="tel" autoComplete="tel" required /><Field label="Alternative mobile number" name="alternativeMobile" type="tel" required /></div></fieldset>
      <fieldset><legend>Chess ratings (if any)</legend><div className="form-grid ratings-grid">{['Rapid', 'Blitz', 'Standard'].map((rating) => <Field key={rating} label={`${rating} rating`} name={`${rating.toLowerCase()}Rating`} type="number" min="0" max="4000" />)}</div></fieldset>
      <fieldset><legend>Payment details</legend><div className="form-grid"><label className="field full-width"><span>Payment details of bank *</span><textarea name="bankDetails" rows="3" placeholder="Bank name and payment reference details" required /></label><Field label="Amount paid (₹)" name="amountPaid" type="number" min="0" step="0.01" required /><Field label="UPI transaction ID" name="upiTransactionId" required /></div></fieldset>
      <fieldset><legend>Identity document</legend><Field label="Photo of Aadhaar card" name="aadhaarPhoto" type="file" accept="image/jpeg,image/png" required /><p className="muted">Your details and document will not be uploaded while registration is inactive.</p></fieldset>
      <button type="submit" className="button button-primary" disabled aria-describedby="registration-note">Register</button><p id="registration-note" className="muted">Registration submission will be enabled later.</p>
    </form></main>;
}

async function encodeFile(file, kind) {
  const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.onerror = () => reject(new Error('Could not read attachment. Please select it again.')); reader.readAsDataURL(file); });
  return { name: file.name, mimeType: file.type, kind, data };
}

export function OrganizerAdmin() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [owned, setOwned] = useState({ loading: true, tournaments: [] });
  const [query, setQuery] = useState(''); const [statusFilter, setStatusFilter] = useState('ALL');
  useEffect(() => { if (user.role !== 'ORGANIZER') return undefined; let active = true; api.get('/organizer/tournaments').then((data) => active && setOwned({ loading: false, tournaments: data.tournaments })).catch((err) => active && setOwned({ loading: false, error: err.message, tournaments: [] })); return () => { active = false; }; }, [user.role]);
  if (user.role !== 'ORGANIZER') return <Navigate to="/" replace />;
  const submit = async (e) => {
    e.preventDefault(); setError('');
    const form = new FormData(e.currentTarget);
    const brochure = form.get('brochure');
    const images = form.getAll('images').filter((file) => file.size);
    const selected = [...(brochure?.size ? [{ file: brochure, kind: 'BROCHURE' }] : []), ...images.map((file) => ({ file, kind: 'IMAGE' }))];
    if (images.length > 3 || selected.some(({ file, kind }) => file.size > (kind === 'BROCHURE' ? 1500000 : 750000)) || selected.reduce((sum, { file }) => sum + file.size, 0) > 3000000) { setError('Attach one brochure (max 1.5 MB), up to three images (max 750 KB each), and max 3 MB total.'); return; }
    setBusy(true);
    try {
      const attachments = await Promise.all(selected.map(({ file, kind }) => encodeFile(file, kind)));
      const csv = (key) => form.get(key).split(',').map((value) => value.trim()).filter(Boolean);
      const result = await api.post('/tournaments', {
        name: form.get('name'), venue: form.get('venue'), startsAt: new Date(form.get('startsAt')).toISOString(), endsAt: form.get('endsAt') ? new Date(form.get('endsAt')).toISOString() : undefined,
        registrationOpensAt: form.get('registrationOpensAt') ? new Date(form.get('registrationOpensAt')).toISOString() : undefined, registrationClosesAt: form.get('registrationClosesAt') ? new Date(form.get('registrationClosesAt')).toISOString() : undefined,
        prizePool: form.get('prizePool'), associations: form.get('associations'), description: form.get('description'), attachments,
        tournamentType: form.get('tournamentType'), ratingCategory: form.get('ratingCategory'), format: form.get('format'), totalRounds: form.get('totalRounds') || undefined,
        timeControlMinutes: form.get('timeControlMinutes') || undefined, incrementSeconds: form.get('incrementSeconds') || undefined, defaultArrivalGraceMinutes: form.get('defaultArrivalGraceMinutes') || undefined,
        maxParticipants: form.get('maxParticipants') || undefined, entryFee: form.get('entryFee') || undefined,
        upiPaymentInstructions: form.get('upiPaymentInstructions'), ageCategories: csv('ageCategories'), sections: csv('sections'), ratingEligibility: form.get('ratingEligibility')
      });
      setOpen(false); setOwned((current) => ({ ...current, tournaments: [...current.tournaments, { id: result.id, name: form.get('name'), published: false }] }));
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const filtered = owned.tournaments.filter((t) => (!query || `${t.name || ''} ${t.venue || ''}`.toLowerCase().includes(query.toLowerCase())) && (statusFilter === 'ALL' || (statusFilter === 'PUBLISHED' ? t.published : !t.published)));
  const publishedCount = owned.tournaments.filter((t) => t.published).length;
  return <main className="content-page form-page"><div className="dashboard-heading-row"><Heading eyebrow="Organizer workspace" title="Tournament management"><p>Manage every tournament on Gambit Guild from one professional workspace.</p></Heading><button className="button button-primary" onClick={() => setOpen((value) => !value)}><Plus size={18} /> {open ? 'Close form' : 'Create tournament'}</button></div><Toast message={error || owned.error} />{owned.loading ? <div className="skeleton-grid" role="status"><div className="tournament-skeleton" /><div className="tournament-skeleton" /><div className="tournament-skeleton" /></div> : <><div className="summary-grid"><div className="summary-card"><span>Total tournaments</span><strong>{owned.tournaments.length}</strong></div><div className="summary-card"><span>Published</span><strong>{publishedCount}</strong></div><div className="summary-card"><span>Unpublished</span><strong>{owned.tournaments.length - publishedCount}</strong></div></div><section className="management-panel"><div className="management-toolbar"><label className="search-control"><Search size={17} /><span className="sr-only">Search tournaments</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tournaments" /></label><select className="status-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="ALL">All statuses</option><option value="PUBLISHED">Published</option><option value="UNPUBLISHED">Unpublished</option></select></div>{!filtered.length ? <div className="empty-state"><h2>No matching tournaments</h2><p>Try another search or status filter.</p></div> : <div className="management-list">{filtered.map((t) => <article className="management-card" key={t.id}><div className="management-card-main"><div className="card-topline"><span className={t.published ? 'published-label' : 'unpublished-label'}>{t.published ? 'Published' : 'Unpublished'}</span><span className="eyebrow">#{t.id}</span></div><h2>{t.name}</h2><p><CalendarDays size={15} />{dateText(t.startsAt)}{t.endsAt && ` – ${dateText(t.endsAt)}`} <MapPin size={15} />{t.venue}</p><div className="card-meta">{hasValue(t.format) && <span>{t.format.replaceAll('_', ' ')}</span>}{hasValue(t.totalRounds) && <span>{t.totalRounds} rounds</span>}{hasValue(t.tournamentType) && <span>{t.tournamentType}</span>}{hasValue(t.entryFee) && <span>Entry fee: {t.entryFee}</span>}{hasValue(t.prizePool) && <span>Prize: {t.prizePool}</span>}</div></div><div className="management-actions"><button className="button button-quiet" onClick={() => navigate(`/tournaments/${t.id}`)}><ExternalLink size={15} /> View</button><button className="button button-secondary" onClick={() => navigate(`/admin/tournaments/${t.id}/edit`)}>Edit</button>{!t.published && <button className="button button-primary" onClick={async () => { try { await api.post(`/organizer/tournaments/${t.id}/publish`, {}); setOwned((current) => ({ ...current, tournaments: current.tournaments.map((item) => item.id === t.id ? { ...item, published: true } : item) })); } catch (err) { setError(err.message); } }}>Publish</button>}</div></article>)}</div>}</section></>}{open && <section className="form-shell"><h2>Create tournament</h2><p className="muted">New tournaments are private until you publish them.</p><form className="profile-panel event-form" onSubmit={submit}><TournamentFields /><p className="muted">Brochure: PDF, PNG or JPEG, max 1.5 MB. Up to three PNG/JPEG images, max 750 KB each. Max 3 MB total.</p><button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Create tournament'}<ArrowRight size={16} /></button></form></section>}</main>;
}

function TournamentFields({ values = {} }) { return <div className="form-grid"><Field label="Tournament name" name="name" maxLength="200" required defaultValue={values.name} /><Field label="Venue" name="venue" maxLength="300" required defaultValue={values.venue} /><Field label="Start date and time" name="startsAt" type="datetime-local" required defaultValue={values.startsAt?.slice(0, 16)} /><Field label="End date and time" name="endsAt" type="datetime-local" defaultValue={values.endsAt?.slice(0, 16)} /><Field label="Registration opening" name="registrationOpensAt" type="datetime-local" defaultValue={values.registrationOpensAt?.slice(0, 16)} /><Field label="Registration closing" name="registrationClosesAt" type="datetime-local" defaultValue={values.registrationClosesAt?.slice(0, 16)} /><Field label="Prize pool" name="prizePool" maxLength="100" defaultValue={values.prizePool} /><Field label="Organizing associations" name="associations" maxLength="500" required defaultValue={values.associations} /><label className="field"><span>Tournament type</span><select name="tournamentType" defaultValue={values.tournamentType || 'CLASSICAL'}><option value="CLASSICAL">Classical</option><option value="RAPID">Rapid</option><option value="BLITZ">Blitz</option></select></label><label className="field"><span>Rating category</span><select name="ratingCategory" defaultValue={values.ratingCategory || 'UNRATED'}><option value="UNRATED">Unrated</option><option value="FIDE_RATED">FIDE-rated</option></select></label><label className="field"><span>Format</span><select name="format" defaultValue={values.format || 'SWISS'}><option value="SWISS">Swiss</option><option value="ROUND_WISE_POINTS">Round-Wise Point Format</option></select></label><Field label="Total rounds" name="totalRounds" type="number" min="1" defaultValue={values.totalRounds} /><Field label="Time control (minutes)" name="timeControlMinutes" type="number" min="0" defaultValue={values.timeControlMinutes} /><Field label="Increment (seconds)" name="incrementSeconds" type="number" min="0" defaultValue={values.incrementSeconds} /><Field label="Default arrival grace (minutes)" name="defaultArrivalGraceMinutes" type="number" min="0" defaultValue={values.defaultArrivalGraceMinutes} /><Field label="Max participants" name="maxParticipants" type="number" min="1" defaultValue={values.maxParticipants} /><Field label="Entry fee" name="entryFee" type="number" min="0" step="0.01" defaultValue={values.entryFee} /><Field label="Age categories (comma-separated)" name="ageCategories" defaultValue={values.ageCategories?.join(', ')} /><Field label="Sections (comma-separated)" name="sections" defaultValue={values.sections?.join(', ')} /><Field label="Rating eligibility" name="ratingEligibility" defaultValue={values.ratingEligibility} /><label className="field full-width"><span>UPI payment instructions</span><textarea name="upiPaymentInstructions" rows="2" defaultValue={values.upiPaymentInstructions} /></label><label className="field full-width"><span>Short description</span><textarea name="description" rows="4" maxLength="5000" defaultValue={values.description} /></label><Field label="Tournament brochure" name="brochure" type="file" accept="application/pdf,image/jpeg,image/png" /><Field label="Tournament images" name="images" type="file" accept="image/jpeg,image/png" multiple /></div>; }

export function OrganizerTournamentEdit() {
  const { user } = useAuth(); const { id } = useParams(); const navigate = useNavigate();
  const [state, setState] = useState({ loading: true }); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => { let active = true; api.get(`/organizer/tournaments/${id}`).then((data) => active && setState({ loading: false, tournament: data.tournament })).catch((err) => active && setState({ loading: false, error: err.message })); return () => { active = false; }; }, [id]);
  if (user.role !== 'ORGANIZER') return <Navigate to="/" replace />;
  if (state.loading) return <main className="content-page" role="status">Loading tournament…</main>;
  if (state.error) return <main className="content-page"><Toast message={state.error} /></main>;
  const submit = async (e) => { e.preventDefault(); setBusy(true); setError(''); const form = new FormData(e.currentTarget); const csv = (key) => form.get(key).split(',').map((value) => value.trim()).filter(Boolean); const body = {}; for (const key of ['name', 'venue', 'prizePool', 'associations', 'description', 'tournamentType', 'ratingCategory', 'format', 'totalRounds', 'timeControlMinutes', 'incrementSeconds', 'defaultArrivalGraceMinutes', 'maxParticipants', 'entryFee', 'upiPaymentInstructions', 'ratingEligibility']) if (form.get(key) !== '') body[key] = form.get(key); for (const key of ['startsAt', 'endsAt', 'registrationOpensAt', 'registrationClosesAt']) if (form.get(key)) body[key] = new Date(form.get(key)).toISOString(); body.ageCategories = csv('ageCategories'); body.sections = csv('sections'); try { await api.patch(`/organizer/tournaments/${id}`, body); const brochure = form.get('brochure'); const images = form.getAll('images').filter((file) => file.size); if (brochure?.size || images.length) { const selected = [...(brochure?.size ? [{ file: brochure, kind: 'BROCHURE' }] : []), ...images.map((file) => ({ file, kind: 'IMAGE' }))]; if (images.length > 3 || selected.some(({ file, kind }) => file.size > (kind === 'BROCHURE' ? 1500000 : 750000)) || selected.reduce((sum, { file }) => sum + file.size, 0) > 3000000) throw new Error('Attach one brochure (max 1.5 MB), up to three images (max 750 KB each), and max 3 MB total.'); await api.put(`/organizer/tournaments/${id}/assets`, { attachments: await Promise.all(selected.map(({ file, kind }) => encodeFile(file, kind))) }); } navigate('/admin'); } catch (err) { setError(err.message); } finally { setBusy(false); } };
  return <main className="content-page form-page"><NavLink className="text-link" to="/admin">← Organizer dashboard</NavLink><Heading eyebrow="Tournament management" title={`Edit ${state.tournament.name}`}><p>Round count becomes read-only after Round 1 opens.</p></Heading><Toast message={error} /><form className="profile-panel event-form" onSubmit={submit}><TournamentFields values={state.tournament} /><button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}<ArrowRight size={16} /></button></form></main>;
}

export function About() { return <main className="content-page"><Heading eyebrow="Our community" title="About Gambit Guild"><p>A home for players, parents, Chief Arbitors, and organizers who share a love of chess.</p></Heading><section className="profile-panel about-panel"><h2>Make every move matter.</h2><p>Gambit Guild brings tournament information and the chess community together. Explore upcoming events, read tournament brochures, and prepare for your next challenge.</p><NavLink className="button button-primary" to="/tournaments">Explore tournaments <ArrowRight size={17} /></NavLink></section></main>; }

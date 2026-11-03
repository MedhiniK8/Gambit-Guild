import { useEffect, useState } from 'react';
import { NavLink, Navigate, Outlet, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, CalendarDays, MapPin, LogOut, Plus, FileText } from 'lucide-react';
import Brand from '../components/Brand';
import Toast from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { api, assetUrl } from '../services/api';

const dateLabel = (value) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value));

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
  const [state, setState] = useState({ loading: true, tournaments: [], error: '' });
  useEffect(() => {
    let active = true;
    setState({ loading: true, tournaments: [], error: '' });
    api.get(`/tournaments?status=${status}`).then((data) => { if (active) setState({ ...data, loading: false, error: '' }); }).catch((error) => { if (active) setState({ loading: false, tournaments: [], error: error.message }); });
    return () => { active = false; };
  }, [status]);
  return <main className="content-page"><Heading eyebrow="Find your next challenge" title="Tournaments"><p>Explore upcoming events and revisit past tournaments. All times are in IST.</p></Heading>
    <div className="filter-bar" role="group" aria-label="Filter tournaments">{['upcoming', 'past', 'all'].map((value) => <button key={value} aria-pressed={status === value} className={status === value ? 'filter active' : 'filter'} onClick={() => setStatus(value)}>{value === 'all' ? 'All tournaments' : `${value[0].toUpperCase()}${value.slice(1)} tournaments`}</button>)}</div>
    <Toast message={state.error} />{state.loading ? <p role="status">Loading tournaments…</p> : !state.error && !state.tournaments.length ? <div className="empty-state"><CalendarDays size={30} /><h2>No {status === 'all' ? '' : `${status} `}tournaments yet</h2><p>Published events will appear here. Check back for your next game.</p></div> : <div className="tournament-grid">{state.tournaments.map((t) => <article className="tournament-card" key={t.id}><span className={`event-status ${t.upcoming ? '' : 'past'}`}>{t.upcoming ? 'Upcoming' : 'Past'}</span><h2><NavLink to={`/tournaments/${t.id}`}>{t.name}</NavLink></h2><p><CalendarDays size={16} />{dateLabel(t.startsAt)} IST</p><p><MapPin size={16} />{t.venue}</p><p className="card-description">{t.description || `Organized by ${t.associations}`}</p><NavLink className="text-link" to={`/tournaments/${t.id}`}>View tournament <ArrowRight size={16} /></NavLink></article>)}</div>}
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
  return <main className="content-page"><NavLink className="text-link" to="/tournaments">← All tournaments</NavLink><Heading eyebrow={upcoming ? 'Upcoming tournament' : 'Past tournament'} title={t.name}><p>{dateLabel(t.startsAt)} IST</p></Heading>
    <div className="event-layout"><section className="profile-panel"><h2>Tournament details</h2><dl className="event-facts"><div><dt>Venue</dt><dd>{t.venue}</dd></div><div><dt>Organizing associations</dt><dd>{t.associations}</dd></div><div><dt>Prize pool</dt><dd>{t.prizePool || 'To be announced'}</dd></div></dl>{t.description && <p className="event-description">{t.description}</p>}
      {t.assets.filter((a) => a.kind === 'BROCHURE').map((a) => <a className="button button-secondary" key={a.id} href={assetUrl(a.url)} target="_blank" rel="noreferrer"><FileText size={17} /> View brochure: {a.name}</a>)}
      {!t.assets.some((a) => a.kind === 'BROCHURE') && <p className="muted">No brochure attached yet.</p>}
    </section><aside className="profile-panel registration-callout"><CalendarDays size={28} /><h2>{upcoming ? 'Take your seat' : 'Tournament completed'}</h2><p>{upcoming ? 'Sign in with your Player account to fill out the tournament registration form.' : 'Registration is closed for this past tournament.'}</p>{upcoming && (!user || user.role === 'PLAYER') && <NavLink className="button button-primary" to={user ? `/tournaments/${t.id}/register` : `/login?redirect=${encodeURIComponent(`/tournaments/${t.id}/register`)}`}>Register now <ArrowRight size={16} /></NavLink>}{upcoming && user && user.role !== 'PLAYER' && <p className="muted">Tournament registration is available to Player accounts.</p>}</aside></div>
    {t.assets.some((a) => a.kind === 'IMAGE') && <section className="event-gallery" aria-label="Tournament images">{t.assets.filter((a) => a.kind === 'IMAGE').map((a) => <a key={a.id} href={assetUrl(a.url)} target="_blank" rel="noreferrer"><img src={assetUrl(a.url)} alt={a.name} /></a>)}</section>}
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
      const result = await api.post('/tournaments', { name: form.get('name'), venue: form.get('venue'), startsAt: new Date(form.get('startsAt')).toISOString(), prizePool: form.get('prizePool'), associations: form.get('associations'), description: form.get('description'), attachments });
      navigate(`/tournaments/${result.id}`);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <main className="content-page form-page"><Heading eyebrow="Organizer dashboard" title="Admin options"><p>Publish tournaments for everyone to discover, including visitors without an account.</p></Heading>{!open ? <button className="button button-primary" onClick={() => setOpen(true)}><Plus size={18} /> Add new tournament</button> : <><h2>Add new tournament</h2><Toast message={error} /><form className="profile-panel event-form" onSubmit={submit}><div className="form-grid"><Field label="Tournament name" name="name" maxLength="200" required /><Field label="Venue" name="venue" maxLength="300" required /><Field label="Date and time (your local time)" name="startsAt" type="datetime-local" required /><Field label="Prize pool" name="prizePool" maxLength="100" placeholder="e.g. ₹50,000" /><Field label="Organizing associations names" name="associations" maxLength="500" required /><label className="field full-width"><span>Short description about tournament</span><textarea name="description" rows="4" maxLength="5000" /></label><Field label="Tournament brochure" name="brochure" type="file" accept="application/pdf,image/jpeg,image/png" /><Field label="Tournament images" name="images" type="file" accept="image/jpeg,image/png" multiple /></div><p className="muted">Brochure: PDF, PNG or JPEG, max 1.5 MB. Up to 3 PNG/JPEG images, max 750 KB each. Max 3 MB total.</p><button className="button button-primary" disabled={busy}>{busy ? 'Publishing…' : 'Add tournament'}<ArrowRight size={16} /></button></form></>}</main>;
}

export function About() { return <main className="content-page"><Heading eyebrow="Our community" title="About Gambit Guild"><p>A home for players, parents, Chief Arbitors, and organizers who share a love of chess.</p></Heading><section className="profile-panel about-panel"><h2>Make every move matter.</h2><p>Gambit Guild brings tournament information and the chess community together. Explore upcoming events, read tournament brochures, and prepare for your next challenge.</p><NavLink className="button button-primary" to="/tournaments">Explore tournaments <ArrowRight size={17} /></NavLink></section></main>; }

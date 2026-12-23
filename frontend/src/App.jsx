import { Navigate, NavLink, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, Check, ChevronDown, KeyRound, Mail, ShieldCheck, UserRound } from 'lucide-react';
import { useState } from 'react';
import AuthLayout from './components/AuthLayout';
import PasswordField from './components/PasswordField';
import ProtectedRoute from './components/ProtectedRoute';
import { useAuth } from './context/AuthContext';
import { api } from './services/api';
import {
  About,
  MyRegistrationDetails,
  MyRegistrations,
  OrganizerAdmin,
  OrganizerRegistrations,
  OrganizerRetentionPage,
  OrganizerTournamentEdit,
  OrganizerTournamentManagement,
  RegistrationResubmit,
  SiteLayout,
  TournamentDetails,
  TournamentRegistration,
  Tournaments
} from './pages/Tournaments';
import { PUBLIC_REGISTRATION_ROLES } from './constants/roles';
import { OfficialTournaments, Relationships } from './pages/Phase4';
import { NotificationsInbox, OfficialTournamentManagePage } from './pages/Phase5_6';
import { InlineAlert, PageHeader, StatusBadge } from './components/ui';

const roles = PUBLIC_REGISTRATION_ROLES;

function useForm(initial) {
  const [form, setForm] = useState(initial);
  const update = (e) => setForm((current) => ({ ...current, [e.target.name]: e.target.value }));
  return [form, update, setForm];
}

function Submit({ children, busy }) {
  return (
    <button className="btn btn-primary btn-lg" disabled={busy}>
      {busy ? 'Working…' : children} <ArrowRight size={16} />
    </button>
  );
}

function Home() {
  const { user } = useAuth();
  return (
    <div>
      <section className="home-hero">
        <div>
          <span className="eyebrow">Chess Tournament Administration</span>
          <h1>Make every move<br /><em>matter.</em></h1>
          <p>
            Gambit Guild brings tournament discovery, verified registrations, Parent–Child monitoring,
            round-wise individual scoring, and official standings together in one focused platform.
          </p>
          <div className="list-card-actions">
            <NavLink className="btn btn-primary btn-lg" to="/tournaments">
              Explore Tournaments <ArrowRight size={16} />
            </NavLink>
            {!user && (
              <NavLink className="btn btn-secondary btn-lg" to="/register">
                Create Account
              </NavLink>
            )}
          </div>
        </div>
        <div className="hero-board" aria-label="A stylized chess board">
          {Array.from({ length: 64 }, (_, i) => (
            <span key={i} className={(Math.floor(i / 8) + i) % 2 ? 'dark-square' : ''}>
              {[0, 7].includes(i) ? '♜' : i === 1 ? '♞' : i === 9 ? '♟' : i === 54 ? '♙' : i === 62 ? '♘' : [56, 63].includes(i) ? '♖' : i === 60 ? '♔' : ''}
            </span>
          ))}
        </div>
      </section>
      <footer className="home-footer">
        <span>EST. 2026 / KARNATAKA</span>
        <span>Quiet focus. Clear intent.</span>
      </footer>
    </div>
  );
}

function Login() {
  const [form, update] = useForm({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await login(form.email, form.password);
      const redirect = new URLSearchParams(window.location.search).get('redirect');
      if (redirect?.startsWith('/') && !redirect.startsWith('//')) {
        navigate(redirect);
      } else {
        const role = result?.user?.role;
        navigate(
          role === 'ORGANIZER' ? '/admin'
            : role === 'PARENT' ? '/relationships'
              : (role === 'ARBITER' || role === 'CHIEF_ARBITER') ? '/official/tournaments'
                : '/tournaments'
        );
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout eyebrow="Welcome back" title={<>The board is<br /><em>waiting.</em></>} description="Sign in to access your role dashboard, tournament registrations, and notifications.">
      <div className="auth-box">
        <span className="eyebrow">Member access</span>
        <h2>Log in</h2>
        <p>Enter your credentials to continue.</p>
        <InlineAlert tone="error" message={error} />
        <form className="form-stack" onSubmit={submit}>
          <label className="field"><span>Email address</span><input name="email" type="email" value={form.email} onChange={update} placeholder="you@example.com" autoComplete="email" required /></label>
          <PasswordField label="Password" name="password" value={form.password} onChange={update} autoComplete="current-password" />
          <div className="form-meta">
            <NavLink to="/forgot-password">Forgot password?</NavLink>
            <span>New here? <NavLink to="/register">Create account</NavLink></span>
          </div>
          <Submit busy={busy}>Log in</Submit>
        </form>
      </div>
    </AuthLayout>
  );
}

function Register() {
  const [form, update] = useForm({ name: '', email: '', password: '', confirmPassword: '', role: 'PLAYER' });
  const [error, setError] = useState('');
  const [fields, setFields] = useState({});
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/auth/register', form);
      navigate(`/verify-email?email=${encodeURIComponent(form.email)}`);
    } catch (err) {
      setError(err.message);
      setFields(err.fields || {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout eyebrow="Start with intention" title={<>Your next chapter<br /><em>begins here.</em></>} description="Create a verified Player or Parent account for Gambit Guild.">
      <div className="auth-box">
        <span className="eyebrow">New member</span>
        <h2>Create account</h2>
        <p>All fields are required.</p>
        <InlineAlert tone="error" message={error} />
        <form className="form-stack" onSubmit={submit}>
          <label className="field"><span>Name</span><input name="name" value={form.name} onChange={update} placeholder="Your full name" required />{fields.name && <small className="field-error">{fields.name}</small>}</label>
          <label className="field"><span>Email address</span><input name="email" type="email" value={form.email} onChange={update} placeholder="you@example.com" required />{fields.email && <small className="field-error">{fields.email}</small>}</label>
          <div className="form-grid">
            <PasswordField label="Password" name="password" value={form.password} onChange={update} autoComplete="new-password" error={fields.password} />
            <PasswordField label="Confirm password" name="confirmPassword" value={form.confirmPassword} onChange={update} autoComplete="new-password" error={fields.confirmPassword} />
          </div>
          <label className="field">
            <span>Account type</span>
            <span className="select-wrap">
              <select name="role" value={form.role} onChange={update}>
                {roles.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
              </select>
              <ChevronDown size={16} />
            </span>
          </label>
          <p className="helper-text">Organizer accounts are provisioned separately by Gambit Guild.</p>
          <Submit busy={busy}>Create account</Submit>
          <div className="form-meta"><span>Already registered? <NavLink to="/login">Log in</NavLink></span></div>
        </form>
      </div>
    </AuthLayout>
  );
}

function VerifyEmail() {
  const email = new URLSearchParams(window.location.search).get('email') || '';
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api.post('/auth/verify-email', { email, code });
      setMessage(result.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setError('');
    try {
      const result = await api.post('/auth/resend-verification', { email });
      setMessage(result.message);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <AuthLayout eyebrow="Email verification" title={<>Confirm your<br /><em>inbox.</em></>} description="Enter the six-digit verification code sent to your email address.">
      <div className="auth-box">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Mail size={20} color="var(--brand)" />
          <h2>Verify your email</h2>
        </div>
        <p>Code sent to <strong>{email}</strong>.</p>
        <InlineAlert tone="error" message={error} />
        <InlineAlert tone="success" message={message} />
        {message && message.includes('created') ? (
          <div className="form-stack">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--success)' }}>
              <Check size={20} /> <strong>Account ready</strong>
            </div>
            <NavLink className="btn btn-primary" to="/login">Continue to login <ArrowRight size={15} /></NavLink>
          </div>
        ) : (
          <form className="form-stack" onSubmit={submit}>
            <label className="field"><span>Verification code</span><input className="code-input" inputMode="numeric" maxLength="6" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="000000" required /></label>
            <Submit busy={busy}>Verify email</Submit>
            <button type="button" className="btn btn-quiet" onClick={resend}>Resend verification code</button>
          </form>
        )}
      </div>
    </AuthLayout>
  );
}

function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const result = await api.post('/auth/forgot-password', { email });
      setMessage(result.message);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <AuthLayout eyebrow="Password recovery" title={<>Regain your<br /><em>access.</em></>} description="Enter your registered email to receive a password reset link.">
      <div className="auth-box">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <KeyRound size={20} color="var(--brand)" />
          <h2>Forgot password?</h2>
        </div>
        <p>We never disclose whether an email is registered.</p>
        <InlineAlert tone="error" message={error} />
        <InlineAlert tone="success" message={message} />
        <form className="form-stack" onSubmit={submit}>
          <label className="field"><span>Registered email</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required /></label>
          <Submit>Send reset link</Submit>
        </form>
      </div>
    </AuthLayout>
  );
}

function ResetPassword() {
  const { token } = useParams();
  const [form, update] = useForm({ password: '', confirmPassword: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api.post('/auth/reset-password', { ...form, token });
      setMessage(result.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout eyebrow="Security" title={<>Choose a new<br /><em>password.</em></>} description="Create a strong password of at least eight characters.">
      <div className="auth-box">
        <h2>Reset password</h2>
        <p>Use at least eight characters.</p>
        <InlineAlert tone="error" message={error} />
        <InlineAlert tone="success" message={message} />
        {message ? (
          <NavLink className="btn btn-primary" to="/login">Log in <ArrowRight size={15} /></NavLink>
        ) : (
          <form className="form-stack" onSubmit={submit}>
            <PasswordField label="New password" name="password" value={form.password} onChange={update} autoComplete="new-password" />
            <PasswordField label="Confirm new password" name="confirmPassword" value={form.confirmPassword} onChange={update} autoComplete="new-password" />
            <Submit busy={busy}>Reset password</Submit>
          </form>
        )}
      </div>
    </AuthLayout>
  );
}

function Dashboard() {
  const { user, updateSession } = useAuth();
  const [form, update, setForm] = useForm({ currentPassword: '', password: '', confirmPassword: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [emailStep, setEmailStep] = useState({ pendingEmail: '', code: '' });
  const [emailForm, setEmailForm] = useState({ newEmail: '', currentPassword: '' });
  const [emailMsg, setEmailMsg] = useState('');
  const [emailError, setEmailError] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setMessage('');
    setError('');
    try {
      const result = await api.post('/auth/change-password', form);
      setMessage(result.message);
      setForm({ currentPassword: '', password: '', confirmPassword: '' });
    } catch (err) {
      setError(err.message);
    }
  };

  const requestEmailChange = async (e) => {
    e.preventDefault();
    setEmailBusy(true);
    setEmailError('');
    setEmailMsg('');
    try {
      const res = await api.post('/auth/change-email/request', emailForm);
      setEmailStep({ pendingEmail: res.pendingEmail || emailForm.newEmail, code: '' });
      setEmailMsg(res.message);
    } catch (err) {
      setEmailError(err.message);
    } finally {
      setEmailBusy(false);
    }
  };

  const confirmEmailChange = async (e) => {
    e.preventDefault();
    setEmailBusy(true);
    setEmailError('');
    setEmailMsg('');
    try {
      const res = await api.post('/auth/change-email/confirm', { code: emailStep.code });
      updateSession({ token: res.token, user: res.user });
      setEmailStep({ pendingEmail: '', code: '' });
      setEmailForm({ newEmail: '', currentPassword: '' });
      setEmailMsg(res.message);
    } catch (err) {
      setEmailError(err.message);
    } finally {
      setEmailBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Account settings"
        title={`Hello, ${user.name}`}
        subtitle="Review your account profile and manage your email and password security."
        actions={<StatusBadge tone="success">{user.role.replaceAll('_', ' ')}</StatusBadge>}
      />

      <div className="form-grid">
        <section className="panel">
          <div className="panel-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <UserRound size={18} color="var(--brand)" />
              <h2>Profile &amp; Email</h2>
            </div>
          </div>
          <dl className="facts-grid">
            <div><dt>Name</dt><dd>{user.name}</dd></div>
            <div><dt>Email</dt><dd>{user.email}</dd></div>
            <div><dt>Account role</dt><dd>{user.role.replaceAll('_', ' ')}</dd></div>
            <div><dt>Email status</dt><dd>{user.emailVerified ? 'Verified' : 'Unverified'}</dd></div>
          </dl>

          <hr style={{ margin: '18px 0', borderColor: 'var(--border)' }} />
          <h3 style={{ marginBottom: 6 }}>Change Email Address</h3>
          <p className="muted" style={{ marginBottom: 12 }}>
            {user.role === 'PLAYER'
              ? 'Changing your email requires verification and pauses active Parent–Child links until re-approved.'
              : 'Verify the new address with a 6-digit code sent to your new inbox.'}
          </p>
          <InlineAlert tone="error" message={emailError} onDismiss={() => setEmailError('')} />
          <InlineAlert tone="success" message={emailMsg} onDismiss={() => setEmailMsg('')} />
          {emailStep.pendingEmail ? (
            <form className="form-stack" onSubmit={confirmEmailChange}>
              <p className="helper-text">Verification code sent to <strong>{emailStep.pendingEmail}</strong>.</p>
              <label className="field">
                <span>Verification code *</span>
                <input
                  className="code-input"
                  inputMode="numeric"
                  maxLength="6"
                  value={emailStep.code}
                  onChange={(e) => setEmailStep((curr) => ({ ...curr, code: e.target.value.replace(/\D/g, '') }))}
                  placeholder="000000"
                  required
                />
              </label>
              <div className="list-card-actions">
                <button className="btn btn-primary" disabled={emailBusy}>
                  {emailBusy ? 'Verifying…' : 'Confirm Email Change'}
                </button>
                <button
                  type="button"
                  className="btn btn-quiet"
                  disabled={emailBusy}
                  onClick={() => { setEmailStep({ pendingEmail: '', code: '' }); setEmailError(''); }}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <form className="form-stack" onSubmit={requestEmailChange}>
              <label className="field">
                <span>New email address *</span>
                <input
                  type="email"
                  value={emailForm.newEmail}
                  onChange={(e) => setEmailForm((curr) => ({ ...curr, newEmail: e.target.value }))}
                  placeholder="new-email@example.com"
                  required
                />
              </label>
              <PasswordField
                label="Current password"
                name="emailCurrentPassword"
                value={emailForm.currentPassword}
                onChange={(e) => setEmailForm((curr) => ({ ...curr, currentPassword: e.target.value }))}
                autoComplete="current-password"
              />
              <div>
                <button className="btn btn-secondary" disabled={emailBusy}>
                  {emailBusy ? 'Sending…' : 'Send Verification Code'}
                </button>
              </div>
            </form>
          )}
        </section>

        <section className="panel">
          <div className="panel-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <ShieldCheck size={18} color="var(--brand)" />
              <h2>Security</h2>
            </div>
          </div>
          <InlineAlert tone="error" message={error} onDismiss={() => setError('')} />
          <InlineAlert tone="success" message={message} onDismiss={() => setMessage('')} />
          <form className="form-stack" onSubmit={submit}>
            <PasswordField label="Current password" name="currentPassword" value={form.currentPassword} onChange={update} autoComplete="current-password" />
            <PasswordField label="New password" name="password" value={form.password} onChange={update} autoComplete="new-password" />
            <PasswordField label="Confirm new password" name="confirmPassword" value={form.confirmPassword} onChange={update} autoComplete="new-password" />
            <div><button className="btn btn-primary">Change Password</button></div>
          </form>
        </section>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<SiteLayout />}>
        <Route path="/" element={<Home />} />
        <Route path="/tournaments" element={<Tournaments />} />
        <Route path="/tournaments/:id" element={<TournamentDetails />} />
        <Route path="/about" element={<About />} />
        <Route element={<ProtectedRoute />}>
          <Route path="/settings" element={<Dashboard />} />
          <Route path="/tournaments/:id/register" element={<TournamentRegistration />} />
          <Route path="/admin" element={<OrganizerAdmin />} />
          <Route path="/admin/retention" element={<OrganizerRetentionPage />} />
          <Route path="/admin/tournaments/:id/edit" element={<OrganizerTournamentEdit />} />
          <Route path="/admin/tournaments/:id/manage" element={<OrganizerTournamentManagement />} />
          <Route path="/my-registrations" element={<MyRegistrations />} />
          <Route path="/my-registrations/:id" element={<MyRegistrationDetails />} />
          <Route path="/my-registrations/:id/resubmit" element={<RegistrationResubmit />} />
          <Route path="/admin/registrations" element={<OrganizerRegistrations />} />
          <Route path="/relationships" element={<Relationships />} />
          <Route path="/official/tournaments" element={<OfficialTournaments />} />
          <Route path="/official/tournaments/:id/manage" element={<OfficialTournamentManagePage />} />
          <Route path="/notifications" element={<NotificationsInbox />} />
        </Route>
      </Route>
      <Route path="/dashboard" element={<Navigate to="/" replace />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password/:token" element={<ResetPassword />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

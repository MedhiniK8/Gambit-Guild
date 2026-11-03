import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import nodemailer from 'nodemailer';
import { loadDatabaseCa } from './databaseCa.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const app = express();
const port = Number(env.PORT || 4000);
const allowedRoles = new Set(['PLAYER', 'PARENT', 'CHIEF_ARBITOR']);
let pool;
let databaseReady;

app.use(cors({ origin: env.CLIENT_URL || 'http://localhost:5173' }));
app.use(express.json({ limit: '5mb' }));
app.use((req, res, next) => Promise.resolve(databaseReady).then(() => next()).catch(next));

const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const cleanEmail = (value) => String(value || '').trim().toLowerCase();
const hashToken = (value) => crypto.createHash('sha256').update(value).digest('hex');
const newToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');
const expiry = (minutes) => new Date(Date.now() + minutes * 60 * 1000);
const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const passwordError = (password) => password.length < 8 ? 'Password must be at least 8 characters.' : null;
const publicUser = (user) => ({ id: user.id, name: user.name, email: user.email, role: user.role, emailVerified: Boolean(user.email_verified_at) });

async function sendMail({ to, subject, text, html }) {
  if (!env.EMAIL_HOST || !env.EMAIL_USER || !env.EMAIL_PASSWORD) {
    console.warn(`[mail unavailable] ${subject} -> ${to}`);
    return;
  }
  const transporter = nodemailer.createTransport({ host: env.EMAIL_HOST, port: Number(env.EMAIL_PORT || 587), secure: env.EMAIL_SECURE === 'true', auth: { user: env.EMAIL_USER, pass: env.EMAIL_PASSWORD } });
  await transporter.sendMail({ from: env.EMAIL_FROM || env.EMAIL_USER, to, subject, text, html });
}

function signUser(user) { return jwt.sign({ sub: user.id }, env.JWT_SECRET, { expiresIn: '7d' }); }

async function auth(req, res, next) {
  const value = req.headers.authorization || '';
  const token = value.startsWith('Bearer ') ? value.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required.' });
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    const [rows] = await pool.query('SELECT id, name, email, role, email_verified_at FROM users WHERE id = ?', [payload.sub]);
    if (!rows[0]) return res.status(401).json({ error: 'Authentication required.' });
    req.user = rows[0];
    next();
  } catch { return res.status(401).json({ error: 'Authentication required.' }); }
}

function adminOnly(req, res, next) {
  if (req.user?.role !== 'ADMIN') return res.status(403).json({ error: 'Administrator access required.' });
  next();
}

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = cleanEmail(req.body.email);
  const password = String(req.body.password || '');
  const confirmPassword = String(req.body.confirmPassword || '');
  const role = String(req.body.role || 'PLAYER').toUpperCase();
  const errors = {};
  if (name.length < 2 || name.length > 100) errors.name = 'Name must be between 2 and 100 characters.';
  if (!isValidEmail(email)) errors.email = 'Enter a valid email address.';
  if (!allowedRoles.has(role)) errors.role = 'Choose a valid account type.';
  const pwError = passwordError(password);
  if (pwError) errors.password = pwError;
  if (password !== confirmPassword) errors.confirmPassword = 'Passwords do not match.';
  if (Object.keys(errors).length) return res.status(400).json({ error: 'Please correct the highlighted fields.', fields: errors });
  const [existing] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
  if (existing[0]) return res.status(409).json({ error: 'Email already registered.' });
  const code = String(crypto.randomInt(100000, 1000000));
  const passwordHash = await bcrypt.hash(password, 12);
  await pool.query(`INSERT INTO pending_registrations (name, email, password_hash, role, verification_code_hash, verification_expires_at, last_code_sent_at)
    VALUES (?, ?, ?, ?, ?, ?, NOW()) ON DUPLICATE KEY UPDATE name=VALUES(name), password_hash=VALUES(password_hash), role=VALUES(role), verification_code_hash=VALUES(verification_code_hash), verification_expires_at=VALUES(verification_expires_at), verification_attempts=0, last_code_sent_at=NOW()`, [name, email, passwordHash, role, hashToken(code), expiry(15)]);
  await sendMail({ to: email, subject: 'Your Gambit Guild verification code', text: `Your verification code is ${code}. It expires in 15 minutes.`, html: `<p>Your Gambit Guild verification code is <strong>${code}</strong>.</p><p>It expires in 15 minutes.</p>` });
  res.status(202).json({ message: 'Verification code sent.', email });
}));

app.post('/api/auth/verify-email', asyncRoute(async (req, res) => {
  const email = cleanEmail(req.body.email); const code = String(req.body.code || '').trim();
  const [rows] = await pool.query('SELECT * FROM pending_registrations WHERE email = ?', [email]); const pending = rows[0];
  if (!pending || pending.verification_attempts >= 5 || new Date(pending.verification_expires_at) < new Date() || hashToken(code) !== pending.verification_code_hash) {
    if (pending) await pool.query('UPDATE pending_registrations SET verification_attempts = verification_attempts + 1 WHERE id = ?', [pending.id]);
    return res.status(400).json({ error: 'Invalid or expired verification code.' });
  }
  const connection = await pool.getConnection();
  try { await connection.beginTransaction(); await connection.query('INSERT INTO users (name, email, password_hash, role, email_verified_at) VALUES (?, ?, ?, ?, NOW())', [pending.name, pending.email, pending.password_hash, pending.role]); await connection.query('DELETE FROM pending_registrations WHERE id = ?', [pending.id]); await connection.commit(); } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
  res.json({ message: 'Email verified successfully. Account created.' });
}));

app.post('/api/auth/resend-verification', asyncRoute(async (req, res) => {
  const email = cleanEmail(req.body.email); const [rows] = await pool.query('SELECT * FROM pending_registrations WHERE email = ?', [email]); const pending = rows[0];
  if (!pending) return res.status(202).json({ message: 'If a pending registration exists, a new code has been sent.' });
  if (Date.now() - new Date(pending.last_code_sent_at).getTime() < 60 * 1000) return res.status(429).json({ error: 'Please wait a minute before requesting another code.' });
  const code = String(crypto.randomInt(100000, 1000000)); await pool.query('UPDATE pending_registrations SET verification_code_hash=?, verification_expires_at=?, verification_attempts=0, last_code_sent_at=NOW() WHERE id=?', [hashToken(code), expiry(15), pending.id]);
  await sendMail({ to: email, subject: 'Your new Gambit Guild verification code', text: `Your verification code is ${code}. It expires in 15 minutes.` }); res.json({ message: 'A new verification code has been sent.' });
}));

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const email = cleanEmail(req.body.email); const password = String(req.body.password || '');
  const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]); const user = rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: 'Invalid email or password.' });
  res.json({ token: signUser(user), user: publicUser(user) });
}));

app.post('/api/auth/forgot-password', asyncRoute(async (req, res) => {
  const email = cleanEmail(req.body.email); const generic = 'If an account exists for this email, a password reset link has been sent.';
  const [rows] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
  if (rows[0]) { const token = newToken(); await pool.query('UPDATE password_reset_tokens SET used_at=NOW() WHERE user_id=? AND used_at IS NULL', [rows[0].id]); await pool.query('INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)', [rows[0].id, hashToken(token), expiry(30)]); const link = `${env.CLIENT_URL || 'http://localhost:5173'}/reset-password/${token}`; await sendMail({ to: email, subject: 'Reset your Gambit Guild password', text: `Reset your password here: ${link}`, html: `<p>Reset your password within 30 minutes:</p><p><a href="${link}">Reset password</a></p>` }); }
  res.json({ message: generic });
}));

app.post('/api/auth/reset-password', asyncRoute(async (req, res) => {
  const token = String(req.body.token || ''); const password = String(req.body.password || ''); const confirmPassword = String(req.body.confirmPassword || ''); const pwError = passwordError(password);
  if (pwError || password !== confirmPassword) return res.status(400).json({ error: pwError || 'Passwords do not match.' });
  const [rows] = await pool.query('SELECT * FROM password_reset_tokens WHERE token_hash=? AND used_at IS NULL AND expires_at > NOW()', [hashToken(token)]); const reset = rows[0]; if (!reset) return res.status(400).json({ error: 'Reset link is invalid or has expired.' });
  const passwordHash = await bcrypt.hash(password, 12); await pool.query('UPDATE users SET password_hash=?, updated_at=NOW() WHERE id=?', [passwordHash, reset.user_id]); await pool.query('UPDATE password_reset_tokens SET used_at=NOW() WHERE id=?', [reset.id]); res.json({ message: 'Password reset successfully.' });
}));

app.post('/api/auth/change-password', auth, asyncRoute(async (req, res) => {
  const currentPassword = String(req.body.currentPassword || ''); const password = String(req.body.password || ''); const confirmPassword = String(req.body.confirmPassword || ''); const [rows] = await pool.query('SELECT password_hash FROM users WHERE id=?', [req.user.id]);
  if (!(await bcrypt.compare(currentPassword, rows[0].password_hash))) return res.status(400).json({ error: 'Current password is incorrect.' }); const pwError = passwordError(password); if (pwError || password !== confirmPassword) return res.status(400).json({ error: pwError || 'Passwords do not match.' });
  await pool.query('UPDATE users SET password_hash=?, updated_at=NOW() WHERE id=?', [await bcrypt.hash(password, 12), req.user.id]); res.json({ message: 'Password updated successfully.' });
}));

app.get('/api/user/profile', auth, (req, res) => res.json({ user: publicUser(req.user) }));

function organizerOnly(req, res, next) {
  if (req.user?.role !== 'ORGANIZER') return res.status(403).json({ error: 'Organizer access required.' });
  next();
}

const tournamentSelect = `SELECT t.*, (t.starts_at >= UTC_TIMESTAMP()) AS upcoming FROM tournaments t`;
const publicTournament = (row) => ({ id: row.id, name: row.name, venue: row.venue,
  startsAt: `${row.starts_at.replace(' ', 'T')}Z`, prizePool: row.prize_pool,
  associations: row.associations, description: row.description, upcoming: Boolean(row.upcoming) });

app.get('/api/tournaments', asyncRoute(async (req, res) => {
  const filter = req.query.status;
  if (filter && !['upcoming', 'past', 'all'].includes(filter)) return res.status(400).json({ error: 'Invalid tournament filter.' });
  const where = filter === 'upcoming' ? ' WHERE t.starts_at >= UTC_TIMESTAMP()' : filter === 'past' ? ' WHERE t.starts_at < UTC_TIMESTAMP()' : '';
  const [rows] = await pool.query(`${tournamentSelect}${where} ORDER BY t.starts_at ${filter === 'past' ? 'DESC' : 'ASC'}`);
  res.json({ tournaments: rows.map(publicTournament) });
}));

app.get('/api/tournaments/:id', asyncRoute(async (req, res) => {
  const [rows] = await pool.query(`${tournamentSelect} WHERE t.id = ?`, [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Tournament not found.' });
  const [assets] = await pool.query('SELECT id, kind, name, mime_type FROM tournament_assets WHERE tournament_id = ? ORDER BY id', [rows[0].id]);
  res.json({ tournament: { ...publicTournament(rows[0]), assets: assets.map((asset) => ({ id: asset.id, kind: asset.kind, name: asset.name, mimeType: asset.mime_type, url: `/api/tournament-assets/${asset.id}` })) } });
}));

app.get('/api/tournament-assets/:id', asyncRoute(async (req, res) => {
  const [rows] = await pool.query('SELECT mime_type, content FROM tournament_assets WHERE id = ?', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Attachment not found.' });
  res.set('X-Content-Type-Options', 'nosniff').type(rows[0].mime_type).send(rows[0].content);
}));

app.post('/api/tournaments', auth, organizerOnly, asyncRoute(async (req, res) => {
  const text = (key) => typeof req.body[key] === 'string' ? req.body[key].trim() : '';
  const name = text('name'), venue = text('venue'), associations = text('associations');
  const description = text('description'), prizePool = text('prizePool');
  const startsAt = new Date(text('startsAt'));
  if (!name || name.length > 200 || !venue || venue.length > 300 || !associations || associations.length > 500 || description.length > 5000 || prizePool.length > 100 || !Number.isFinite(startsAt.getTime()) || startsAt.getUTCFullYear() < 1900 || startsAt.getUTCFullYear() > 2100) {
    return res.status(400).json({ error: 'Enter a tournament name, venue, valid date and time, and organizing associations within the field limits.' });
  }
  const attachments = req.body.attachments ?? [];
  if (!Array.isArray(attachments) || attachments.length > 4 || attachments.filter((file) => file?.kind === 'BROCHURE').length > 1 || attachments.filter((file) => file?.kind === 'IMAGE').length > 3) return res.status(400).json({ error: 'Attach one brochure and up to three images.' });
  let total = 0;
  const files = [];
  for (const file of attachments) {
    if (!file || !['BROCHURE', 'IMAGE'].includes(file.kind) || typeof file.name !== 'string' || !file.name.trim() || file.name.length > 200 || typeof file.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(file.data)) return res.status(400).json({ error: 'Invalid attachment.' });
    const content = Buffer.from(file.data, 'base64');
    const pdf = content.subarray(0, 5).toString() === '%PDF-';
    const png = content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const jpeg = content[0] === 255 && content[1] === 216 && content[2] === 255;
    const validType = file.mimeType === 'application/pdf' && pdf || file.mimeType === 'image/png' && png || file.mimeType === 'image/jpeg' && jpeg;
    total += content.length;
    if (!validType || file.kind === 'IMAGE' && pdf || !content.length || content.length > (file.kind === 'BROCHURE' ? 1500000 : 750000) || total > 3000000) return res.status(400).json({ error: 'Use PDF, PNG or JPEG brochures (max 1.5 MB), PNG/JPEG images (max 750 KB each), and max 3 MB total.' });
    files.push({ ...file, content });
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.query('INSERT INTO tournaments (name, venue, starts_at, prize_pool, associations, description, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [name, venue, startsAt.toISOString().slice(0, 19).replace('T', ' '), prizePool, associations, description, req.user.id]);
    for (const file of files) await connection.query('INSERT INTO tournament_assets (tournament_id, kind, name, mime_type, content) VALUES (?, ?, ?, ?, ?)', [result.insertId, file.kind, file.name, file.mimeType, file.content]);
    await connection.commit();
    res.status(201).json({ id: result.insertId, message: 'Tournament added.' });
  } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
}));

app.post('/api/admin/invite', auth, adminOnly, asyncRoute(async (req, res) => {
  const email = cleanEmail(req.body.email); if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const [target] = await pool.query('SELECT id FROM users WHERE email=?', [email]); if (!target[0]) return res.status(404).json({ error: 'That email must belong to a verified account.' }); if (email === req.user.email) return res.status(400).json({ error: 'You already have administrator access.' });
  const token = newToken(); await pool.query('UPDATE admin_invitations SET accepted_at=NOW() WHERE invited_email=? AND accepted_at IS NULL', [email]); await pool.query('INSERT INTO admin_invitations (invited_email, invited_by, token_hash, expires_at) VALUES (?, ?, ?, ?)', [email, req.user.id, hashToken(token), expiry(72)]);
  const link = `${env.CLIENT_URL || 'http://localhost:5173'}/admin-invite/${token}`; await sendMail({ to: email, subject: 'You are invited to administer Gambit Guild', text: `You have been invited to become an administrator of Gambit Guild. Accept here: ${link}`, html: `<p>You have been invited to become an administrator of Gambit Guild.</p><p><a href="${link}">Accept admin invitation</a></p>` }); res.json({ message: 'Invitation sent.' });
}));

app.post('/api/admin/accept-invite', auth, asyncRoute(async (req, res) => {
  const token = String(req.body.token || ''); const [rows] = await pool.query('SELECT * FROM admin_invitations WHERE token_hash=? AND accepted_at IS NULL AND expires_at > NOW()', [hashToken(token)]); const invite = rows[0];
  if (!invite || invite.invited_email !== req.user.email) return res.status(400).json({ error: 'This invitation is invalid, expired, or belongs to another account.' });
  await pool.query('UPDATE users SET role="ADMIN", updated_at=NOW() WHERE id=?', [req.user.id]); await pool.query('UPDATE admin_invitations SET accepted_at=NOW() WHERE id=?', [invite.id]); res.json({ message: 'Admin access granted.' });
}));

app.use((error, req, res, next) => { console.error(error); res.status(error.status === 413 ? 413 : 500).json({ error: error.status === 413 ? 'Attachments are too large. Maximum total file size is 3 MB.' : 'Something went wrong. Please try again.' }); });

async function initializeDatabase() {
  if (!env.JWT_SECRET) throw new Error('JWT_SECRET is required. Copy backend/.env.example to backend/.env first.');
  if (!env.DB_HOST || !env.DB_USER || !env.DB_NAME) throw new Error('DB_HOST, DB_USER, and DB_NAME are required. Copy backend/.env.example to backend/.env first.');

const connectionOptions = {
  host: env.DB_HOST,
  port: Number(env.DB_PORT || 3306),
  user: env.DB_USER,
  password: env.DB_PASSWORD || '',
  ...(env.DB_SSL === 'true'
    ? {
        ssl: {
          ca: loadDatabaseCa({
            envValue: env.DB_CA_CERT,
            localPath: path.join(__dirname, '..', 'certs', 'ca.pem')
          }),
          rejectUnauthorized: true
        }
      }
    : {})
};

  const databaseName = env.DB_NAME.replace(/[^a-zA-Z0-9_$]/g, '');
  if (env.DB_CREATE_DATABASE !== 'false') {
    const bootstrap = await mysql.createConnection(connectionOptions);
    await bootstrap.query(`CREATE DATABASE IF NOT EXISTS \`${databaseName}\``);
    await bootstrap.end();
  }
  pool = mysql.createPool({ ...connectionOptions, database: databaseName, waitForConnections: true, connectionLimit: 10, dateStrings: true });
  const schema = await fs.readFile(path.join(__dirname, '..', 'schema.sql'), 'utf8');
  for (const statement of schema.split(';').map((part) => part.trim()).filter(Boolean)) await pool.query(statement);
  // Expand first so existing Arbitor accounts and pending registrations can be migrated safely.
  for (const table of ['users', 'pending_registrations']) {
    const [columns] = await pool.query(`SHOW COLUMNS FROM ${table} LIKE 'role'`);
    if (columns[0].Type.includes("'CHIEF_ARBITOR'") && !columns[0].Type.includes("'ARBITOR'") && (table !== 'users' || columns[0].Type.includes("'ORGANIZER'"))) continue;
    const extra = table === 'users' ? ", 'ORGANIZER', 'ADMIN'" : '';
    await pool.query(`ALTER TABLE ${table} MODIFY role ENUM('PLAYER', 'PARENT', 'ARBITOR', 'CHIEF_ARBITOR'${extra}) NOT NULL DEFAULT 'PLAYER'`);
    await pool.query(`UPDATE ${table} SET role = 'CHIEF_ARBITOR' WHERE role = 'ARBITOR'`);
    await pool.query(`ALTER TABLE ${table} MODIFY role ENUM('PLAYER', 'PARENT', 'CHIEF_ARBITOR'${extra}) NOT NULL DEFAULT 'PLAYER'`);
  }
  const organizerEmail = 'organizer.gambitguild@gmail.com';
  const [organizers] = await pool.query('SELECT id FROM users WHERE email = ?', [organizerEmail]);
  if (!organizers.length) {
    await pool.query('INSERT INTO users (name, email, password_hash, role, email_verified_at) VALUES (?, ?, ?, ?, NOW())', ['Gambit Guild Organizer', organizerEmail, await bcrypt.hash(env.ORGANIZER_SEED_PASSWORD || 'organizer@1234', 12), 'ORGANIZER']);
  } else {
    await pool.query("UPDATE users SET role = 'ORGANIZER', email_verified_at = COALESCE(email_verified_at, NOW()) WHERE email = ?", [organizerEmail]);
  }
  await pool.query('DELETE FROM pending_registrations WHERE email = ?', [organizerEmail]);
}

databaseReady = initializeDatabase();
databaseReady.then(() => {
  if (!env.VERCEL) app.listen(port, () => console.log(`Gambit Guild API listening on http://localhost:${port}`));
}).catch((error) => {
  console.error('Could not initialize database:', error.message);
  if (!env.VERCEL) process.exit(1);
});

export default app;

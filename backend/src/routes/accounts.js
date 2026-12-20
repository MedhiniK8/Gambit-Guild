import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';

const allowedRoles = new Set(['PLAYER', 'PARENT', 'CHIEF_ARBITOR']);
const cleanEmail = (value) => String(value || '').trim().toLowerCase();
const hashToken = (value) => crypto.createHash('sha256').update(value).digest('hex');
const newToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');
const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const passwordError = (password) => password.length < 8 ? 'Password must be at least 8 characters.' : null;
const publicUser = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  emailVerified: Boolean(user.email_verified_at)
});

export function createAuthMiddleware({ accounts, jwtSecret }) {
  return async function auth(req, res, next) {
    const value = req.headers.authorization || '';
    const token = value.startsWith('Bearer ') ? value.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Authentication required.' });
    try {
      const payload = jwt.verify(token, jwtSecret);
      if (!Number.isSafeInteger(payload.sub) || payload.sub <= 0) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      const user = await accounts.findUserById(payload.sub);
      if (!user) return res.status(401).json({ error: 'Authentication required.' });
      req.user = {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        email_verified_at: user.emailVerifiedAt
      };
      next();
    } catch {
      return res.status(401).json({ error: 'Authentication required.' });
    }
  };
}

export function createAccountRouter({
  accounts,
  jwtSecret,
  sendMail,
  clientUrl = 'http://localhost:5173',
  passwords = bcrypt,
  now = () => new Date()
}) {
  const router = express.Router();
  const auth = createAuthMiddleware({ accounts, jwtSecret });
  const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
  const expiry = (minutes) => new Date(now().getTime() + minutes * 60 * 1000);
  const signUser = (user) => jwt.sign({ sub: user._id }, jwtSecret, { expiresIn: '7d' });

  router.post('/auth/register', asyncRoute(async (req, res) => {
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
    if (await accounts.findUserByEmail(email)) return res.status(409).json({ error: 'Email already registered.' });

    const code = String(crypto.randomInt(100000, 1000000));
    const passwordHash = await passwords.hash(password, 12);
    const timestamp = now();
    await accounts.upsertPendingRegistration({
      name,
      email,
      passwordHash,
      role,
      verificationCodeHash: hashToken(code),
      verificationExpiresAt: new Date(timestamp.getTime() + 15 * 60 * 1000),
      lastCodeSentAt: timestamp,
      createdAt: timestamp
    });
    await sendMail({
      to: email,
      subject: 'Your Gambit Guild verification code',
      text: `Your verification code is ${code}. It expires in 15 minutes.`,
      html: `<p>Your Gambit Guild verification code is <strong>${code}</strong>.</p><p>It expires in 15 minutes.</p>`
    });
    res.status(202).json({ message: 'Verification code sent.', email });
  }));

  router.post('/auth/verify-email', asyncRoute(async (req, res) => {
    const email = cleanEmail(req.body.email);
    const code = String(req.body.code || '').trim();
    const pending = await accounts.findPendingRegistration(email);
    if (
      !pending ||
      pending.verificationAttempts >= 5 ||
      pending.verificationExpiresAt < now() ||
      hashToken(code) !== pending.verificationCodeHash
    ) {
      if (pending) await accounts.incrementVerificationAttempts(pending._id);
      return res.status(400).json({ error: 'Invalid or expired verification code.' });
    }
    let verified;
    try {
      verified = await accounts.createVerifiedUser(pending, hashToken(code));
    } catch (error) {
      if (error?.code === 'DUPLICATE_EMAIL') {
        return res.status(409).json({ error: 'Email already registered.' });
      }
      throw error;
    }
    if (!verified) return res.status(400).json({ error: 'Invalid or expired verification code.' });
    res.json({ message: 'Email verified successfully. Account created.' });
  }));

  router.post('/auth/resend-verification', asyncRoute(async (req, res) => {
    const email = cleanEmail(req.body.email);
    const pending = await accounts.findPendingRegistration(email);
    if (!pending) {
      return res.status(202).json({ message: 'If a pending registration exists, a new code has been sent.' });
    }
    if (now().getTime() - pending.lastCodeSentAt.getTime() < 60 * 1000) {
      return res.status(429).json({ error: 'Please wait a minute before requesting another code.' });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const timestamp = now();
    await accounts.updatePendingVerification(pending._id, {
      verificationCodeHash: hashToken(code),
      verificationExpiresAt: new Date(timestamp.getTime() + 15 * 60 * 1000),
      lastCodeSentAt: timestamp
    });
    await sendMail({
      to: email,
      subject: 'Your new Gambit Guild verification code',
      text: `Your verification code is ${code}. It expires in 15 minutes.`
    });
    res.json({ message: 'A new verification code has been sent.' });
  }));

  router.post('/auth/login', asyncRoute(async (req, res) => {
    const email = cleanEmail(req.body.email);
    const password = String(req.body.password || '');
    const user = await accounts.findUserByEmail(email);
    if (!user || !(await passwords.compare(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const account = {
      id: user._id,
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      email_verified_at: user.emailVerifiedAt
    };
    res.json({ token: signUser(account), user: publicUser(account) });
  }));

  router.post('/auth/forgot-password', asyncRoute(async (req, res) => {
    const email = cleanEmail(req.body.email);
    const generic = 'If an account exists for this email, a password reset link has been sent.';
    const token = newToken();
    const expiresAt = expiry(30);
    const user = await accounts.issuePasswordReset(email, hashToken(token), expiresAt);
    if (user) {
      const link = `${clientUrl}/reset-password/${token}`;
      await sendMail({
        to: email,
        subject: 'Reset your Gambit Guild password',
        text: `Reset your password here: ${link}`,
        html: `<p>Reset your password within 30 minutes:</p><p><a href="${link}">Reset password</a></p>`
      });
    }
    res.json({ message: generic });
  }));

  router.post('/auth/reset-password', asyncRoute(async (req, res) => {
    const token = String(req.body.token || '');
    const password = String(req.body.password || '');
    const confirmPassword = String(req.body.confirmPassword || '');
    const pwError = passwordError(password);
    if (pwError || password !== confirmPassword) {
      return res.status(400).json({ error: pwError || 'Passwords do not match.' });
    }

    const tokenHash = hashToken(token);
    if (!(await accounts.isPasswordResetValid(tokenHash))) {
      return res.status(400).json({ error: 'Reset link is invalid or has expired.' });
    }
    const passwordHash = await passwords.hash(password, 12);
    const reset = await accounts.consumePasswordReset(tokenHash, passwordHash);
    if (!reset) return res.status(400).json({ error: 'Reset link is invalid or has expired.' });
    res.json({ message: 'Password reset successfully.' });
  }));

  router.post('/auth/change-password', auth, asyncRoute(async (req, res) => {
    const currentPassword = String(req.body.currentPassword || '');
    const password = String(req.body.password || '');
    const confirmPassword = String(req.body.confirmPassword || '');
    const passwordHash = await accounts.findUserPasswordHash(req.user.id);
    if (!passwordHash || !(await passwords.compare(currentPassword, passwordHash))) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    const pwError = passwordError(password);
    if (pwError || password !== confirmPassword) {
      return res.status(400).json({ error: pwError || 'Passwords do not match.' });
    }
    await accounts.updateUserPassword(req.user.id, await passwords.hash(password, 12));
    res.json({ message: 'Password updated successfully.' });
  }));

  router.get('/user/profile', auth, (req, res) => res.json({ user: publicUser(req.user) }));

  router.post('/admin/invite', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Administrator access required.' });
    const email = cleanEmail(req.body.email);
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (!(await accounts.findUserByEmail(email))) {
      return res.status(404).json({ error: 'That email must belong to a verified account.' });
    }
    if (email === req.user.email) return res.status(400).json({ error: 'You already have administrator access.' });

    const token = newToken();
    await accounts.createInvitation({
      invitedEmail: email,
      invitedBy: req.user.id,
      tokenHash: hashToken(token),
      expiresAt: expiry(72)
    });
    const link = `${clientUrl}/admin-invite/${token}`;
    await sendMail({
      to: email,
      subject: 'You are invited to administer Gambit Guild',
      text: `You have been invited to become an administrator of Gambit Guild. Accept here: ${link}`,
      html: `<p>You have been invited to become an administrator of Gambit Guild.</p><p><a href="${link}">Accept admin invitation</a></p>`
    });
    res.json({ message: 'Invitation sent.' });
  }));

  router.post('/admin/accept-invite', auth, asyncRoute(async (req, res) => {
    const token = String(req.body.token || '');
    const accepted = await accounts.acceptInvitation(hashToken(token), req.user.email, req.user.id);
    if (!accepted) {
      return res.status(400).json({ error: 'This invitation is invalid, expired, or belongs to another account.' });
    }
    res.json({ message: 'Admin access granted.' });
  }));

  return router;
}

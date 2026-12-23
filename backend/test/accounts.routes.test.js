import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import test from 'node:test';
import { createAccountRouter } from '../src/routes/accounts.js';

const jwtSecret = 'test-only-account-routes-secret';
const currentTime = new Date('2026-03-04T05:06:07.000Z');
const hashToken = (value) => crypto.createHash('sha256').update(value).digest('hex');

function createAccounts() {
  const state = {
    users: [],
    pending: [],
    resetTokens: [],
    invitations: [],
    attempts: 0,
    pendingWrites: 0,
    nextUserId: 50
  };
  const accounts = {
    async findUserByEmail(email) {
      return state.users.find((user) => user.email === email) || null;
    },
    async findUserById(id) {
      return state.users.find((user) => user._id === id) || null;
    },
    async upsertPendingRegistration(registration) {
      state.pendingWrites += 1;
      const current = state.pending.find((item) => item.email === registration.email);
      if (current) Object.assign(current, registration);
      else state.pending.push({ ...registration, _id: 20 });
    },
    async findPendingRegistration(email) {
      return state.pending.find((item) => item.email === email) || null;
    },
    async incrementVerificationAttempts(id) {
      const pending = state.pending.find((item) => item._id === id);
      if (pending) {
        pending.verificationAttempts += 1;
        state.attempts += 1;
      }
    },
    async updatePendingVerification(id, verification) {
      const pending = state.pending.find((item) => item._id === id);
      if (pending) Object.assign(pending, verification, { verificationAttempts: 0 });
    },
    async createVerifiedUser(pending, submittedCodeHash) {
      if (pending.verificationCodeHash !== submittedCodeHash) return false;
      if (state.users.some((user) => user.email === pending.email)) {
        const error = new Error('Email already registered.');
        error.code = 'DUPLICATE_EMAIL';
        throw error;
      }
      const user = {
        _id: state.nextUserId++,
        name: pending.name,
        email: pending.email,
        passwordHash: pending.passwordHash,
        role: pending.role,
        tokenVersion: 0,
        emailVerifiedAt: currentTime
      };
      state.users.push(user);
      state.pending = state.pending.filter((item) => item._id !== pending._id);
      return true;
    },
    async findUserPasswordHash(id) {
      return state.users.find((user) => user._id === id)?.passwordHash;
    },
    async updateUserPassword(id, passwordHash) {
      const user = state.users.find((item) => item._id === id);
      if (!user) return false;
      user.passwordHash = passwordHash;
      user.tokenVersion = (user.tokenVersion || 0) + 1;
      return true;
    },
    async issuePasswordReset(email, tokenHash, expiresAt) {
      const user = state.users.find((item) => item.email === email);
      if (!user) return null;
      for (const token of state.resetTokens) {
        if (token.userId === user._id && token.usedAt === null) token.usedAt = currentTime;
      }
      state.resetTokens.push({ _id: state.resetTokens.length + 1, userId: user._id, tokenHash, expiresAt, usedAt: null });
      return user;
    },
    async isPasswordResetValid(tokenHash) {
      return state.resetTokens.some((token) => (
        token.tokenHash === tokenHash &&
        token.usedAt === null &&
        token.expiresAt > currentTime
      ));
    },
    async consumePasswordReset(tokenHash, passwordHash) {
      const token = state.resetTokens.find((item) => (
        item.tokenHash === tokenHash &&
        item.usedAt === null &&
        item.expiresAt > currentTime
      ));
      if (!token) return false;
      const user = state.users.find((item) => item._id === token.userId);
      if (!user) throw new Error('Reset account missing.');
      token.usedAt = currentTime;
      user.passwordHash = passwordHash;
      user.tokenVersion = (user.tokenVersion || 0) + 1;
      return true;
    },
    async createInvitation(invitation) {
      for (const old of state.invitations) {
        if (old.invitedEmail === invitation.invitedEmail && old.acceptedAt === null) old.acceptedAt = currentTime;
      }
      state.invitations.push({ ...invitation, _id: state.invitations.length + 1, acceptedAt: null });
    },
    async acceptInvitation(tokenHash, email, userId) {
      const invitation = state.invitations.find((item) => (
        item.tokenHash === tokenHash &&
        item.invitedEmail === email &&
        item.acceptedAt === null &&
        item.expiresAt > currentTime
      ));
      const user = state.users.find((item) => item._id === userId);
      if (!invitation || !user) return false;
      invitation.acceptedAt = currentTime;
      user.role = 'ADMIN';
      return true;
    }
  };

  return { accounts, state };
}

async function createHarness({ accounts = createAccounts().accounts, rateLimitOptions } = {}) {
  const mail = [];
  const passwords = {
    async hash(value) { return `hashed:${value}`; },
    async compare(value, hash) { return hash === `hashed:${value}`; }
  };
  const app = express();
  app.use(express.json());
  app.use('/api', createAccountRouter({
    accounts,
    jwtSecret,
    clientUrl: 'http://localhost:5173',
    sendMail: async (message) => { mail.push(message); },
    passwords,
    now: () => new Date(currentTime),
    rateLimitOptions
  }));
  app.use((error, req, res, next) => {
    res.status(500).json({ error: 'Something went wrong.' });
  });
  const server = await new Promise((resolve, reject) => {
    const listeningServer = app.listen(0, '127.0.0.1', () => resolve(listeningServer));
    listeningServer.once('error', reject);
  });
  const address = server.address();
  return {
    accounts,
    mail,
    async request(path, { method = 'POST', body, token } = {}) {
      const response = await fetch(`http://127.0.0.1:${address.port}/api${path}`, {
        method,
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      return { status: response.status, data: await response.json() };
    },
    close() {
      return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  };
}

test('registration normalizes email, hashes secrets, and preserves duplicate response', async (t) => {
  const { accounts, state } = createAccounts();
  const harness = await createHarness({ accounts });
  t.after(() => harness.close());

  const registration = await harness.request('/auth/register', {
    body: {
      name: 'New Member',
      email: '  NEW@Example.com ',
      password: 'secure-password',
      confirmPassword: 'secure-password',
      role: 'PLAYER'
    }
  });
  assert.equal(registration.status, 202);
  assert.deepEqual(registration.data, { message: 'Verification code sent.', email: 'new@example.com' });
  assert.equal(state.pending[0].email, 'new@example.com');
  assert.equal(state.pending[0].passwordHash, 'hashed:secure-password');
  assert.equal(state.pending[0].verificationCodeHash.length, 64);
  const code = harness.mail[0].text.match(/\b(\d{6})\b/)[1];
  assert.equal(state.pending[0].verificationCodeHash, hashToken(code));

  state.users.push({ _id: 5, email: 'new@example.com', role: 'PLAYER' });
  const duplicate = await harness.request('/auth/register', {
    body: {
      name: 'New Member',
      email: 'new@example.com',
      password: 'secure-password',
      confirmPassword: 'secure-password',
      role: 'PLAYER'
    }
  });
  assert.equal(duplicate.status, 409);
  assert.equal(state.pendingWrites, 1);
});

test('public registration rejects privileged account roles', async (t) => {
  const { accounts, state } = createAccounts();
  const harness = await createHarness({ accounts });
  t.after(() => harness.close());

  for (const role of ['ORGANIZER', 'ARBITER', 'CHIEF_ARBITER']) {
    const response = await harness.request('/auth/register', {
      body: {
        name: 'New Member',
        email: `${role.toLowerCase()}@example.com`,
        password: 'secure-password',
        confirmPassword: 'secure-password',
        role
      }
    });
    assert.equal(response.status, 400);
  }
  assert.equal(state.pending.length, 0);
});

test('verification handles valid, invalid, and expired codes', async (t) => {
  const { accounts, state } = createAccounts();
  const harness = await createHarness({ accounts });
  t.after(() => harness.close());
  const validCode = '246810';
  state.pending.push({
    _id: 10,
    name: 'Member',
    email: 'member@example.com',
    passwordHash: 'hashed:password',
    role: 'PLAYER',
    verificationCodeHash: hashToken(validCode),
    verificationExpiresAt: new Date(currentTime.getTime() + 60_000),
    verificationAttempts: 0,
    lastCodeSentAt: currentTime
  });

  const verified = await harness.request('/auth/verify-email', {
    body: { email: ' MEMBER@example.com ', code: validCode }
  });
  assert.equal(verified.status, 200);
  assert.equal(state.users[0]._id, 50);
  assert.equal(state.pending.length, 0);

  state.pending.push({
    _id: 11,
    email: 'invalid@example.com',
    verificationCodeHash: hashToken(validCode),
    verificationExpiresAt: new Date(currentTime.getTime() + 60_000),
    verificationAttempts: 0
  });
  const invalid = await harness.request('/auth/verify-email', {
    body: { email: 'invalid@example.com', code: '000000' }
  });
  assert.equal(invalid.status, 400);
  assert.equal(state.attempts, 1);

  state.pending.push({
    _id: 12,
    email: 'expired@example.com',
    verificationCodeHash: hashToken(validCode),
    verificationExpiresAt: new Date(currentTime.getTime() - 1),
    verificationAttempts: 0
  });
  const expired = await harness.request('/auth/verify-email', {
    body: { email: 'expired@example.com', code: validCode }
  });
  assert.equal(expired.status, 400);
  assert.equal(state.attempts, 2);

  state.pending.push({
    _id: 13,
    email: 'member@example.com',
    verificationCodeHash: hashToken(validCode),
    verificationExpiresAt: new Date(currentTime.getTime() + 60_000),
    verificationAttempts: 0
  });
  const duplicate = await harness.request('/auth/verify-email', {
    body: { email: 'member@example.com', code: validCode }
  });
  assert.equal(duplicate.status, 409);
});

test('resend verification preserves cooldown and response behavior', async (t) => {
  const { accounts, state } = createAccounts();
  const harness = await createHarness({ accounts });
  t.after(() => harness.close());

  assert.equal((await harness.request('/auth/resend-verification', { body: { email: 'missing@example.com' } })).status, 202);
  state.pending.push({
    _id: 15,
    email: 'member@example.com',
    verificationCodeHash: 'old-hash',
    verificationExpiresAt: currentTime,
    verificationAttempts: 3,
    lastCodeSentAt: new Date(currentTime.getTime() - 30_000)
  });
  assert.equal((await harness.request('/auth/resend-verification', { body: { email: ' MEMBER@example.com ' } })).status, 429);

  state.pending[0].lastCodeSentAt = new Date(currentTime.getTime() - 61_000);
  const resent = await harness.request('/auth/resend-verification', { body: { email: ' MEMBER@example.com ' } });
  assert.equal(resent.status, 200);
  assert.equal(state.pending[0].verificationAttempts, 0);
  assert.notEqual(state.pending[0].verificationCodeHash, 'old-hash');
  assert.equal(harness.mail.length, 1);
});

test('login signs a numeric subject and profile returns the expected user shape', async (t) => {
  const { accounts, state } = createAccounts();
  state.users.push({
    _id: 8675309,
    name: 'Member',
    email: 'member@example.com',
    passwordHash: 'hashed:correct-password',
    role: 'PLAYER',
    emailVerifiedAt: currentTime
  });
  const harness = await createHarness({ accounts });
  t.after(() => harness.close());

  const login = await harness.request('/auth/login', {
    body: { email: ' MEMBER@example.com ', password: 'correct-password' }
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.id, 8675309);
  assert.equal(typeof login.data.user.id, 'number');
  assert.equal(jwt.verify(login.data.token, jwtSecret).sub, 8675309);

  const profile = await harness.request('/user/profile', { method: 'GET', token: login.data.token });
  assert.equal(profile.status, 200);
  assert.deepEqual(profile.data.user, login.data.user);
});

test('login rejects an unverified account without revealing account state', async (t) => {
  const { accounts, state } = createAccounts();
  state.users.push({
    _id: 8675310,
    name: 'Unverified Member',
    email: 'unverified@example.com',
    passwordHash: 'hashed:correct-password',
    role: 'PLAYER'
  });
  const harness = await createHarness({ accounts });
  t.after(() => harness.close());

  const response = await harness.request('/auth/login', {
    body: { email: 'unverified@example.com', password: 'correct-password' }
  });
  assert.equal(response.status, 401);
  assert.deepEqual(response.data, { error: 'Invalid email or password.' });
});

test('password changes and resets invalidate previously issued tokens', async (t) => {
  const { accounts, state } = createAccounts();
  state.users.push({
    _id: 42,
    name: 'Member',
    email: 'member@example.com',
    passwordHash: 'hashed:old-password',
    role: 'PLAYER',
    emailVerifiedAt: currentTime,
    tokenVersion: 0
  });
  const harness = await createHarness({ accounts });
  t.after(() => harness.close());

  const firstLogin = await harness.request('/auth/login', {
    body: { email: 'member@example.com', password: 'old-password' }
  });
  assert.equal(firstLogin.status, 200);

  const changed = await harness.request('/auth/change-password', {
    token: firstLogin.data.token,
    body: { currentPassword: 'old-password', password: 'changed-password', confirmPassword: 'changed-password' }
  });
  assert.equal(changed.status, 200);
  assert.equal((await harness.request('/user/profile', { method: 'GET', token: firstLogin.data.token })).status, 401);

  const secondLogin = await harness.request('/auth/login', {
    body: { email: 'member@example.com', password: 'changed-password' }
  });
  assert.equal(secondLogin.status, 200);

  const forgot = await harness.request('/auth/forgot-password', { body: { email: 'member@example.com' } });
  const resetToken = harness.mail.at(-1).text.match(/reset-password\/([a-f0-9]{64})/)[1];
  const reset = await harness.request('/auth/reset-password', {
    body: { token: resetToken, password: 'reset-password', confirmPassword: 'reset-password' }
  });
  assert.equal(forgot.status, 200);
  assert.equal(reset.status, 200);
  assert.equal((await harness.request('/user/profile', { method: 'GET', token: secondLogin.data.token })).status, 401);

  const thirdLogin = await harness.request('/auth/login', {
    body: { email: 'member@example.com', password: 'reset-password' }
  });
  assert.equal(thirdLogin.status, 200);
  assert.equal((await harness.request('/user/profile', { method: 'GET', token: thirdLogin.data.token })).status, 200);
  assert.equal(state.users[0].tokenVersion, 2);
});

test('login rate limits return 429 without affecting a separate test window', async (t) => {
  const { accounts, state } = createAccounts();
  state.users.push({
    _id: 99,
    name: 'Member',
    email: 'member@example.com',
    passwordHash: 'hashed:correct-password',
    role: 'PLAYER',
    emailVerifiedAt: currentTime
  });
  const harness = await createHarness({
    accounts,
    rateLimitOptions: { login: { windowMs: 60_000, max: 1 } }
  });
  t.after(() => harness.close());

  assert.equal((await harness.request('/auth/login', { body: { email: 'member@example.com', password: 'correct-password' } })).status, 200);
  const limited = await harness.request('/auth/login', { body: { email: 'member@example.com', password: 'correct-password' } });
  assert.equal(limited.status, 429);
  assert.equal(limited.data.error, 'Too many requests. Please try again later.');
  assert.equal(state.users[0].email, 'member@example.com');
});

test('forgot and reset password retain generic response and one-time token behavior', async (t) => {
  const { accounts, state } = createAccounts();
  state.users.push({
    _id: 31,
    name: 'Member',
    email: 'member@example.com',
    passwordHash: 'hashed:old-password',
    role: 'PLAYER'
  });
  const harness = await createHarness({ accounts });
  t.after(() => harness.close());

  const forgot = await harness.request('/auth/forgot-password', { body: { email: ' MEMBER@example.com ' } });
  assert.equal(forgot.status, 200);
  assert.equal(forgot.data.message, 'If an account exists for this email, a password reset link has been sent.');
  const token = harness.mail[0].text.match(/reset-password\/([a-f0-9]{64})/)[1];
  assert.equal(state.resetTokens[0].tokenHash, hashToken(token));
  assert.equal(state.resetTokens[0].tokenHash.includes(token), false);

  const reset = await harness.request('/auth/reset-password', {
    body: { token, password: 'new-password', confirmPassword: 'new-password' }
  });
  assert.equal(reset.status, 200);
  assert.equal(state.users[0].passwordHash, 'hashed:new-password');
  const replay = await harness.request('/auth/reset-password', {
    body: { token, password: 'another-password', confirmPassword: 'another-password' }
  });
  assert.equal(replay.status, 400);
});

test('password change retains authorization and legacy admin invitations are disabled', async (t) => {
  const { accounts, state } = createAccounts();
  state.users.push(
    { _id: 1, name: 'Admin', email: 'admin@example.com', passwordHash: 'hashed:old-password', role: 'ADMIN', emailVerifiedAt: currentTime },
    { _id: 2, name: 'Member', email: 'member@example.com', passwordHash: 'hashed:member-password', role: 'PLAYER', emailVerifiedAt: currentTime }
  );
  const harness = await createHarness({ accounts });
  t.after(() => harness.close());
  const adminToken = jwt.sign({ sub: 1 }, jwtSecret);
  const memberToken = jwt.sign({ sub: 2 }, jwtSecret);

  const changed = await harness.request('/auth/change-password', {
    token: adminToken,
    body: { currentPassword: 'old-password', password: 'new-password', confirmPassword: 'new-password' }
  });
  assert.equal(changed.status, 200);
  assert.equal(state.users[0].passwordHash, 'hashed:new-password');
  assert.equal((await harness.request('/user/profile', { method: 'GET', token: adminToken })).status, 401);
  const refreshedAdminLogin = await harness.request('/auth/login', {
    body: { email: 'admin@example.com', password: 'new-password' }
  });
  assert.equal(refreshedAdminLogin.status, 200);

  const deniedInvite = await harness.request('/admin/invite', {
    token: memberToken,
    body: { email: 'member@example.com' }
  });
  assert.equal(deniedInvite.status, 410);

  const invited = await harness.request('/admin/invite', {
    token: refreshedAdminLogin.data.token,
    body: { email: ' MEMBER@example.com ' }
  });
  assert.equal(invited.status, 410);
  assert.equal(state.invitations.length, 0);

  const accepted = await harness.request('/admin/accept-invite', {
    token: memberToken,
    body: { token: 'legacy-token' }
  });
  assert.equal(accepted.status, 410);
  assert.equal(state.users[1].role, 'PLAYER');
});

test('expired reset links and invitations are rejected without changing account state', async (t) => {
  const { accounts, state } = createAccounts();
  const member = {
    _id: 7,
    name: 'Member',
    email: 'member@example.com',
    passwordHash: 'hashed:current-password',
    role: 'PLAYER'
  };
  const expiredReset = 'expired-reset-token';
  const expiredInvitation = 'expired-invitation-token';
  state.users.push(member);
  state.resetTokens.push({
    _id: 8,
    userId: member._id,
    tokenHash: hashToken(expiredReset),
    expiresAt: new Date(currentTime.getTime() - 1),
    usedAt: null
  });
  state.invitations.push({
    _id: 9,
    invitedEmail: member.email,
    tokenHash: hashToken(expiredInvitation),
    expiresAt: new Date(currentTime.getTime() - 1),
    acceptedAt: null
  });
  const harness = await createHarness({ accounts });
  t.after(() => harness.close());
  const memberToken = jwt.sign({ sub: member._id }, jwtSecret);

  const reset = await harness.request('/auth/reset-password', {
    body: { token: expiredReset, password: 'new-password', confirmPassword: 'new-password' }
  });
  assert.equal(reset.status, 400);
  assert.equal(member.passwordHash, 'hashed:current-password');

  const invitation = await harness.request('/admin/accept-invite', {
    token: memberToken,
    body: { token: expiredInvitation }
  });
  assert.equal(invitation.status, 410);
  assert.equal(member.role, 'PLAYER');
  assert.equal(state.invitations[0].acceptedAt, null);
});

test('account database failures return the standard server error response', async (t) => {
  const accounts = createAccounts().accounts;
  accounts.findUserByEmail = async () => { throw new Error('database connection failure'); };
  const harness = await createHarness({ accounts });
  t.after(() => harness.close());

  const response = await harness.request('/auth/login', {
    body: { email: 'member@example.com', password: 'password' }
  });
  assert.equal(response.status, 500);
  assert.deepEqual(response.data, { error: 'Something went wrong.' });
});

test('FR-11: child email change verifies new email, rotates tokenVersion, and requires Parent-Child link re-verification', async (t) => {
  const { accounts, state } = createAccounts();
  const childUser = {
    _id: 25,
    name: 'Child Player',
    email: 'oldchild@example.com',
    passwordHash: 'hashed:child-pass-1',
    role: 'PLAYER',
    emailVerifiedAt: new Date(currentTime),
    tokenVersion: 0
  };
  state.users.push(childUser);

  const relationships = [
    { _id: 501, parentId: 80, childId: 25, status: 'ACTIVE' }
  ];
  const sentNotifications = [];
  accounts.findUserForEmailChange = async (id) => state.users.find((u) => u._id === id) || null;
  accounts.requestEmailChange = async (id, { newEmail, codeHash, expiresAt, sentAt }) => {
    const u = state.users.find((item) => item._id === id);
    Object.assign(u, { pendingEmail: newEmail, pendingEmailCodeHash: codeHash, pendingEmailExpiresAt: expiresAt, pendingEmailAttempts: 0, lastEmailChangeSentAt: sentAt });
    return true;
  };
  accounts.incrementEmailChangeAttempts = async (id) => {
    const u = state.users.find((item) => item._id === id);
    if (u) u.pendingEmailAttempts = (u.pendingEmailAttempts || 0) + 1;
  };
  accounts.confirmEmailChange = async (id, codeHash, onConfirmInSession) => {
    const u = state.users.find((item) => item._id === id && item.pendingEmailCodeHash === codeHash && item.pendingEmailExpiresAt >= currentTime && (item.pendingEmailAttempts || 0) < 5);
    if (!u) return { invalid: true };
    u.email = u.pendingEmail;
    u.tokenVersion += 1;
    delete u.pendingEmail;
    delete u.pendingEmailCodeHash;
    const affected = onConfirmInSession ? await onConfirmInSession(u, {}) : [];
    return { ok: true, affectedLinks: affected, user: { ...u, id: u._id, email_verified_at: u.emailVerifiedAt } };
  };

  const phase4 = {
    async requireReverificationForChild(childId) {
      const hits = relationships.filter((r) => r.childId === childId && r.status === 'ACTIVE');
      for (const r of hits) {
        r.status = 'PENDING';
        r.reverificationReason = 'CHILD_EMAIL_CHANGED';
      }
      return hits;
    }
  };
  const notifications = {
    async createNotification(doc) { sentNotifications.push(doc); return { id: sentNotifications.length }; }
  };

  const mail = [];
  const passwords = { async hash(v) { return `hashed:${v}`; }, async compare(v, h) { return h === `hashed:${v}`; } };
  const app = express();
  app.use(express.json());
  app.use('/api', createAccountRouter({
    accounts,
    jwtSecret,
    phase4,
    notifications,
    sendMail: async (m) => mail.push(m),
    passwords,
    now: () => new Date(currentTime)
  }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise((done) => server.close(done)));

  const token = jwt.sign({ sub: 25, ver: 0 }, jwtSecret);
  const req = async (path, body, tok = token) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
      body: JSON.stringify(body)
    });
    return { status: res.status, data: await res.json() };
  };

  // Wrong password rejected
  assert.equal((await req('/auth/change-email/request', { newEmail: 'newchild@example.com', currentPassword: 'wrong' })).status, 400);

  // Valid request sends 6-digit OTP
  const reqRes = await req('/auth/change-email/request', { newEmail: 'newchild@example.com', currentPassword: 'child-pass-1' });
  assert.equal(reqRes.status, 202);
  const code = mail[0].text.match(/(\d{6})/)[1];

  // Wrong OTP rejected
  assert.equal((await req('/auth/change-email/confirm', { code: '000000' })).status, 400);

  // Correct OTP updates email, bumps tokenVersion, pauses ACTIVE Parent link to PENDING, notifies Parent
  const confirmRes = await req('/auth/change-email/confirm', { code });
  assert.equal(confirmRes.status, 200);
  assert.equal(confirmRes.data.user.email, 'newchild@example.com');
  assert.equal(confirmRes.data.reverifiedRelationshipCount, 1);
  assert.equal(relationships[0].status, 'PENDING');
  assert.equal(relationships[0].reverificationReason, 'CHILD_EMAIL_CHANGED');
  assert.equal(sentNotifications[0].recipientId, 80);
  assert.equal(sentNotifications[0].type, 'PARENT_LINK_REVERIFICATION_REQUIRED');

  // Old JWT is now rejected due to tokenVersion increment
  const oldProfileRes = await fetch(`http://127.0.0.1:${server.address().port}/api/user/profile`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(oldProfileRes.status, 401);
});

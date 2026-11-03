import 'dotenv/config';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import jwt from 'jsonwebtoken';
import { loadDatabaseCa } from '../src/databaseCa.js';
import { fileURLToPath } from 'node:url';

const env = process.env;
const base = env.TEST_API_URL || 'http://localhost:4000/api';
const db = await mysql.createConnection({ host: env.DB_HOST, port: Number(env.DB_PORT || 3306), user: env.DB_USER, password: env.DB_PASSWORD || '', database: env.DB_NAME,
  ...(env.DB_SSL === 'true' ? { ssl: { ca: loadDatabaseCa({ envValue: env.DB_CA_CERT, localPath: fileURLToPath(new URL('../certs/ca.pem', import.meta.url)) }), rejectUnauthorized: true } } : {}) });
const tournamentIds = [];
let playerId;
async function request(route, { token, body } = {}) {
  const response = await fetch(`${base}${route}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, data: await response.json() };
}
try {
  const login = await request('/auth/login', { body: { email: 'organizer.gambitguild@gmail.com', password: env.ORGANIZER_SEED_PASSWORD || 'organizer@1234' } });
  assert.equal(login.status, 200); assert.equal(login.data.user.role, 'ORGANIZER');
  const token = login.data.token;
  for (const role of ['ORGANIZER', 'ADMIN', 'ARBITOR']) {
    const denied = await request('/auth/register', { body: { name: 'Integration Test', email: 'integration@example.invalid', password: 'test-password', confirmPassword: 'test-password', role } });
    assert.equal(denied.status, 400); assert.ok(denied.data.fields.role);
  }
  const [player] = await db.query("INSERT INTO users (name, email, password_hash, role, email_verified_at) VALUES (?, ?, ?, 'PLAYER', NOW())", ['Integration Test Player', `integration-${Date.now()}@example.invalid`, 'not-a-login-password']);
  playerId = player.insertId;
  const playerToken = jwt.sign({ sub: playerId }, env.JWT_SECRET, { expiresIn: '5m' });
  const payload = { name: 'Integration Test Tournament', venue: 'Test venue', associations: 'Test chess association', description: 'Temporary automated verification fixture', prizePool: '₹10,000', startsAt: new Date(Date.now() + 86400000).toISOString() };
  assert.equal((await request('/tournaments', { body: payload })).status, 401);
  assert.equal((await request('/tournaments', { token: playerToken, body: payload })).status, 403);
  assert.equal((await request('/tournaments', { token, body: { ...payload, name: '' } })).status, 400);
  assert.equal((await request('/tournaments', { token, body: { ...payload, attachments: [{ kind: 'IMAGE', name: 'bad.png', mimeType: 'image/png', data: Buffer.from('invalid').toString('base64') }] } })).status, 400);
  const attachments = [{ kind: 'BROCHURE', name: 'test.pdf', mimeType: 'application/pdf', data: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') }, { kind: 'IMAGE', name: 'test.png', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jE1sAAAAASUVORK5CYII=' }];
  for (const upcoming of [true, false]) {
    const added = await request('/tournaments', { token, body: { ...payload, startsAt: new Date(Date.now() + (upcoming ? 1 : -1) * 86400000).toISOString(), attachments } });
    assert.equal(added.status, 201); tournamentIds.push(added.data.id);
    const detail = await request(`/tournaments/${added.data.id}`);
    assert.equal(detail.status, 200); assert.equal(detail.data.tournament.upcoming, upcoming); assert.equal(detail.data.tournament.assets.length, 2);
    assert.equal(detail.data.tournament.prizePool, payload.prizePool);
    assert.equal(new Date(detail.data.tournament.startsAt).getUTCHours(), new Date(payload.startsAt).getUTCHours());
    for (const asset of detail.data.tournament.assets) {
      const response = await fetch(new URL(asset.url, base));
      assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), asset.mimeType); assert.ok((await response.arrayBuffer()).byteLength);
    }
    const correct = await request(`/tournaments?status=${upcoming ? 'upcoming' : 'past'}`);
    assert.ok(correct.data.tournaments.some((t) => t.id === added.data.id));
    const opposite = await request(`/tournaments?status=${upcoming ? 'past' : 'upcoming'}`);
    assert.ok(!opposite.data.tournaments.some((t) => t.id === added.data.id));
  }
  assert.equal((await request('/tournaments?status=invalid')).status, 400);
  assert.equal((await request('/tournaments/0')).status, 404);
  assert.equal((await request('/tournament-assets/0')).status, 404);
  for (const table of ['users', 'pending_registrations']) {
    const [columns] = await db.query(`SHOW COLUMNS FROM ${table} LIKE 'role'`);
    assert.ok(columns[0].Type.includes('CHIEF_ARBITOR')); assert.ok(!columns[0].Type.includes("'ARBITOR'"));
  }
  console.log('PASS: organizer login, signup role restrictions, publishing authorization, validation, persistence, public details and attachments, date filters, and role migration.');
} finally {
  for (const id of tournamentIds) await db.query('DELETE FROM tournaments WHERE id = ?', [id]);
  if (playerId) await db.query('DELETE FROM users WHERE id = ?', [playerId]);
  await db.end();
}

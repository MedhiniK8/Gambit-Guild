import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getStartupErrorMessage,
  hashOrganizerPassword,
  validateJwtSecret
} from '../src/startupConfig.js';

test('requires a long JWT secret and never substitutes a fallback', () => {
  assert.throws(() => validateJwtSecret(undefined), /JWT_SECRET must contain at least 64 characters/);
  assert.throws(() => validateJwtSecret('too-short'), /JWT_SECRET must contain at least 64 characters/);
  const secret = 'a'.repeat(64);
  assert.equal(validateJwtSecret(secret), secret);
});

test('requires a strong organizer seed password only when hashing a new organizer', async () => {
  assert.throws(
    () => hashOrganizerPassword('', async () => 'hash'),
    /ORGANIZER_SEED_PASSWORD must contain at least 16 characters/
  );
  let argumentsReceived;
  const hash = await hashOrganizerPassword('temporary-test-password', async (...args) => {
    argumentsReceived = args;
    return 'bcrypt-hash';
  });
  assert.equal(hash, 'bcrypt-hash');
  assert.deepEqual(argumentsReceived, ['temporary-test-password', 12]);
});

test('preserves actionable config errors and sanitizes unexpected startup errors', () => {
  assert.equal(
    getStartupErrorMessage(new Error('JWT_SECRET must contain at least 64 characters.')),
    'JWT_SECRET must contain at least 64 characters.'
  );
  assert.equal(
    getStartupErrorMessage(new Error('MongoDB initialization failed while creating index "idx_users_email".')),
    'MongoDB initialization failed while creating index "idx_users_email".'
  );
  const message = getStartupErrorMessage(new Error('URI contained username, password, and token.'));
  assert.match(message, /Check MongoDB Atlas access/);
  assert.doesNotMatch(message, /username|password|token/);
});

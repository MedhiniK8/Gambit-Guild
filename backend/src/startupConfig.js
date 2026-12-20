const minimumJwtSecretLength = 64;
const minimumOrganizerPasswordLength = 16;

export function validateJwtSecret(value) {
  const secret = typeof value === 'string' ? value : '';
  if (secret.length < minimumJwtSecretLength) {
    throw new Error(
      'JWT_SECRET must contain at least 64 characters. Generate one locally with: node -e "console.log(require(\'node:crypto\').randomBytes(64).toString(\'hex\'))".'
    );
  }
  return secret;
}

export function getStartupErrorMessage(error) {
  const message = error instanceof Error ? error.message : '';
  if (
    /^(JWT_SECRET|MONGODB_URI|ORGANIZER_SEED_PASSWORD)\b/.test(message) ||
    message.startsWith('MongoDB initialization failed while creating collection "') ||
    message.startsWith('MongoDB initialization failed while creating index "') ||
    message.startsWith('MongoDB initialization could not connect.') ||
    message.startsWith('MongoDB initialization could not access ')
  ) {
    return message;
  }
  return 'Application initialization failed. Check MongoDB Atlas access and organizer seed configuration.';
}

export function hashOrganizerPassword(password, hash) {
  if (
    typeof password !== 'string' ||
    Buffer.byteLength(password, 'utf8') < minimumOrganizerPasswordLength
  ) {
    throw new Error(
      'ORGANIZER_SEED_PASSWORD must contain at least 16 characters when creating the organizer account.'
    );
  }
  return hash(password, 12);
}

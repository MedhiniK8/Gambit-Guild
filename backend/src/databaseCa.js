import fs from 'node:fs';

export function loadDatabaseCa({ envValue, localPath, readFile = fs.readFileSync } = {}) {
  const configuredCertificate = String(envValue || '').trim();
  if (configuredCertificate) {
    return configuredCertificate.replaceAll('\\r\\n', '\n').replaceAll('\\n', '\n');
  }

  try {
    return readFile(localPath, 'utf8');
  } catch {
    throw new Error('DB_SSL=true requires DB_CA_CERT in the environment or backend/certs/ca.pem locally.');
  }
}

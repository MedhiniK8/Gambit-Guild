import { connectMongoClient, getMongoDatabase } from './mongoClient.js';

const sequenceNames = new Set([
  'users',
  'pending_registrations',
  'password_reset_tokens',
  'admin_invitations',
  'tournaments',
  'tournament_assets',
  'registrations',
  'registration_documents',
  'parent_child_relationships',
  'staff_appointments',
  'rounds',
  'round_scores',
  'standings_snapshots',
  'notifications',
  'announcements',
  'queries',
  'audit_logs',
  'retention_jobs',
  'staff_requests'
]);

function getCounterDocument(result) {
  if (
    result &&
    typeof result === 'object' &&
    Object.prototype.hasOwnProperty.call(result, 'value') &&
    (
      Object.prototype.hasOwnProperty.call(result, 'ok') ||
      Object.prototype.hasOwnProperty.call(result, 'lastErrorObject')
    )
  ) {
    return result.value;
  }

  return result;
}

export function createIdGenerator({
  connect = connectMongoClient,
  getDatabase = getMongoDatabase
} = {}) {
  return async function generateId(sequenceName) {
    if (!sequenceNames.has(sequenceName)) {
      throw new Error('Unsupported MongoDB ID sequence.');
    }

    try {
      await connect();
    } catch {
      throw new Error('MongoDB ID allocation could not connect using the configured connection manager.');
    }

    let database;
    try {
      database = getDatabase();
    } catch {
      throw new Error('MongoDB ID allocation could not access the configured database.');
    }

    let result;
    try {
      result = await database.collection('id_counters').findOneAndUpdate(
        { _id: sequenceName },
        { $inc: { sequence: 1 } },
        { upsert: true, returnDocument: 'after', includeResultMetadata: false }
      );
    } catch {
      throw new Error(`MongoDB ID allocation failed for sequence "${sequenceName}".`);
    }

    const counter = getCounterDocument(result);
    const id = counter?.sequence;
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new RangeError(`MongoDB ID sequence "${sequenceName}" did not produce a positive safe integer.`);
    }

    return id;
  };
}

export const generateId = createIdGenerator();

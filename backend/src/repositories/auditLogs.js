import { getMongoDatabase } from '../mongoClient.js';
import { generateId } from '../idGenerator.js';

const SENSITIVE_KEYS = new Set([
  'aadhaarNumber',
  'senderUpiVpa',
  'upiTransactionId',
  'refundDetails',
  'passwordHash',
  'tokenHash',
  'content',
  'data',
  'bytes'
]);

function sanitizeValue(value) {
  if (value === null || value === undefined || value instanceof Date) return value;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return '[omitted]';
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEYS.has(k)) continue;
      out[k] = sanitizeValue(v);
    }
    return out;
  }
  return value;
}

export function createAuditLogsRepository({
  getDatabase = getMongoDatabase,
  allocateId = generateId,
  now = () => new Date()
} = {}) {
  const collection = () => getDatabase().collection('audit_logs');

  return {
    async append({
      tournamentId,
      actorId,
      actorRole,
      actionType,
      targetEntity,
      previousValue = null,
      newValue = null,
      reason = null
    }) {
      const id = await allocateId('audit_logs');
      const timestamp = now();
      const entry = {
        _id: id,
        tournamentId,
        actorId,
        actorRole,
        actionType,
        targetEntity,
        previousValue: sanitizeValue(previousValue),
        newValue: sanitizeValue(newValue),
        reason: reason ? String(reason).trim() : null,
        timestamp
      };
      await collection().insertOne(entry);
      return id;
    },

    listForTournament(tournamentId, { actionType, actorId, limit = 100, skip = 0 } = {}) {
      const filter = { tournamentId };
      if (actionType) filter.actionType = actionType;
      if (Number.isSafeInteger(actorId)) filter.actorId = actorId;
      const cursor = collection().find(filter).sort({ timestamp: -1, _id: -1 });
      if (typeof cursor.skip === 'function' && skip > 0) cursor.skip(skip);
      if (typeof cursor.limit === 'function' && limit > 0) cursor.limit(limit);
      return cursor.toArray();
    },

    countForTournament(tournamentId, { actionType, actorId } = {}) {
      const filter = { tournamentId };
      if (actionType) filter.actionType = actionType;
      if (Number.isSafeInteger(actorId)) filter.actorId = actorId;
      return collection().countDocuments(filter);
    }
  };
}

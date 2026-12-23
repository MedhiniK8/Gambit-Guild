import { getMongoDatabase } from '../mongoClient.js';
import { generateId } from '../idGenerator.js';

export function createCommunicationsRepository({
  getDatabase = getMongoDatabase,
  allocateId = generateId,
  now = () => new Date()
} = {}) {
  const announcements = () => getDatabase().collection('announcements');
  const queries = () => getDatabase().collection('queries');

  return {
    async createAnnouncement({ tournamentId, authorId, title, body }) {
      const id = await allocateId('announcements');
      const timestamp = now();
      const doc = {
        _id: id,
        tournamentId,
        authorId,
        title: String(title || '').trim(),
        body: String(body || '').trim(),
        deletedAt: null,
        deletedBy: null,
        createdAt: timestamp,
        updatedAt: timestamp
      };
      await announcements().insertOne(doc);
      return doc;
    },

    async updateAnnouncement(id, tournamentId, { title, body }) {
      const existing = await announcements().findOne({ _id: id, tournamentId, deletedAt: null });
      if (!existing) return { missing: true };
      const timestamp = now();
      const nextTitle = title !== undefined ? String(title).trim() : existing.title;
      const nextBody = body !== undefined ? String(body).trim() : existing.body;
      await announcements().updateOne(
        { _id: id, tournamentId, deletedAt: null },
        { $set: { title: nextTitle, body: nextBody, updatedAt: timestamp } }
      );
      return { ok: true, previous: existing, updated: { ...existing, title: nextTitle, body: nextBody, updatedAt: timestamp } };
    },

    async deleteAnnouncement(id, tournamentId, actorId) {
      const existing = await announcements().findOne({ _id: id, tournamentId, deletedAt: null });
      if (!existing) return { missing: true };
      const timestamp = now();
      await announcements().updateOne(
        { _id: id, tournamentId, deletedAt: null },
        { $set: { deletedAt: timestamp, deletedBy: actorId, updatedAt: timestamp } }
      );
      return { ok: true, previous: existing };
    },

    listAnnouncements(tournamentId) {
      return announcements().find({ tournamentId, deletedAt: null }).sort({ createdAt: -1, _id: -1 }).toArray();
    },

    async createQuery({ tournamentId, playerId, kind = 'ASK_QUERY', subject, message, authorRole = 'PLAYER' }) {
      const id = await allocateId('queries');
      const timestamp = now();
      const doc = {
        _id: id,
        tournamentId,
        playerId,
        authorRole,
        kind,
        subject: String(subject || '').trim(),
        message: String(message || '').trim(),
        status: 'OPEN',
        reply: null,
        repliedBy: null,
        repliedByRole: null,
        repliedAt: null,
        createdAt: timestamp,
        updatedAt: timestamp
      };
      await queries().insertOne(doc);
      return doc;
    },

    async replyToQuery(id, tournamentId, { reply, actorId, actorRole }) {
      const existing = await queries().findOne({ _id: id, tournamentId });
      if (!existing) return { missing: true };
      const timestamp = now();
      const cleanReply = String(reply || '').trim();
      await queries().updateOne(
        { _id: id, tournamentId },
        {
          $set: {
            reply: cleanReply,
            repliedBy: actorId,
            repliedByRole: actorRole,
            repliedAt: timestamp,
            status: 'ANSWERED',
            updatedAt: timestamp
          }
        }
      );
      return { ok: true, query: { ...existing, reply: cleanReply, repliedBy: actorId, repliedByRole: actorRole, repliedAt: timestamp, status: 'ANSWERED' } };
    },

    listQueriesForPlayer(tournamentId, playerId) {
      return queries().find({ tournamentId, playerId, kind: 'ASK_QUERY' }).sort({ createdAt: -1, _id: -1 }).toArray();
    },

    listQueriesForOrganizer(tournamentId) {
      return queries().find({ tournamentId, kind: 'ASK_QUERY' }).sort({ createdAt: -1, _id: -1 }).toArray();
    },

    listCoordinationNotes(tournamentId) {
      return queries().find({ tournamentId, kind: 'OFFICIAL_COORDINATION' }).sort({ createdAt: -1, _id: -1 }).toArray();
    }
  };
}

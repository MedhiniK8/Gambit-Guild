import { getMongoDatabase } from '../mongoClient.js';
import { generateId } from '../idGenerator.js';

export function createNotificationsRepository({
  getDatabase = getMongoDatabase,
  allocateId = generateId,
  now = () => new Date(),
  dispatchTransport = null
} = {}) {
  const collection = () => getDatabase().collection('notifications');

  return {
    async createNotification({
      recipientId,
      senderId = null,
      type,
      title,
      message,
      relatedEntityType = null,
      relatedEntityId = null,
      eventKey = null
    }) {
      if (!Number.isSafeInteger(recipientId) || recipientId <= 0) return null;
      if (eventKey) {
        const existing = await collection().findOne({ recipientId, eventKey });
        if (existing) return { id: existing._id, duplicate: true };
      }
      const id = await allocateId('notifications');
      const createdAt = now();
      const doc = {
        _id: id,
        recipientId,
        senderId,
        type,
        title,
        message,
        relatedEntityType,
        relatedEntityId,
        isRead: false,
        createdAt,
        ...(eventKey ? { eventKey } : {})
      };
      try {
        await collection().insertOne(doc);
      } catch (error) {
        if (error?.code === 11000 && eventKey) return { duplicate: true };
        throw error;
      }
      if (typeof dispatchTransport === 'function') {
        await Promise.resolve(dispatchTransport(doc)).catch(() => {});
      }
      return { id };
    },

    async notifyMany(recipientIds, payloadBuilder) {
      const uniqueIds = [...new Set((recipientIds || []).filter((id) => Number.isSafeInteger(id) && id > 0))];
      const results = [];
      for (const recipientId of uniqueIds) {
        const payload = typeof payloadBuilder === 'function' ? payloadBuilder(recipientId) : payloadBuilder;
        if (!payload) continue;
        results.push(await this.createNotification({ ...payload, recipientId }));
      }
      return results;
    },

    listForUser(recipientId, { unreadOnly = false, limit = 100, skip = 0 } = {}) {
      const filter = { recipientId, ...(unreadOnly ? { isRead: false } : {}) };
      const cursor = collection().find(filter).sort({ createdAt: -1, _id: -1 });
      if (typeof cursor.skip === 'function' && skip > 0) cursor.skip(skip);
      if (typeof cursor.limit === 'function' && limit > 0) cursor.limit(limit);
      return cursor.toArray();
    },

    unreadCount(recipientId) {
      return collection().countDocuments({ recipientId, isRead: false });
    },

    async markRead(id, recipientId) {
      const result = await collection().updateOne(
        { _id: id, recipientId },
        { $set: { isRead: true, readAt: now() } }
      );
      return result.matchedCount === 1 ? { ok: true } : { missing: true };
    },

    async markAllRead(recipientId) {
      const result = await collection().updateMany(
        { recipientId, isRead: false },
        { $set: { isRead: true, readAt: now() } }
      );
      return { modifiedCount: result.modifiedCount ?? 0 };
    }
  };
}

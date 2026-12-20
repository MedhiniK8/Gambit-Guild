import { getMongoClient, getMongoDatabase } from '../mongoClient.js';
import { generateId } from '../idGenerator.js';

function duplicateEmailError(error) {
  if (error?.code !== 11000 || error.keyPattern?.email !== 1) return error;
  const conflict = new Error('Email already registered.');
  conflict.code = 'DUPLICATE_EMAIL';
  return conflict;
}

export function createAccountsRepository({
  getDatabase = getMongoDatabase,
  getClient = getMongoClient,
  allocateId = generateId,
  now = () => new Date()
} = {}) {
  const users = () => getDatabase().collection('users');
  const pendingRegistrations = () => getDatabase().collection('pending_registrations');
  const resetTokens = () => getDatabase().collection('password_reset_tokens');
  const invitations = () => getDatabase().collection('admin_invitations');

  async function withTransaction(operation) {
    const session = getClient().startSession();
    try {
      return await session.withTransaction(() => operation(session));
    } finally {
      await session.endSession();
    }
  }

  return {
    findUserByEmail(email) {
      return users().findOne({ email });
    },

    findUserById(id) {
      return users().findOne(
        { _id: id },
        { projection: { _id: 1, name: 1, email: 1, role: 1, emailVerifiedAt: 1 } }
      );
    },

    async upsertPendingRegistration(registration) {
      const id = await allocateId('pending_registrations');
      await pendingRegistrations().updateOne(
        { email: registration.email },
        {
          $set: {
            name: registration.name,
            email: registration.email,
            passwordHash: registration.passwordHash,
            role: registration.role,
            verificationCodeHash: registration.verificationCodeHash,
            verificationExpiresAt: registration.verificationExpiresAt,
            verificationAttempts: 0,
            lastCodeSentAt: registration.lastCodeSentAt
          },
          $setOnInsert: { _id: id, createdAt: registration.createdAt }
        },
        { upsert: true }
      );
    },

    findPendingRegistration(email) {
      return pendingRegistrations().findOne({ email });
    },

    async incrementVerificationAttempts(id) {
      await pendingRegistrations().updateOne({ _id: id }, { $inc: { verificationAttempts: 1 } });
    },

    async updatePendingVerification(id, verification) {
      await pendingRegistrations().updateOne(
        { _id: id },
        {
          $set: {
            verificationCodeHash: verification.verificationCodeHash,
            verificationExpiresAt: verification.verificationExpiresAt,
            verificationAttempts: 0,
            lastCodeSentAt: verification.lastCodeSentAt
          }
        }
      );
    },

    async createVerifiedUser(pending, verificationCodeHash) {
      const userId = await allocateId('users');
      const timestamp = now();
      try {
        return await withTransaction(async (session) => {
          const currentPending = await pendingRegistrations().findOne(
            {
              _id: pending._id,
              verificationCodeHash,
              verificationExpiresAt: { $gte: timestamp },
              verificationAttempts: { $lt: 5 }
            },
            { session }
          );
          if (!currentPending) return false;

          await users().insertOne({
            _id: userId,
            name: currentPending.name,
            email: currentPending.email,
            passwordHash: currentPending.passwordHash,
            role: currentPending.role,
            emailVerifiedAt: timestamp,
            createdAt: timestamp,
            updatedAt: timestamp
          }, { session });

          const deletion = await pendingRegistrations().deleteOne(
            {
              _id: pending._id,
              verificationCodeHash,
              verificationExpiresAt: { $gte: timestamp },
              verificationAttempts: { $lt: 5 }
            },
            { session }
          );
          if (deletion.deletedCount !== 1) {
            throw new Error('Pending registration changed during verification.');
          }
          return true;
        });
      } catch (error) {
        throw duplicateEmailError(error);
      }
    },

    async findUserPasswordHash(id) {
      const user = await users().findOne({ _id: id }, { projection: { passwordHash: 1 } });
      return user?.passwordHash;
    },

    async updateUserPassword(id, passwordHash) {
      const result = await users().updateOne(
        { _id: id },
        { $set: { passwordHash, updatedAt: now() } }
      );
      return result.matchedCount === 1;
    },

    async issuePasswordReset(email, tokenHash, expiresAt) {
      const user = await users().findOne({ email }, { projection: { _id: 1, email: 1 } });
      if (!user) return null;

      const tokenId = await allocateId('password_reset_tokens');
      const timestamp = now();
      const created = await withTransaction(async (session) => {
        const currentUser = await users().findOne(
          { _id: user._id },
          { session, projection: { _id: 1 } }
        );
        if (!currentUser) return false;

        await resetTokens().updateMany(
          { userId: user._id, usedAt: null },
          { $set: { usedAt: timestamp } },
          { session }
        );
        await resetTokens().insertOne({
          _id: tokenId,
          userId: user._id,
          tokenHash,
          expiresAt,
          usedAt: null,
          createdAt: timestamp
        }, { session });
        return true;
      });

      return created ? user : null;
    },

    async isPasswordResetValid(tokenHash) {
      const token = await resetTokens().findOne(
        { tokenHash, usedAt: null, expiresAt: { $gt: now() } },
        { projection: { _id: 1 } }
      );
      return Boolean(token);
    },

    async consumePasswordReset(tokenHash, passwordHash) {
      const timestamp = now();
      return withTransaction(async (session) => {
        const token = await resetTokens().findOne(
          { tokenHash, usedAt: null, expiresAt: { $gt: timestamp } },
          { session }
        );
        if (!token) return false;

        const claimed = await resetTokens().updateOne(
          { _id: token._id, usedAt: null, expiresAt: { $gt: timestamp } },
          { $set: { usedAt: timestamp } },
          { session }
        );
        if (claimed.matchedCount !== 1) return false;

        const updated = await users().updateOne(
          { _id: token.userId },
          { $set: { passwordHash, updatedAt: timestamp } },
          { session }
        );
        if (updated.matchedCount !== 1) {
          throw new Error('Password reset user no longer exists.');
        }
        return true;
      });
    },

    async createInvitation(invitation) {
      const invitationId = await allocateId('admin_invitations');
      const timestamp = now();
      await withTransaction(async (session) => {
        const inviter = await users().findOne(
          { _id: invitation.invitedBy },
          { session, projection: { _id: 1 } }
        );
        if (!inviter) throw new Error('Invitation inviter no longer exists.');

        await invitations().updateMany(
          { invitedEmail: invitation.invitedEmail, acceptedAt: null },
          { $set: { acceptedAt: timestamp } },
          { session }
        );
        await invitations().insertOne({
          _id: invitationId,
          invitedEmail: invitation.invitedEmail,
          invitedBy: invitation.invitedBy,
          tokenHash: invitation.tokenHash,
          expiresAt: invitation.expiresAt,
          acceptedAt: null,
          createdAt: timestamp
        }, { session });
      });
    },

    async acceptInvitation(tokenHash, email, userId) {
      const timestamp = now();
      return withTransaction(async (session) => {
        const invitation = await invitations().findOne(
          { tokenHash, invitedEmail: email, acceptedAt: null, expiresAt: { $gt: timestamp } },
          { session }
        );
        if (!invitation) return false;

        const promoted = await users().updateOne(
          { _id: userId },
          { $set: { role: 'ADMIN', updatedAt: timestamp } },
          { session }
        );
        if (promoted.matchedCount !== 1) return false;

        const accepted = await invitations().updateOne(
          { _id: invitation._id, acceptedAt: null, expiresAt: { $gt: timestamp } },
          { $set: { acceptedAt: timestamp } },
          { session }
        );
        if (accepted.matchedCount !== 1) {
          throw new Error('Invitation changed during acceptance.');
        }
        return true;
      });
    },

    async ensureOrganizer({ email, name, createPasswordHash }) {
      const timestamp = now();
      const collection = users();
      const existing = await collection.findOne({ email });
      if (existing) {
        const fieldsToSet = {};
        if (existing.role !== 'ORGANIZER') fieldsToSet.role = 'ORGANIZER';
        if (!existing.emailVerifiedAt) fieldsToSet.emailVerifiedAt = timestamp;
        if (Object.keys(fieldsToSet).length) {
          fieldsToSet.updatedAt = timestamp;
          await collection.updateOne(
            { _id: existing._id },
            { $set: fieldsToSet }
          );
        }
        return;
      }

      const user = {
        _id: await allocateId('users'),
        name,
        email,
        passwordHash: await createPasswordHash(),
        role: 'ORGANIZER',
        emailVerifiedAt: timestamp,
        createdAt: timestamp,
        updatedAt: timestamp
      };

      try {
        await collection.insertOne(user);
      } catch (error) {
        if (error?.code !== 11000) throw error;

        const updated = await collection.updateOne(
          { email },
          { $set: { role: 'ORGANIZER', emailVerifiedAt: timestamp, updatedAt: timestamp } }
        );
        if (updated.matchedCount !== 1) throw error;
      }
    }
  };
}

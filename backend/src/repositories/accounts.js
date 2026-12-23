import { getMongoClient, getMongoDatabase } from '../mongoClient.js';
import { generateId } from '../idGenerator.js';
import { ACCOUNT_ROLES, LEGACY_ROLES } from '../auth/roles.js';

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
        { projection: { _id: 1, name: 1, email: 1, role: 1, emailVerifiedAt: 1, tokenVersion: 1 } }
      );
    },

    listOrganizerIds() {
      return users().find({ role: ACCOUNT_ROLES.ORGANIZER }, { projection: { _id: 1 } }).toArray().then((docs) => docs.map((d) => d._id));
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
            tokenVersion: 0,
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
        { $set: { passwordHash, updatedAt: now() }, $inc: { tokenVersion: 1 } }
      );
      return result.matchedCount === 1;
    },

    async findUserForEmailChange(id) {
      return users().findOne(
        { _id: id },
        {
          projection: {
            _id: 1,
            name: 1,
            email: 1,
            role: 1,
            emailVerifiedAt: 1,
            tokenVersion: 1,
            pendingEmail: 1,
            pendingEmailCodeHash: 1,
            pendingEmailExpiresAt: 1,
            pendingEmailAttempts: 1,
            lastEmailChangeSentAt: 1
          }
        }
      );
    },

    async requestEmailChange(id, { newEmail, codeHash, expiresAt, sentAt }) {
      const result = await users().updateOne(
        { _id: id },
        {
          $set: {
            pendingEmail: newEmail,
            pendingEmailCodeHash: codeHash,
            pendingEmailExpiresAt: expiresAt,
            pendingEmailAttempts: 0,
            lastEmailChangeSentAt: sentAt,
            updatedAt: sentAt
          }
        }
      );
      return result.matchedCount === 1;
    },

    async incrementEmailChangeAttempts(id) {
      await users().updateOne({ _id: id }, { $inc: { pendingEmailAttempts: 1 } });
    },

    async confirmEmailChange(id, codeHash, onConfirmInSession = null) {
      const timestamp = now();
      try {
        return await withTransaction(async (session) => {
          const user = await users().findOne(
            {
              _id: id,
              pendingEmail: { $type: 'string' },
              pendingEmailCodeHash: codeHash,
              pendingEmailExpiresAt: { $gte: timestamp },
              pendingEmailAttempts: { $lt: 5 }
            },
            { session }
          );
          if (!user) return { invalid: true };
          const collision = await users().findOne(
            { email: user.pendingEmail, _id: { $ne: id } },
            { session, projection: { _id: 1 } }
          );
          if (collision) return { duplicate: true };
          const nextVersion = (Number.isSafeInteger(user.tokenVersion) && user.tokenVersion >= 0 ? user.tokenVersion : 0) + 1;
          const updated = await users().updateOne(
            { _id: id, pendingEmailCodeHash: codeHash },
            {
              $set: {
                email: user.pendingEmail,
                emailVerifiedAt: timestamp,
                tokenVersion: nextVersion,
                updatedAt: timestamp
              },
              $unset: {
                pendingEmail: '',
                pendingEmailCodeHash: '',
                pendingEmailExpiresAt: '',
                pendingEmailAttempts: '',
                lastEmailChangeSentAt: ''
              }
            },
            { session }
          );
          if (updated.matchedCount !== 1) return { invalid: true };
          const affectedLinks = typeof onConfirmInSession === 'function'
            ? await onConfirmInSession(user, session)
            : [];
          return {
            ok: true,
            affectedLinks: affectedLinks || [],
            user: {
              _id: user._id,
              id: user._id,
              name: user.name,
              email: user.pendingEmail,
              role: user.role,
              email_verified_at: timestamp,
              tokenVersion: nextVersion
            }
          };
        });
      } catch (error) {
        throw duplicateEmailError(error);
      }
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
          { $set: { passwordHash, updatedAt: timestamp }, $inc: { tokenVersion: 1 } },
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
          { $set: { role: LEGACY_ROLES.ADMIN, updatedAt: timestamp } },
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
      if (existing) return;

      const user = {
        _id: await allocateId('users'),
        name,
        email,
        passwordHash: await createPasswordHash(),
        role: ACCOUNT_ROLES.ORGANIZER,
        tokenVersion: 0,
        emailVerifiedAt: timestamp,
        createdAt: timestamp,
        updatedAt: timestamp
      };

      try {
        await collection.insertOne(user);
      } catch (error) {
        if (error?.code !== 11000) throw error;
      }
    }
  };
}

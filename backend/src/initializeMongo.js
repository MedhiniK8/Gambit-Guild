import { connectMongoClient, getMongoDatabase } from './mongoClient.js';
import { ACCOUNT_ROLES, LEGACY_ROLES } from './auth/roles.js';

const collectionNames = [
  'users',
  'pending_registrations',
  'password_reset_tokens',
  'admin_invitations',
  'tournaments',
  'tournament_assets',
  'registrations',
  'registration_documents'
  , 'parent_child_relationships', 'staff_appointments',
  'rounds',
  'round_scores',
  'standings_snapshots',
  'notifications',
  'announcements',
  'queries',
  'audit_logs',
  'retention_jobs',
  'staff_requests'
];

const indexes = [
  { collection: 'users', key: { email: 1 }, options: { unique: true, name: 'uq_users_email' } },
  { collection: 'pending_registrations', key: { email: 1 }, options: { unique: true, name: 'uq_pending_registrations_email' } },
  { collection: 'password_reset_tokens', key: { tokenHash: 1 }, options: { unique: true, name: 'uq_reset_token_hash' } },
  { collection: 'password_reset_tokens', key: { userId: 1 }, options: { name: 'idx_reset_user' } },
  { collection: 'admin_invitations', key: { tokenHash: 1 }, options: { unique: true, name: 'uq_invitation_token_hash' } },
  { collection: 'admin_invitations', key: { invitedEmail: 1 }, options: { name: 'idx_invitation_email' } },
  { collection: 'admin_invitations', key: { invitedBy: 1 }, options: { name: 'idx_invitation_inviter' } },
  { collection: 'tournaments', key: { startsAt: 1 }, options: { name: 'idx_tournament_start' } },
  { collection: 'tournaments', key: { createdBy: 1 }, options: { name: 'idx_tournament_creator' } },
  { collection: 'tournament_assets', key: { tournamentId: 1, _id: 1 }, options: { name: 'idx_assets_tournament_order' } },
  { collection: 'registrations', key: { tournamentId: 1, playerId: 1 }, options: { unique: true, name: 'uq_registration_tournament_player' } },
  { collection: 'registrations', key: { tournamentId: 1, status: 1 }, options: { name: 'idx_registration_tournament_status' } },
  { collection: 'registrations', key: { playerId: 1, createdAt: -1 }, options: { name: 'idx_registration_player_created' } },
  { collection: 'registration_documents', key: { registrationId: 1, _id: 1 }, options: { name: 'idx_registration_documents' } }
  , { collection: 'parent_child_relationships', key: { parentId: 1, childId: 1, status: 1 }, options: { name: 'uq_parent_child_active_state', unique: true, partialFilterExpression: { status: { $in: ['PENDING', 'ACTIVE'] } } } }
  , { collection: 'parent_child_relationships', key: { parentId: 1, updatedAt: -1 }, options: { name: 'idx_parent_relationships' } }
  , { collection: 'parent_child_relationships', key: { childId: 1, updatedAt: -1 }, options: { name: 'idx_child_relationships' } }
  , { collection: 'staff_appointments', key: { tournamentId: 1, accountId: 1, status: 1 }, options: { name: 'uq_staff_active_account', unique: true, partialFilterExpression: { status: 'ACTIVE' } } }
  , { collection: 'staff_appointments', key: { accountId: 1, status: 1, appointedAt: -1 }, options: { name: 'idx_staff_account_status' } }
  , { collection: 'rounds', key: { tournamentId: 1, roundNumber: 1 }, options: { unique: true, name: 'uq_round_tournament_number' } }
  , { collection: 'round_scores', key: { tournamentId: 1, participantId: 1, roundNumber: 1 }, options: { unique: true, name: 'uq_round_score_participant_round' } }
  , { collection: 'round_scores', key: { tournamentId: 1, roundNumber: 1 }, options: { name: 'idx_round_scores_round' } }
  , { collection: 'standings_snapshots', key: { tournamentId: 1, version: 1 }, options: { unique: true, name: 'uq_standings_snapshot_version' } }
  , { collection: 'standings_snapshots', key: { tournamentId: 1, publishedAt: -1 }, options: { name: 'idx_standings_published' } }
  , { collection: 'notifications', key: { recipientId: 1, isRead: 1, createdAt: -1 }, options: { name: 'idx_notifications_recipient_read' } }
  , { collection: 'notifications', key: { recipientId: 1, eventKey: 1 }, options: { unique: true, name: 'uq_notification_recipient_event', partialFilterExpression: { eventKey: { $type: 'string' } } } }
  , { collection: 'announcements', key: { tournamentId: 1, createdAt: -1 }, options: { name: 'idx_announcements_tournament' } }
  , { collection: 'queries', key: { tournamentId: 1, playerId: 1, createdAt: -1 }, options: { name: 'idx_queries_tournament_player' } }
  , { collection: 'audit_logs', key: { tournamentId: 1, timestamp: -1 }, options: { name: 'idx_audit_tournament_time' } }
  , { collection: 'audit_logs', key: { tournamentId: 1, actionType: 1, timestamp: -1 }, options: { name: 'idx_audit_tournament_action' } }
  , { collection: 'retention_jobs', key: { tournamentId: 1 }, options: { unique: true, name: 'uq_retention_tournament' } }
  , { collection: 'retention_jobs', key: { status: 1, updatedAt: -1 }, options: { name: 'idx_retention_status' } }
  , { collection: 'staff_requests', key: { tournamentId: 1, accountId: 1, kind: 1, status: 1 }, options: { name: 'uq_staff_request_pending', unique: true, partialFilterExpression: { status: 'PENDING' } } }
  , { collection: 'staff_requests', key: { accountId: 1, status: 1, createdAt: -1 }, options: { name: 'idx_staff_requests_account' } }
];

function isNamespaceExistsError(error) {
  return error?.code === 48;
}

async function migrateLegacyRoles(database) {
  const migration = { $set: { role: ACCOUNT_ROLES.CHIEF_ARBITER } };
  await database.collection('users').updateMany(
    { role: LEGACY_ROLES.CHIEF_ARBITOR },
    migration
  );
  await database.collection('pending_registrations').updateMany(
    { role: LEGACY_ROLES.CHIEF_ARBITOR },
    migration
  );
}

async function migrateRegistrationIndexes(database) {
  const collection = database.collection('registrations');
  if (typeof collection.listIndexes !== 'function') return;
  const existing = await collection.listIndexes().toArray();
  const legacy = existing.find((index) => index.name === 'uq_registration_active_player');
  if (legacy && typeof collection.dropIndex === 'function') await collection.dropIndex(legacy.name);
}

export function createMongoInitializer({
  connect = connectMongoClient,
  getDatabase = getMongoDatabase
} = {}) {
  return async function initializeMongo() {
    try {
      await connect();
    } catch (error) {
      if (
        error?.message === 'MONGODB_URI is required to use MongoDB.' ||
        error?.message === 'MONGODB_URI is invalid. Unable to create MongoDB client.'
      ) {
        throw error;
      }
      throw new Error('MongoDB initialization could not connect. Check MONGODB_URI and Atlas network access.');
    }

    let database;
    try {
      database = getDatabase();
    } catch {
      throw new Error('MongoDB initialization could not access the configured database.');
    }

    for (const name of collectionNames) {
      try {
        await database.createCollection(name);
      } catch (error) {
        if (!isNamespaceExistsError(error)) {
          throw new Error(`MongoDB initialization failed while creating collection "${name}".`);
        }
      }
    }

    await migrateRegistrationIndexes(database);

    for (const { collection, key, options } of indexes) {
      try {
        await database.collection(collection).createIndex(key, options);
      } catch (error) {
        const diagnostics = [`MongoDB initialization failed while creating index "${options.name}" on collection "${collection}".`];
        if (error?.message) diagnostics.push(`MongoDB error: ${error.message}`);
        if (error?.code !== undefined) diagnostics.push(`code=${error.code}`);
        if (error?.codeName) diagnostics.push(`codeName=${error.codeName}`);
        throw new Error(diagnostics.join(' '), { cause: error });
      }
    }

    await migrateLegacyRoles(database);
  };
}

export const initializeMongo = createMongoInitializer();

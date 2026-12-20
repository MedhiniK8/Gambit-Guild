import { MongoClient } from 'mongodb';

const databaseName = 'gambit_guild';

export function createMongoClientManager({
  getConnectionString = () => process.env.MONGODB_URI,
  createClient = (connectionString) => new MongoClient(connectionString)
} = {}) {
  let client;
  let connectionPromise;
  let closePromise;

  function getMongoClient() {
    const connectionString = String(getConnectionString() || '').trim();
    if (!connectionString) {
      throw new Error('MONGODB_URI is required to use MongoDB.');
    }

    if (!client) {
      try {
        client = createClient(connectionString);
      } catch {
        throw new Error('MONGODB_URI is invalid. Unable to create MongoDB client.');
      }
    }

    return client;
  }

  function getMongoDatabase() {
    return getMongoClient().db(databaseName);
  }

  async function connectMongoClient() {
    if (closePromise) await closePromise;

    const currentClient = getMongoClient();
    if (!connectionPromise) {
      const attempt = Promise.resolve()
        .then(() => currentClient.connect())
        .then(() => currentClient)
        .catch(() => {
          if (connectionPromise === attempt) connectionPromise = undefined;
          throw new Error('MongoDB connection failed. Check MONGODB_URI and Atlas network access.');
        });
      connectionPromise = attempt;
    }

    return connectionPromise;
  }

  function closeMongoClient() {
    if (closePromise) return closePromise;

    const currentClient = client;
    if (!currentClient) return Promise.resolve();

    const activeConnection = connectionPromise;
    const attempt = Promise.resolve().then(async () => {
      if (activeConnection) await activeConnection.catch(() => {});

      try {
        await currentClient.close();
      } catch {
        throw new Error('MongoDB client could not be closed cleanly.');
      } finally {
        if (client === currentClient) {
          client = undefined;
          connectionPromise = undefined;
        }
      }
    });

    const trackedClose = attempt.finally(() => {
      if (closePromise === trackedClose) closePromise = undefined;
    });
    closePromise = trackedClose;
    return trackedClose;
  }

  return { getMongoClient, getMongoDatabase, connectMongoClient, closeMongoClient };
}

const mongoClientManager = createMongoClientManager();

export const {
  getMongoClient,
  getMongoDatabase,
  connectMongoClient,
  closeMongoClient
} = mongoClientManager;

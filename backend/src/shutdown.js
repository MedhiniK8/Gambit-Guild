export function createShutdownHandler({ databaseReady, getServer, closeMongoClient }) {
  let shutdownPromise;

  return function shutdown() {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        await Promise.resolve(databaseReady).catch(() => {});
        const server = getServer();
        try {
          if (server) {
            await new Promise((resolve, reject) => {
              server.close((error) => error ? reject(error) : resolve());
            });
          }
        } finally {
          await closeMongoClient();
        }
      })();
    }

    return shutdownPromise;
  };
}

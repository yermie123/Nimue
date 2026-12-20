import { buildApp } from './app.js';
import { getEnv } from './env.js';
import { closeDb } from './db/client.js';

async function main(): Promise<void> {
  const env = getEnv();
  if (env.NODE_ENV === 'production' && env.APP_SECRET.startsWith('replace-me')) {
    throw new Error('APP_SECRET must be set to a strong random value in production');
  }
  const app = await buildApp();
  await app.listen({ host: env.HOST, port: env.PORT });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
      await closeDb();
      process.exit(0);
    } catch (err) {
      console.error(err);
      process.exit(1);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

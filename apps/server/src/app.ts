import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { sql } from 'drizzle-orm';
import { ZodError } from 'zod';
import { getEnv } from './env.js';
import { getDb } from './db/client.js';
import { AppError } from './lib/errors.js';
import { authRoutes } from './routes/auth.js';
import { settingsRoutes } from './routes/settings.js';
import { taskRoutes } from './routes/tasks.js';
import { calendarRoutes } from './routes/calendar.js';
import { aiRoutes } from './routes/ai.js';
import { accountRoutes } from './routes/account.js';
import { updateRoutes } from './routes/update.js';

export async function buildApp(): Promise<FastifyInstance> {
  const env = getEnv();
  const app = Fastify({
    logger:
      env.NODE_ENV === 'test' ? false : { level: env.NODE_ENV === 'production' ? 'info' : 'debug' },
    bodyLimit: 30 * 1024 * 1024,
    trustProxy: true,
  });

  await app.register(cors, {
    origin: env.WEB_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: 600,
    timeWindow: '1 minute',
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        error: { code: err.code, message: err.message },
      });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'validation_error',
          message: err.issues
            .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
            .join('; '),
        },
      });
    }
    request.log.error({ err }, 'unhandled error');
    const status =
      typeof (err as { statusCode?: number }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    return reply.status(status).send({
      error: {
        code: status >= 500 ? 'internal_error' : 'bad_request',
        message: status >= 500 ? 'Internal server error' : (err as Error).message,
      },
    });
  });

  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send({
      error: { code: 'not_found', message: `Route ${request.method} ${request.url} not found` },
    });
  });

  app.get('/api/health', async () => ({
    ok: true,
    service: 'nimue-api',
    time: new Date().toISOString(),
  }));

  app.get('/api/ready', async (request, reply) => {
    try {
      await getDb().execute(sql`select 1`);
      return { ok: true, service: 'nimue-api', time: new Date().toISOString() };
    } catch (err) {
      request.log.error({ err }, 'readiness check failed');
      return reply.status(503).send({
        ok: false,
        error: { code: 'db_unavailable', message: 'Database is not reachable' },
      });
    }
  });

  await app.register(authRoutes, { prefix: '/api' });
  await app.register(settingsRoutes, { prefix: '/api' });
  await app.register(taskRoutes, { prefix: '/api' });
  await app.register(calendarRoutes, { prefix: '/api' });
  await app.register(aiRoutes, { prefix: '/api' });
  await app.register(accountRoutes, { prefix: '/api' });
  await app.register(updateRoutes, { prefix: '/api' });

  return app;
}

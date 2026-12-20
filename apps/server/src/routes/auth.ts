import type { FastifyInstance } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import { apiTokens } from '../db/schema.js';
import {
  clearSessionCookie,
  createDeviceToken,
  createSession,
  registerUser,
  requireReauth,
  requireUser,
  revokeBearerToken,
  revokeSessionByToken,
  SESSION_COOKIE,
  setSessionCookie,
  verifyUserCredentials,
  type User,
} from '../lib/auth.js';
import { hashToken } from '../lib/crypto.js';
import { normalizeSettings } from '../lib/settings.js';
import { registerSchema, loginSchema } from '@nimue/shared';
import { notFound } from '../lib/errors.js';

export function publicUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    settings: normalizeSettings(user.settings),
    hasOpenRouterKey: Boolean(user.openrouterKeyEnc),
    openRouterKeyHint: user.openrouterKeyHint,
    createdAt: user.createdAt.toISOString(),
  };
}

const registerBodySchema = registerSchema.extend({
  client: z.enum(['web', 'android']).default('web'),
  deviceName: z.string().max(120).optional(),
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/auth/register',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = registerBodySchema.parse(request.body);
      const user = await registerUser(body.email, body.password, body.timezone);
      if (body.client === 'android') {
        const device = await createDeviceToken(user.id, body.deviceName ?? 'Android device');
        return reply.send({
          user: publicUser(user),
          deviceToken: device.token,
          deviceTokenExpiresAt: device.expiresAt.toISOString(),
        });
      }
      const session = await createSession(user.id, request.headers['user-agent']);
      setSessionCookie(reply, session.token, session.expiresAt);
      return reply.send({ user: publicUser(user) });
    },
  );

  app.post(
    '/auth/login',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = loginSchema.parse(request.body);
      const user = await verifyUserCredentials(body.email, body.password);
      if (body.client === 'android') {
        const device = await createDeviceToken(user.id, body.deviceName ?? 'Android device');
        return reply.send({
          user: publicUser(user),
          deviceToken: device.token,
          deviceTokenExpiresAt: device.expiresAt.toISOString(),
        });
      }
      const session = await createSession(user.id, request.headers['user-agent']);
      setSessionCookie(reply, session.token, session.expiresAt);
      return reply.send({ user: publicUser(user) });
    },
  );

  app.post('/auth/logout', async (request, reply) => {
    const cookie = request.cookies[SESSION_COOKIE];
    if (cookie) {
      await revokeSessionByToken(cookie);
      clearSessionCookie(reply);
    }
    const header = request.headers.authorization;
    if (header?.toLowerCase().startsWith('bearer ')) {
      const token = header.slice(7).trim();
      if (token) await revokeBearerToken(token);
    }
    return reply.send({ ok: true });
  });

  app.get('/auth/me', async (request) => {
    const user = await requireUser(request);
    return { user: publicUser(user) };
  });

  app.post(
    '/auth/verify-password',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request) => {
      const user = await requireUser(request);
      const body = z.object({ password: z.string().min(1).max(200) }).parse(request.body);
      await requireReauth(user, body.password);
      return { ok: true };
    },
  );

  app.get('/auth/devices', async (request) => {
    const user = await requireUser(request);
    const rows = await getDb()
      .select({
        id: apiTokens.id,
        deviceName: apiTokens.deviceName,
        tokenPrefix: apiTokens.tokenPrefix,
        lastUsedAt: apiTokens.lastUsedAt,
        expiresAt: apiTokens.expiresAt,
        createdAt: apiTokens.createdAt,
      })
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, user.id), isNull(apiTokens.revokedAt)));
    return {
      devices: rows.map((r) => ({
        ...r,
        lastUsedAt: r.lastUsedAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
        createdAt: r.createdAt.toISOString(),
      })),
    };
  });

  app.delete('/auth/devices/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const [row] = await getDb()
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, user.id)))
      .returning({ id: apiTokens.id });
    if (!row) throw notFound('Device token not found');
    return { ok: true };
  });

  app.post('/auth/device-token', async (request) => {
    const user = await requireUser(request);
    const body = z.object({ deviceName: z.string().max(120).optional() }).parse(request.body ?? {});
    const device = await createDeviceToken(user.id, body.deviceName ?? 'Android device');
    return {
      deviceToken: device.token,
      deviceTokenExpiresAt: device.expiresAt.toISOString(),
      id: device.id,
    };
  });

  void hashToken;
}

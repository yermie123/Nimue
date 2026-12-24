import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { openrouterKeySchema, userSettingsPatchSchema, userSettingsSchema } from '@nimue/shared';
import { getDb } from '../db/client.js';
import { users } from '../db/schema.js';
import {
  requireUser,
  resolveAiConfig,
  resolveOptionalAiConfig,
  setEncryptedOpenRouterKey,
} from '../lib/auth.js';
import { encryptSecret } from '../lib/crypto.js';
import { normalizeSettings } from '../lib/settings.js';
import { listCatalogModels, verifyOpenRouterKey } from '../lib/openrouter.js';
import { publicUser } from './auth.js';

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/settings', async (request) => {
    const user = await requireUser(request);
    return {
      settings: normalizeSettings(user.settings),
      hasOpenRouterKey: Boolean(user.openrouterKeyEnc),
      openRouterKeyHint: user.openrouterKeyHint,
      openRouterKeyUpdatedAt: user.openrouterKeyUpdatedAt?.toISOString() ?? null,
    };
  });

  app.patch('/settings', async (request) => {
    const user = await requireUser(request);
    const patch = userSettingsPatchSchema.parse(request.body ?? {});
    const current = normalizeSettings(user.settings);
    const merged = userSettingsSchema.parse({
      ...current,
      ...patch,
      quietHours: { ...current.quietHours, ...(patch.quietHours ?? {}) },
      reviewSchedule: { ...current.reviewSchedule, ...(patch.reviewSchedule ?? {}) },
      periodicNotifications: {
        ...current.periodicNotifications,
        ...(patch.periodicNotifications ?? {}),
      },
    });
    const [updated] = await getDb()
      .update(users)
      .set({ settings: merged, updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();
    return {
      settings: normalizeSettings(updated?.settings),
      user: updated ? publicUser(updated) : null,
    };
  });

  app.put('/settings/openrouter-key', async (request) => {
    const user = await requireUser(request);
    const body = openrouterKeySchema.parse(request.body);
    const encrypted = encryptSecret(body.key);
    await setEncryptedOpenRouterKey(user.id, body.key, encrypted);
    const [updated] = await getDb().select().from(users).where(eq(users.id, user.id)).limit(1);
    return {
      ok: true,
      hasOpenRouterKey: true,
      openRouterKeyHint: updated?.openrouterKeyHint ?? null,
    };
  });

  app.delete('/settings/openrouter-key', async (request) => {
    const user = await requireUser(request);
    await getDb()
      .update(users)
      .set({
        openrouterKeyEnc: null,
        openrouterKeyHint: null,
        openrouterKeyUpdatedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));
    return { ok: true, hasOpenRouterKey: false };
  });

  app.post('/settings/verify-key', async (request) => {
    const user = await requireUser(request);
    const ai = resolveAiConfig(user);
    const result = await verifyOpenRouterKey(ai.apiKey);
    return result;
  });

  app.get('/models', async (request) => {
    const user = await requireUser(request);
    const query = z
      .object({ kind: z.enum(['chat', 'tts', 'stt']).default('chat') })
      .parse(request.query ?? {});
    const ai = resolveOptionalAiConfig(user);
    const models = await listCatalogModels(query.kind, ai?.apiKey);
    return { kind: query.kind, models };
  });
}

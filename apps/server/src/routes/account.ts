import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gt, or } from 'drizzle-orm';
import { z } from 'zod';
import { dangerPasswordSchema } from '@nimue/shared';
import { getDb } from '../db/client.js';
import {
  aiUsage,
  categories,
  clarifications,
  conversations,
  events,
  memories,
  messages,
  pendingActions,
  systemEvents,
  tasks,
} from '../db/schema.js';
import { requireReauth, requireUser, resolveAiConfig } from '../lib/auth.js';
import { notFound } from '../lib/errors.js';
import { normalizeSettings } from '../lib/settings.js';
import { maybeCondenseConversation } from '../lib/ai/condense.js';
import { recordSystemEvent, getUsageSummary } from '../lib/usage.js';
import {
  toCategoryDto,
  toClarificationDto,
  toEventDto,
  toMemoryDto,
  toPendingActionDto,
  toSystemEventDto,
  toTaskDto,
  toUsageDto,
} from '../lib/serialize.js';

export async function accountRoutes(app: FastifyInstance): Promise<void> {
  // ---- Sync --------------------------------------------------------------
  app.get('/sync', async (request) => {
    const user = await requireUser(request);
    const query = z.object({ since: z.string().datetime().optional() }).parse(request.query ?? {});
    const since = query.since ? new Date(query.since) : new Date(0);
    const db = getDb();
    const now = new Date();

    const [catRows, taskRows, eventRows, clarRows, actionRows] = await Promise.all([
      db
        .select()
        .from(categories)
        .where(and(eq(categories.userId, user.id), gt(categories.updatedAt, since))),
      db
        .select()
        .from(tasks)
        .where(and(eq(tasks.userId, user.id), gt(tasks.updatedAt, since))),
      db
        .select()
        .from(events)
        .where(and(eq(events.userId, user.id), gt(events.updatedAt, since))),
      db
        .select()
        .from(clarifications)
        .where(
          and(
            eq(clarifications.userId, user.id),
            or(gt(clarifications.createdAt, since), gt(clarifications.resolvedAt, since)),
          ),
        ),
      db
        .select()
        .from(pendingActions)
        .where(and(eq(pendingActions.userId, user.id), eq(pendingActions.status, 'pending'))),
    ]);

    return {
      serverTime: now.toISOString(),
      settings: normalizeSettings(user.settings),
      categories: catRows.map(toCategoryDto),
      tasks: taskRows.map(toTaskDto),
      events: eventRows.map(toEventDto),
      clarifications: clarRows.map(toClarificationDto),
      pendingActions: actionRows.map(toPendingActionDto),
    };
  });

  // ---- Usage & visibility ------------------------------------------------
  app.get('/usage', async (request) => {
    const user = await requireUser(request);
    const query = z
      .object({ days: z.coerce.number().int().min(1).max(365).default(30) })
      .parse(request.query ?? {});
    const summary = await getUsageSummary(user.id, query.days);
    const recent = await getDb()
      .select()
      .from(aiUsage)
      .where(eq(aiUsage.userId, user.id))
      .orderBy(desc(aiUsage.createdAt))
      .limit(100);
    return { summary, recent: recent.map(toUsageDto) };
  });

  app.get('/memories', async (request) => {
    const user = await requireUser(request);
    const query = z
      .object({ conversationId: z.string().uuid().optional() })
      .parse(request.query ?? {});
    const rows = await getDb()
      .select()
      .from(memories)
      .where(
        and(
          eq(memories.userId, user.id),
          query.conversationId ? eq(memories.conversationId, query.conversationId) : undefined,
        ),
      )
      .orderBy(desc(memories.createdAt))
      .limit(300);
    return { memories: rows.map(toMemoryDto) };
  });

  app.delete('/memories/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const [row] = await getDb()
      .delete(memories)
      .where(and(eq(memories.id, id), eq(memories.userId, user.id)))
      .returning({ id: memories.id });
    if (!row) throw notFound('Memory not found');
    return { ok: true };
  });

  app.get('/system-events', async (request) => {
    const user = await requireUser(request);
    const query = z
      .object({ limit: z.coerce.number().int().min(1).max(300).default(100) })
      .parse(request.query ?? {});
    const rows = await getDb()
      .select()
      .from(systemEvents)
      .where(eq(systemEvents.userId, user.id))
      .orderBy(desc(systemEvents.createdAt))
      .limit(query.limit);
    return { events: rows.map(toSystemEventDto) };
  });

  // ---- Danger zone (password re-entry required) --------------------------
  app.post('/danger/condense', async (request) => {
    const user = await requireUser(request);
    const body = dangerPasswordSchema
      .extend({ conversationId: z.string().uuid().optional() })
      .parse(request.body);
    await requireReauth(user, body.password);
    resolveAiConfig(user);

    const convs = body.conversationId
      ? await getDb()
          .select({ id: conversations.id })
          .from(conversations)
          .where(and(eq(conversations.id, body.conversationId), eq(conversations.userId, user.id)))
      : await getDb()
          .select({ id: conversations.id })
          .from(conversations)
          .where(eq(conversations.userId, user.id));

    if (body.conversationId && convs.length === 0) {
      throw notFound('Conversation not found');
    }

    const results = [];
    for (const conv of convs) {
      const res = await maybeCondenseConversation(user, conv.id, { force: true });
      results.push({ conversationId: conv.id, ...res });
    }
    return { results };
  });

  app.post('/danger/clear-history', async (request) => {
    const user = await requireUser(request);
    const body = dangerPasswordSchema.parse(request.body);
    await requireReauth(user, body.password);
    const db = getDb();

    const msgCountRows = await db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.userId, user.id));
    const convCountRows = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.userId, user.id));
    const memCountRows = await db
      .select({ id: memories.id })
      .from(memories)
      .where(eq(memories.userId, user.id));

    await db.delete(conversations).where(eq(conversations.userId, user.id));
    await db.delete(memories).where(eq(memories.userId, user.id));
    await db
      .update(pendingActions)
      .set({ status: 'cancelled', resolvedAt: new Date() })
      .where(and(eq(pendingActions.userId, user.id), eq(pendingActions.status, 'pending')));

    await recordSystemEvent(user.id, 'history_deleted', {
      deletedConversations: convCountRows.length,
      deletedMessages: msgCountRows.length,
      deletedMemories: memCountRows.length,
    });
    return {
      ok: true,
      deletedConversations: convCountRows.length,
      deletedMessages: msgCountRows.length,
      deletedMemories: memCountRows.length,
    };
  });
}

import type { FastifyInstance } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import {
  clarificationCreateSchema,
  clarificationUpdateSchema,
  eventCreateSchema,
  eventUpdateSchema,
} from '@nimue/shared';
import { getDb } from '../db/client.js';
import { categories } from '../db/schema.js';
import { requireUser } from '../lib/auth.js';
import {
  createEventRecord,
  deleteEventRecord,
  getEventOrThrow,
  listEvents,
  updateEventRecord,
} from '../lib/calendar.js';
import {
  createClarificationRecord,
  getClarificationOrThrow,
  listClarifications,
  updateClarificationRecord,
} from '../lib/clarifications.js';
import { createTaskRecord } from '../lib/tasks.js';
import { toClarificationDto, toEventDto, toTaskDto } from '../lib/serialize.js';

const promoteClarificationSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().max(20000).optional(),
  categoryId: z.string().uuid().nullable().optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  dueAt: z.string().datetime().nullable().optional(),
  scheduledStart: z.string().datetime().nullable().optional(),
  scheduledEnd: z.string().datetime().nullable().optional(),
  recurrenceRule: z.string().max(500).nullable().optional(),
});

async function validCategoryId(userId: string, categoryId: string | null | undefined) {
  if (!categoryId) return null;
  const [cat] = await getDb()
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.id, categoryId),
        eq(categories.userId, userId),
        isNull(categories.deletedAt),
      ),
    )
    .limit(1);
  return cat ? categoryId : null;
}

export async function calendarRoutes(app: FastifyInstance): Promise<void> {
  // ---- Standalone calendar events ---------------------------------------
  app.get('/events', async (request) => {
    const user = await requireUser(request);
    const rows = await listEvents(user.id);
    return { events: rows.map(toEventDto) };
  });

  app.post('/events', async (request) => {
    const user = await requireUser(request);
    const body = eventCreateSchema.parse(request.body);
    body.categoryId = await validCategoryId(user.id, body.categoryId);
    const event = await createEventRecord(user.id, body);
    return { event: toEventDto(event) };
  });

  app.get('/events/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const event = await getEventOrThrow(user.id, id);
    return { event: toEventDto(event) };
  });

  app.patch('/events/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const patch = eventUpdateSchema.parse(request.body ?? {});
    if (patch.categoryId !== undefined) {
      patch.categoryId = await validCategoryId(user.id, patch.categoryId);
    }
    const event = await updateEventRecord(user.id, id, patch);
    return { event: toEventDto(event) };
  });

  app.delete('/events/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    await deleteEventRecord(user.id, id);
    return { ok: true };
  });

  // ---- Clarifications (Clarify / Inbox / Triage) ------------------------
  app.get('/clarifications', async (request) => {
    const user = await requireUser(request);
    const rows = await listClarifications(user.id);
    return { clarifications: rows.map(toClarificationDto) };
  });

  app.post('/clarifications', async (request) => {
    const user = await requireUser(request);
    const body = clarificationCreateSchema.parse(request.body);
    const row = await createClarificationRecord(user.id, body.rawText);
    return { clarification: toClarificationDto(row) };
  });

  app.patch('/clarifications/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const body = clarificationUpdateSchema.parse(request.body ?? {});
    const row = await updateClarificationRecord(user.id, id, body);
    return { clarification: toClarificationDto(row) };
  });

  app.delete('/clarifications/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    await getClarificationOrThrow(user.id, id);
    const row = await updateClarificationRecord(user.id, id, { status: 'dismissed' });
    return { clarification: toClarificationDto(row) };
  });

  app.post('/clarifications/:id/promote', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const body = promoteClarificationSchema.parse(request.body ?? {});
    const clarification = await getClarificationOrThrow(user.id, id);
    if (clarification.status === 'promoted' && clarification.resolvedTaskId) {
      return { clarification: toClarificationDto(clarification), alreadyPromoted: true };
    }
    const categoryId = await validCategoryId(user.id, body.categoryId);
    const task = await createTaskRecord(
      user.id,
      {
        title: body.title ?? clarification.rawText.slice(0, 300),
        description: body.description ?? clarification.rawText,
        categoryId,
        priority: body.priority ?? 'medium',
        dueAt: body.dueAt ?? null,
        scheduledStart: body.scheduledStart ?? null,
        scheduledEnd: body.scheduledEnd ?? null,
        allDay: false,
        recurrenceRule: body.recurrenceRule ?? null,
        recurrenceTimezone: null,
        reminderSpec: [],
        highlighted: false,
        source: 'clarify',
      },
      { actor: 'user' },
    );
    const updated = await updateClarificationRecord(user.id, id, {
      status: 'promoted',
      resolvedTaskId: task.id,
    });
    return { clarification: toClarificationDto(updated), task: toTaskDto(task) };
  });
}

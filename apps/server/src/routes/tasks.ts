import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  categoryCreateSchema,
  categoryUpdateSchema,
  taskCreateSchema,
  taskUpdateSchema,
} from '@nimue/shared';
import { getDb } from '../db/client.js';
import { categories, taskEvents, tasks } from '../db/schema.js';
import { conflict, notFound } from '../lib/errors.js';
import { requireUser } from '../lib/auth.js';
import {
  completeTaskRecord,
  createTaskRecord,
  deleteTaskRecord,
  getTaskOrThrow,
  listTaskEvents,
  listTasks,
  reopenTaskRecord,
  updateTaskRecord,
} from '../lib/tasks.js';
import { toCategoryDto, toTaskDto, toTaskEventDto } from '../lib/serialize.js';
import { generateReminderMessages } from '../lib/reminder-message.js';

export async function taskRoutes(app: FastifyInstance): Promise<void> {
  // ---- Tasks -------------------------------------------------------------
  app.get('/tasks', async (request) => {
    const user = await requireUser(request);
    const rows = await listTasks(user.id);
    return { tasks: rows.map(toTaskDto) };
  });

  app.get('/tasks/events', async (request) => {
    const user = await requireUser(request);
    const query = z
      .object({ limit: z.coerce.number().int().min(1).max(300).default(100) })
      .parse(request.query ?? {});
    const rows = await listTaskEvents(user.id, query.limit);
    return { events: rows.map(toTaskEventDto) };
  });

  app.post('/tasks', async (request) => {
    const user = await requireUser(request);
    const body = taskCreateSchema.parse(request.body);
    if (body.categoryId) {
      const [cat] = await getDb()
        .select({ id: categories.id })
        .from(categories)
        .where(
          and(
            eq(categories.id, body.categoryId),
            eq(categories.userId, user.id),
            isNull(categories.deletedAt),
          ),
        )
        .limit(1);
      if (!cat) body.categoryId = null;
    }
    const task = await createTaskRecord(user.id, body, { actor: 'user' });
    return { task: toTaskDto(task) };
  });

  app.get('/tasks/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const task = await getTaskOrThrow(user.id, id);
    const evs = await getDb()
      .select()
      .from(taskEvents)
      .where(and(eq(taskEvents.taskId, id), eq(taskEvents.userId, user.id)))
      .orderBy(desc(taskEvents.createdAt))
      .limit(100);
    return { task: toTaskDto(task), events: evs.map(toTaskEventDto) };
  });

  app.patch('/tasks/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const patch = taskUpdateSchema.parse(request.body ?? {});
    const task = await updateTaskRecord(user.id, id, patch, 'user');
    return { task: toTaskDto(task) };
  });

  app.delete('/tasks/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    await deleteTaskRecord(user.id, id, 'user');
    return { ok: true };
  });

  app.post('/tasks/:id/complete', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const body = z
      .object({ occurrenceKey: z.string().max(40).optional() })
      .parse(request.body ?? {});
    const task = await completeTaskRecord(user.id, id, 'user', body.occurrenceKey);
    return { task: toTaskDto(task) };
  });

  app.post('/tasks/:id/reopen', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const task = await reopenTaskRecord(user.id, id, 'user');
    return { task: toTaskDto(task) };
  });

  app.get('/tasks/:id/events', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    await getTaskOrThrow(user.id, id);
    const rows = await getDb()
      .select()
      .from(taskEvents)
      .where(and(eq(taskEvents.taskId, id), eq(taskEvents.userId, user.id)))
      .orderBy(desc(taskEvents.createdAt))
      .limit(200);
    return { events: rows.map(toTaskEventDto) };
  });

  app.post('/tasks/:id/reminder-message', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const task = await getTaskOrThrow(user.id, id);
    const messages = await generateReminderMessages(user.id, {
      kind: 'task',
      id: task.id,
      title: task.title,
      when: task.dueAt ?? task.scheduledStart ?? null,
    });
    if (messages.length > 0) {
      await getDb()
        .update(tasks)
        .set({
          reminderMessage: messages[0] ?? null,
          reminderMessages: messages,
          updatedAt: new Date(),
        })
        .where(eq(tasks.id, task.id));
    }
    return { reminderMessage: messages[0] ?? null, reminderMessages: messages };
  });

  // ---- Categories --------------------------------------------------------
  app.get('/categories', async (request) => {
    const user = await requireUser(request);
    const rows = await getDb()
      .select()
      .from(categories)
      .where(and(eq(categories.userId, user.id), isNull(categories.deletedAt)))
      .orderBy(categories.sortOrder, categories.name);
    return { categories: rows.map(toCategoryDto) };
  });

  app.post('/categories', async (request) => {
    const user = await requireUser(request);
    const body = categoryCreateSchema.parse(request.body);
    const [existing] = await getDb()
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.userId, user.id),
          isNull(categories.deletedAt),
          eq(sql`lower(${categories.name})`, body.name.toLowerCase()),
        ),
      )
      .limit(1);
    if (existing) throw conflict('A category with that name already exists');
    const [row] = await getDb()
      .insert(categories)
      .values({
        userId: user.id,
        name: body.name,
        color: body.color,
        icon: body.icon,
        sortOrder: body.sortOrder,
      })
      .returning();
    if (!row) throw new Error('Failed to create category');
    return { category: toCategoryDto(row) };
  });

  app.patch('/categories/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const body = categoryUpdateSchema.parse(request.body ?? {});
    const [existing] = await getDb()
      .select()
      .from(categories)
      .where(
        and(eq(categories.id, id), eq(categories.userId, user.id), isNull(categories.deletedAt)),
      )
      .limit(1);
    if (!existing) throw notFound('Category not found');
    const [row] = await getDb()
      .update(categories)
      .set({
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.color !== undefined ? { color: body.color } : {}),
        ...(body.icon !== undefined ? { icon: body.icon } : {}),
        ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(categories.id, id), eq(categories.userId, user.id)))
      .returning();
    if (!row) throw new Error('Failed to update category');
    return { category: toCategoryDto(row) };
  });

  app.delete('/categories/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const db = getDb();
    const [existing] = await db
      .select()
      .from(categories)
      .where(
        and(eq(categories.id, id), eq(categories.userId, user.id), isNull(categories.deletedAt)),
      )
      .limit(1);
    if (!existing) throw notFound('Category not found');
    const now = new Date();
    await db
      .update(tasks)
      .set({ categoryId: null, updatedAt: now })
      .where(and(eq(tasks.categoryId, id), eq(tasks.userId, user.id)));
    await db
      .update(categories)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(categories.id, id), eq(categories.userId, user.id)));
    return { ok: true };
  });
}

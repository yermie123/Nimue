import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import type { taskCreateSchema, taskUpdateSchema } from '@nimue/shared';
import type { z } from 'zod';
import { getDb } from '../db/client.js';
import { taskEvents, taskOccurrences, tasks } from '../db/schema.js';
import { notFound } from './errors.js';
import { maybeFillReminderMessage } from './reminder-message.js';

export type TaskRow = InferSelectModel<typeof tasks>;
export type TaskCreateInput = z.infer<typeof taskCreateSchema>;
export type TaskUpdateInput = z.infer<typeof taskUpdateSchema>;

const toDate = (value: string | null | undefined): Date | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return new Date(value);
};

export function taskSnapshot(t: TaskRow): Record<string, unknown> {
  return {
    title: t.title,
    description: t.description,
    categoryId: t.categoryId,
    status: t.status,
    priority: t.priority,
    dueAt: t.dueAt?.toISOString() ?? null,
    scheduledStart: t.scheduledStart?.toISOString() ?? null,
    scheduledEnd: t.scheduledEnd?.toISOString() ?? null,
    allDay: t.allDay,
    recurrenceRule: t.recurrenceRule,
    recurrenceTimezone: t.recurrenceTimezone,
    reminderSpec: t.reminderSpec,
    highlighted: t.highlighted,
  };
}

function changedFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const changedBefore: Record<string, unknown> = {};
  const changedAfter: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      changedBefore[key] = before[key];
      changedAfter[key] = after[key];
    }
  }
  return { before: changedBefore, after: changedAfter };
}

export async function getTaskOrThrow(userId: string, taskId: string): Promise<TaskRow> {
  const [task] = await getDb()
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId), isNull(tasks.deletedAt)))
    .limit(1);
  if (!task) throw notFound('Task not found');
  return task;
}

export async function listTasks(userId: string): Promise<TaskRow[]> {
  return getDb()
    .select()
    .from(tasks)
    .where(and(eq(tasks.userId, userId), isNull(tasks.deletedAt)))
    .orderBy(desc(tasks.highlighted), desc(tasks.updatedAt));
}

export async function listTaskEvents(userId: string, limit = 100) {
  return getDb()
    .select()
    .from(taskEvents)
    .where(eq(taskEvents.userId, userId))
    .orderBy(desc(taskEvents.createdAt))
    .limit(limit);
}

export async function createTaskRecord(
  userId: string,
  input: TaskCreateInput,
  opts: { actor: 'user' | 'ai' | 'system'; aiConfidence?: number | null } = { actor: 'user' },
): Promise<TaskRow> {
  const db = getDb();
  const [task] = await db
    .insert(tasks)
    .values({
      userId,
      title: input.title,
      description: input.description ?? '',
      categoryId: input.categoryId ?? null,
      priority: input.priority ?? 'medium',
      dueAt: toDate(input.dueAt) ?? null,
      scheduledStart: toDate(input.scheduledStart) ?? null,
      scheduledEnd: toDate(input.scheduledEnd) ?? null,
      allDay: input.allDay ?? false,
      recurrenceRule: input.recurrenceRule ?? null,
      recurrenceTimezone: input.recurrenceTimezone ?? null,
      reminderSpec: input.reminderSpec ?? [],
      highlighted: input.highlighted ?? false,
      source: input.source ?? 'manual',
      aiConfidence: opts.aiConfidence ?? null,
    })
    .returning();
  if (!task) throw new Error('Failed to create task');
  await db.insert(taskEvents).values({
    userId,
    taskId: task.id,
    actor: opts.actor,
    kind: 'created',
    before: null,
    after: taskSnapshot(task),
  });
  void maybeFillReminderMessage(userId, task).catch((err) =>
    console.error('[reminders] task message generation failed', err),
  );
  return task;
}

export async function updateTaskRecord(
  userId: string,
  taskId: string,
  patch: TaskUpdateInput,
  actor: 'user' | 'ai' | 'system' = 'user',
  note?: string,
): Promise<TaskRow> {
  const db = getDb();
  const existing = await getTaskOrThrow(userId, taskId);
  const before = taskSnapshot(existing);

  const values: Partial<typeof tasks.$inferInsert> = { updatedAt: new Date() };
  if (patch.title !== undefined) values.title = patch.title;
  if (patch.description !== undefined) values.description = patch.description;
  if (patch.categoryId !== undefined) values.categoryId = patch.categoryId;
  if (patch.priority !== undefined) values.priority = patch.priority;
  if (patch.dueAt !== undefined) values.dueAt = toDate(patch.dueAt) ?? null;
  if (patch.scheduledStart !== undefined)
    values.scheduledStart = toDate(patch.scheduledStart) ?? null;
  if (patch.scheduledEnd !== undefined) values.scheduledEnd = toDate(patch.scheduledEnd) ?? null;
  if (patch.allDay !== undefined) values.allDay = patch.allDay;
  if (patch.recurrenceRule !== undefined) values.recurrenceRule = patch.recurrenceRule;
  if (patch.recurrenceTimezone !== undefined) values.recurrenceTimezone = patch.recurrenceTimezone;
  if (patch.reminderSpec !== undefined) {
    values.reminderSpec = patch.reminderSpec;
    values.reminderMessage = null;
    values.reminderMessages = [];
  }
  if (patch.highlighted !== undefined) values.highlighted = patch.highlighted;
  if (patch.source !== undefined) values.source = patch.source;
  if (
    patch.title !== undefined ||
    patch.dueAt !== undefined ||
    patch.scheduledStart !== undefined
  ) {
    if (patch.reminderSpec === undefined) {
      values.reminderMessage = null;
      values.reminderMessages = [];
    }
  }
  if (patch.status !== undefined) {
    values.status = patch.status;
    if (patch.status === 'done') values.completedAt = new Date();
    else if (patch.status === 'todo') values.completedAt = null;
  }

  const [updated] = await db
    .update(tasks)
    .set(values)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
    .returning();
  if (!updated) throw new Error('Failed to update task');

  const afterSnap = taskSnapshot(updated);
  const diff = changedFields(before, afterSnap);
  if (Object.keys(diff.after).length > 0) {
    await db.insert(taskEvents).values({
      userId,
      taskId,
      actor,
      kind: patch.status === 'done' && before.status !== 'done' ? 'completed' : 'edited',
      before: diff.before,
      after: diff.after,
      note: note ?? null,
    });
  }
  if (updated.reminderSpec.length > 0) {
    void maybeFillReminderMessage(userId, updated).catch((err) =>
      console.error('[reminders] task message generation failed', err),
    );
  }
  return updated;
}

export function occurrenceKeyFor(date = new Date(), timezone?: string | null): string {
  try {
    const tz = timezone || 'UTC';
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
    return formatted;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export async function completeTaskRecord(
  userId: string,
  taskId: string,
  actor: 'user' | 'ai' | 'system' = 'user',
  occurrenceKey?: string,
): Promise<TaskRow> {
  const db = getDb();
  const existing = await getTaskOrThrow(userId, taskId);
  const key = occurrenceKey ?? occurrenceKeyFor(new Date(), existing.recurrenceTimezone);

  if (existing.recurrenceRule) {
    await db
      .insert(taskOccurrences)
      .values({ userId, taskId, occurrenceKey: key, status: 'done' })
      .onConflictDoUpdate({
        target: [taskOccurrences.taskId, taskOccurrences.occurrenceKey],
        set: { status: 'done', completedAt: new Date() },
      });
    await db
      .update(tasks)
      .set({ updatedAt: new Date() })
      .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)));
    await db.insert(taskEvents).values({
      userId,
      taskId,
      actor,
      kind: 'completed',
      before: null,
      after: { occurrenceKey: key },
      note: 'Recurring occurrence completed',
    });
    return getTaskOrThrow(userId, taskId);
  }

  return updateTaskRecord(userId, taskId, { status: 'done' }, actor, `Completed occurrence ${key}`);
}

export async function reopenTaskRecord(
  userId: string,
  taskId: string,
  actor: 'user' | 'ai' | 'system' = 'user',
): Promise<TaskRow> {
  return updateTaskRecord(userId, taskId, { status: 'todo' }, actor, 'Reopened');
}

export async function deleteTaskRecord(
  userId: string,
  taskId: string,
  actor: 'user' | 'ai' | 'system' = 'user',
): Promise<void> {
  const db = getDb();
  const existing = await getTaskOrThrow(userId, taskId);
  const now = new Date();
  await db
    .update(tasks)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)));
  await db.insert(taskEvents).values({
    userId,
    taskId,
    actor,
    kind: 'deleted',
    before: taskSnapshot(existing),
    after: null,
  });
}

export async function countOpenTasks(userId: string): Promise<number> {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)::int` })
    .from(tasks)
    .where(and(eq(tasks.userId, userId), isNull(tasks.deletedAt), eq(tasks.status, 'todo')));
  return Number(row?.count ?? 0);
}

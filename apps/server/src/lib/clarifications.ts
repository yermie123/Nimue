import { and, desc, eq } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { clarifications } from '../db/schema.js';
import { notFound } from './errors.js';

export type ClarificationRow = InferSelectModel<typeof clarifications>;

export async function listClarifications(userId: string): Promise<ClarificationRow[]> {
  return getDb()
    .select()
    .from(clarifications)
    .where(eq(clarifications.userId, userId))
    .orderBy(desc(clarifications.createdAt));
}

export async function createClarificationRecord(
  userId: string,
  rawText: string,
  aiNotes?: string | null,
): Promise<ClarificationRow> {
  const [row] = await getDb()
    .insert(clarifications)
    .values({ userId, rawText, aiNotes: aiNotes ?? null })
    .returning();
  if (!row) throw new Error('Failed to create clarification');
  return row;
}

export async function getClarificationOrThrow(
  userId: string,
  id: string,
): Promise<ClarificationRow> {
  const [row] = await getDb()
    .select()
    .from(clarifications)
    .where(and(eq(clarifications.id, id), eq(clarifications.userId, userId)))
    .limit(1);
  if (!row) throw notFound('Clarification not found');
  return row;
}

export async function updateClarificationRecord(
  userId: string,
  id: string,
  patch: {
    status?: 'pending' | 'promoted' | 'dismissed';
    aiNotes?: string | null;
    resolvedTaskId?: string | null;
  },
): Promise<ClarificationRow> {
  await getClarificationOrThrow(userId, id);
  const values: Partial<typeof clarifications.$inferInsert> = {};
  if (patch.status !== undefined) {
    values.status = patch.status;
    if (patch.status === 'promoted' || patch.status === 'dismissed') {
      values.resolvedAt = new Date();
    } else {
      values.resolvedAt = null;
    }
  }
  if (patch.aiNotes !== undefined) values.aiNotes = patch.aiNotes;
  if (patch.resolvedTaskId !== undefined) values.resolvedTaskId = patch.resolvedTaskId;
  const [row] = await getDb()
    .update(clarifications)
    .set(values)
    .where(and(eq(clarifications.id, id), eq(clarifications.userId, userId)))
    .returning();
  if (!row) throw new Error('Failed to update clarification');
  return row;
}

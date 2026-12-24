import { and, desc, eq, isNull } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import type { eventCreateSchema, eventUpdateSchema } from '@nimue/shared';
import type { z } from 'zod';
import { getDb } from '../db/client.js';
import { events } from '../db/schema.js';
import { notFound } from './errors.js';
import { generateReminderMessages } from './reminder-message.js';

export type EventRow = InferSelectModel<typeof events>;
export type EventCreateInput = z.infer<typeof eventCreateSchema>;
export type EventUpdateInput = z.infer<typeof eventUpdateSchema>;

const toDate = (value: string | null | undefined): Date | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return new Date(value);
};

export async function listEvents(userId: string): Promise<EventRow[]> {
  return getDb()
    .select()
    .from(events)
    .where(and(eq(events.userId, userId), isNull(events.deletedAt)))
    .orderBy(desc(events.startsAt));
}

export async function getEventOrThrow(userId: string, eventId: string): Promise<EventRow> {
  const [event] = await getDb()
    .select()
    .from(events)
    .where(and(eq(events.id, eventId), eq(events.userId, userId), isNull(events.deletedAt)))
    .limit(1);
  if (!event) throw notFound('Event not found');
  return event;
}

async function fillEventReminder(userId: string, event: EventRow): Promise<void> {
  if (event.reminderSpec.length === 0 || event.reminderMessages.length > 0) return;
  const generated = await generateReminderMessages(userId, {
    kind: 'event',
    id: event.id,
    title: event.title,
    when: event.startsAt,
  });
  if (generated.length > 0) {
    await getDb()
      .update(events)
      .set({ reminderMessage: generated[0] ?? null, reminderMessages: generated })
      .where(eq(events.id, event.id));
  }
}

export async function createEventRecord(
  userId: string,
  input: EventCreateInput,
): Promise<EventRow> {
  const [event] = await getDb()
    .insert(events)
    .values({
      userId,
      categoryId: input.categoryId ?? null,
      title: input.title,
      description: input.description ?? '',
      location: input.location ?? null,
      startsAt: toDate(input.startsAt) as Date,
      endsAt: toDate(input.endsAt) ?? null,
      allDay: input.allDay ?? false,
      recurrenceRule: input.recurrenceRule ?? null,
      recurrenceTimezone: input.recurrenceTimezone ?? null,
      reminderSpec: input.reminderSpec ?? [],
    })
    .returning();
  if (!event) throw new Error('Failed to create event');
  void fillEventReminder(userId, event).catch((err) =>
    console.error('[reminders] event message generation failed', err),
  );
  return event;
}

export async function updateEventRecord(
  userId: string,
  eventId: string,
  patch: EventUpdateInput,
): Promise<EventRow> {
  await getEventOrThrow(userId, eventId);
  const values: Partial<typeof events.$inferInsert> = { updatedAt: new Date() };
  if (patch.title !== undefined) values.title = patch.title;
  if (patch.description !== undefined) values.description = patch.description;
  if (patch.location !== undefined) values.location = patch.location;
  if (patch.startsAt !== undefined) values.startsAt = toDate(patch.startsAt) as Date;
  if (patch.endsAt !== undefined) values.endsAt = toDate(patch.endsAt) ?? null;
  if (patch.allDay !== undefined) values.allDay = patch.allDay;
  if (patch.categoryId !== undefined) values.categoryId = patch.categoryId;
  if (patch.recurrenceRule !== undefined) values.recurrenceRule = patch.recurrenceRule;
  if (patch.recurrenceTimezone !== undefined) values.recurrenceTimezone = patch.recurrenceTimezone;
  if (patch.reminderSpec !== undefined) {
    values.reminderSpec = patch.reminderSpec;
    values.reminderMessage = null;
    values.reminderMessages = [];
  } else if (patch.title !== undefined || patch.startsAt !== undefined) {
    values.reminderMessage = null;
    values.reminderMessages = [];
  }
  const [event] = await getDb()
    .update(events)
    .set(values)
    .where(and(eq(events.id, eventId), eq(events.userId, userId)))
    .returning();
  if (!event) throw new Error('Failed to update event');
  void fillEventReminder(userId, event).catch((err) =>
    console.error('[reminders] event message generation failed', err),
  );
  return event;
}

export async function deleteEventRecord(userId: string, eventId: string): Promise<void> {
  await getEventOrThrow(userId, eventId);
  const now = new Date();
  await getDb()
    .update(events)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(events.id, eventId), eq(events.userId, userId)));
}

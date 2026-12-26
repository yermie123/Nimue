import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../../db/client.js';
import { categories, pendingActions } from '../../db/schema.js';
import { generateId } from '../crypto.js';
import { notFound, badRequest } from '../errors.js';
import type { User } from '../auth.js';
import { userSettings } from '../auth.js';
import type { OpenRouterTool } from '../openrouter.js';
import {
  createEventRecord,
  deleteEventRecord,
  getEventOrThrow,
  updateEventRecord,
} from '../calendar.js';
import {
  createClarificationRecord,
  getClarificationOrThrow,
  updateClarificationRecord,
} from '../clarifications.js';
import {
  completeTaskRecord,
  createTaskRecord,
  deleteTaskRecord,
  getTaskOrThrow,
  updateTaskRecord,
} from '../tasks.js';
import type { ReminderSpec } from '@nimue/shared';

const reminderOffsetsSchema = z.array(z.number().int().min(0).max(525600)).max(10).optional();

const createTaskArgsSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(20000).optional(),
  categoryId: z.string().uuid().nullish(),
  categoryName: z.string().max(80).nullish(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  dueAt: z.string().datetime().nullish(),
  scheduledStart: z.string().datetime().nullish(),
  scheduledEnd: z.string().datetime().nullish(),
  allDay: z.boolean().optional(),
  recurrenceRule: z.string().max(500).nullish(),
  reminderOffsets: reminderOffsetsSchema,
  highlighted: z.boolean().optional(),
});

const updateTaskArgsSchema = z.object({
  taskId: z.string().uuid(),
  patch: z.object({
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().max(20000).optional(),
    categoryId: z.string().uuid().nullish(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
    dueAt: z.string().datetime().nullish(),
    scheduledStart: z.string().datetime().nullish(),
    scheduledEnd: z.string().datetime().nullish(),
    allDay: z.boolean().optional(),
    recurrenceRule: z.string().max(500).nullish(),
    reminderOffsets: reminderOffsetsSchema,
    highlighted: z.boolean().optional(),
    status: z.enum(['todo', 'done', 'cancelled']).optional(),
  }),
  reason: z.string().max(500).optional(),
});

const completeTaskArgsSchema = z.object({
  taskId: z.string().uuid(),
  occurrenceKey: z.string().max(40).optional(),
});

const deleteArgsSchema = z.object({
  taskId: z.string().uuid().optional(),
  eventId: z.string().uuid().optional(),
  reason: z.string().max(500).optional(),
});

const createEventArgsSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(20000).optional(),
  location: z.string().max(300).nullish(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().nullish(),
  allDay: z.boolean().optional(),
  categoryId: z.string().uuid().nullish(),
  categoryName: z.string().max(80).nullish(),
  recurrenceRule: z.string().max(500).nullish(),
  reminderOffsets: reminderOffsetsSchema,
});

const updateEventArgsSchema = z.object({
  eventId: z.string().uuid(),
  patch: z.object({
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().max(20000).optional(),
    location: z.string().max(300).nullish(),
    startsAt: z.string().datetime().optional(),
    endsAt: z.string().datetime().nullish(),
    allDay: z.boolean().optional(),
    categoryId: z.string().uuid().nullish(),
    recurrenceRule: z.string().max(500).nullish(),
    reminderOffsets: reminderOffsetsSchema,
  }),
  reason: z.string().max(500).optional(),
});

const setTaskRemindersArgsSchema = z.object({
  taskId: z.string().uuid(),
  reminderOffsets: z.array(z.number().int().min(0).max(525600)).max(10),
  reason: z.string().max(500).optional(),
});

const setEventRemindersArgsSchema = z.object({
  eventId: z.string().uuid(),
  reminderOffsets: z.array(z.number().int().min(0).max(525600)).max(10),
  reason: z.string().max(500).optional(),
});

const addClarificationArgsSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  note: z.string().max(2000).nullish(),
});

const promoteClarificationArgsSchema = z.object({
  clarificationId: z.string().uuid(),
  title: z.string().trim().min(1).max(300),
  description: z.string().max(20000).optional(),
  categoryId: z.string().uuid().nullish(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  dueAt: z.string().datetime().nullish(),
  scheduledStart: z.string().datetime().nullish(),
  scheduledEnd: z.string().datetime().nullish(),
  recurrenceRule: z.string().max(500).nullish(),
  reminderOffsets: reminderOffsetsSchema,
});

const taskFieldsSchema = {
  title: { type: 'string', description: 'Short task title (simple list line).' },
  description: {
    type: 'string',
    description: 'Detailed description kept under the hood for the AI and task detail view.',
  },
  categoryId: { type: 'string', description: 'Existing category UUID if known.' },
  categoryName: { type: 'string', description: 'Existing category name if id unknown.' },
  priority: { type: 'string', enum: ['low', 'medium', 'high'] },
  dueAt: { type: 'string', description: 'ISO-8601 deadline datetime.' },
  scheduledStart: { type: 'string', description: 'ISO-8601 planned start datetime.' },
  scheduledEnd: { type: 'string', description: 'ISO-8601 planned end datetime.' },
  allDay: { type: 'boolean' },
  recurrenceRule: {
    type: 'string',
    description: 'RFC 5545 RRULE without DTSTART, e.g. FREQ=DAILY or FREQ=WEEKLY;BYDAY=MO,WE',
  },
  reminderOffsets: {
    type: 'array',
    items: { type: 'integer' },
    description:
      'Reminder offsets in minutes before the due/scheduled time (e.g. [0,10,60,1440]). Requires dueAt or scheduledStart to fire. Pass [] to remove all reminders; omit for none.',
  },
  highlighted: { type: 'boolean' },
} as const;

export const AI_TOOLS: OpenRouterTool[] = [
  {
    type: 'function',
    function: {
      name: 'create_task',
      description:
        'Create a task. Applied immediately. Use for concrete tasks the user wants to add, edit into existence, or promote from Clarify.',
      parameters: {
        type: 'object',
        properties: {
          ...taskFieldsSchema,
          categoryName: { type: 'string', description: 'Existing category name if id unknown.' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_task',
      description:
        'Propose changes to an existing task. This stages a pending action that the user must confirm; do not claim it is already changed.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'Task UUID from the current task list.' },
          patch: {
            type: 'object',
            properties: {
              ...taskFieldsSchema,
              status: { type: 'string', enum: ['todo', 'done', 'cancelled'] },
            },
          },
          reason: { type: 'string' },
        },
        required: ['taskId', 'patch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'complete_task',
      description:
        'Propose marking a task (or one recurring occurrence) as done. Stages a pending action needing user confirmation.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          occurrenceKey: {
            type: 'string',
            description: 'Optional YYYY-MM-DD for a specific recurring occurrence.',
          },
        },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_task',
      description: 'Propose deleting a task. Stages a pending action needing user confirmation.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_event',
      description:
        'Create a standalone calendar event (meeting, appointment). Applied immediately.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          location: { type: 'string' },
          startsAt: { type: 'string', description: 'ISO-8601 start datetime.' },
          endsAt: { type: 'string', description: 'ISO-8601 end datetime.' },
          allDay: { type: 'boolean' },
          categoryId: { type: 'string' },
          categoryName: { type: 'string' },
          recurrenceRule: { type: 'string' },
          reminderOffsets: {
            type: 'array',
            items: { type: 'integer' },
            description:
              'Reminder offsets in minutes before startsAt (e.g. [0,10,60]). Pass [] to remove all reminders.',
          },
        },
        required: ['title', 'startsAt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_task_reminders',
      description:
        'Set, change, or remove notifications/reminders for an existing task. Use reminderOffsets in minutes before the due/scheduled time, or [] to remove all reminders. Stages a pending action needing user confirmation.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'Task UUID from the current task list.' },
          reminderOffsets: {
            type: 'array',
            items: { type: 'integer' },
            description:
              'Minutes before the due/scheduled time (e.g. [0, 10, 60, 1440]). Empty [] removes all reminders.',
          },
          reason: { type: 'string' },
        },
        required: ['taskId', 'reminderOffsets'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_event_reminders',
      description:
        'Set, change, or remove notifications/reminders for an existing calendar event. Use reminderOffsets in minutes before the event start, or [] to remove all reminders. Stages a pending action needing user confirmation.',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string', description: 'Event UUID from the current calendar context.' },
          reminderOffsets: {
            type: 'array',
            items: { type: 'integer' },
            description:
              'Minutes before the event start (e.g. [0, 10, 60]). Empty [] removes all reminders.',
          },
          reason: { type: 'string' },
        },
        required: ['eventId', 'reminderOffsets'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_event',
      description:
        'Propose changes to a calendar event. Stages a pending action needing confirmation.',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string' },
          patch: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              description: { type: 'string' },
              location: { type: 'string' },
              startsAt: { type: 'string' },
              endsAt: { type: 'string' },
              allDay: { type: 'boolean' },
              categoryId: { type: 'string' },
              recurrenceRule: { type: 'string' },
              reminderOffsets: {
                type: 'array',
                items: { type: 'integer' },
                description:
                  'Replacement reminder offsets in minutes before startsAt. Pass [] to remove all reminders.',
              },
            },
          },
          reason: { type: 'string' },
        },
        required: ['eventId', 'patch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_event',
      description:
        'Propose deleting a calendar event. Stages a pending action needing confirmation.',
      parameters: {
        type: 'object',
        properties: { eventId: { type: 'string' }, reason: { type: 'string' } },
        required: ['eventId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_clarification',
      description:
        'Save a vague or quick phrase to the Clarify list (also called Inbox or Triage) for later discussion. Applied immediately.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          note: { type: 'string', description: 'Short AI note about what needs clarifying.' },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'promote_clarification',
      description:
        'Turn a pending Clarify item into a proper task. Applied immediately and marks the clarification promoted.',
      parameters: {
        type: 'object',
        properties: {
          clarificationId: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          categoryId: { type: 'string' },
          priority: { type: 'string', enum: ['low', 'medium', 'high'] },
          dueAt: { type: 'string' },
          scheduledStart: { type: 'string' },
          scheduledEnd: { type: 'string' },
          recurrenceRule: { type: 'string' },
          reminderOffsets: { type: 'array', items: { type: 'integer' } },
        },
        required: ['clarificationId', 'title'],
      },
    },
  },
];

export function buildReminderSpec(offsets: number[] | undefined | null): ReminderSpec[] {
  if (!offsets || offsets.length === 0) return [];
  return offsets.slice(0, 10).map((offsetMinutes) => ({
    id: generateId(),
    mode: 'relative' as const,
    offsetMinutes: Math.max(0, Math.round(offsetMinutes)),
    label: offsetMinutes === 0 ? 'At time' : `${offsetMinutes} min before`,
  }));
}

function describeReminderOffsets(offsets: number[]): string {
  if (offsets.length === 0) return 'no reminders';
  return [...offsets]
    .sort((a, b) => a - b)
    .map((offset) => (offset === 0 ? 'at time' : `${offset} min before`))
    .join(', ');
}

export async function resolveCategoryId(
  userId: string,
  categoryId?: string | null,
  categoryName?: string | null,
): Promise<string | null> {
  const rows = await getDb()
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(eq(categories.userId, userId));
  if (categoryId && rows.some((r) => r.id === categoryId)) return categoryId;
  if (categoryName) {
    const wanted = categoryName.trim().toLowerCase();
    const match = rows.find((r) => r.name.toLowerCase() === wanted);
    if (match) return match.id;
  }
  return null;
}

function parseArgs<T>(schema: z.ZodType<T>, raw: string): T {
  let json: unknown;
  try {
    json = JSON.parse(raw || '{}');
  } catch {
    throw badRequest('Tool arguments were not valid JSON');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw badRequest(`Invalid tool arguments: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
  }
  return parsed.data;
}

function describeTaskChange(existing: { title: string }, patch: Record<string, unknown>): string {
  const parts: string[] = [];
  const label: Record<string, string> = {
    title: 'title',
    description: 'description',
    categoryId: 'category',
    priority: 'priority',
    dueAt: 'due date',
    scheduledStart: 'start time',
    scheduledEnd: 'end time',
    allDay: 'all-day',
    recurrenceRule: 'recurrence',
    reminderOffsets: 'reminders',
    reminderSpec: 'reminders',
    highlighted: 'highlighted',
    status: 'status',
  };
  for (const key of Object.keys(patch)) {
    parts.push(label[key] ?? key);
  }
  return `Update task "${existing.title}" (${parts.join(', ') || 'no fields'})`;
}

async function stageAction(
  user: User,
  conversationId: string | null,
  toolName: string,
  toolArgs: Record<string, unknown>,
  summary: string,
): Promise<Record<string, unknown>> {
  const [row] = await getDb()
    .insert(pendingActions)
    .values({ userId: user.id, conversationId, toolName, toolArgs, summary })
    .returning();
  return {
    status: 'pending_confirmation',
    actionId: row?.id,
    summary,
    confirmation: `Proposed: ${summary}. Confirm or reject it in the app.`,
    message:
      'This change is waiting for the user to confirm it in the app. Tell the user what you propose and that they can confirm or reject it.',
  };
}

export function summarizeToolConfirmations(results: Record<string, unknown>[]): string | null {
  if (results.length === 0) return null;
  const parts: string[] = [];
  for (const result of results) {
    if (result.status !== 'applied' && result.status !== 'pending_confirmation') return null;
    if (typeof result.confirmation !== 'string' || !result.confirmation.trim()) return null;
    parts.push(result.confirmation.trim());
  }
  return parts.join(' ');
}

export async function executeToolCall(
  user: User,
  conversationId: string | null,
  name: string,
  rawArgs: string,
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'create_task': {
      const args = parseArgs(createTaskArgsSchema, rawArgs);
      const categoryId = await resolveCategoryId(user.id, args.categoryId, args.categoryName);
      const task = await createTaskRecord(
        user.id,
        {
          title: args.title,
          description: args.description ?? '',
          categoryId,
          priority: args.priority ?? 'medium',
          dueAt: args.dueAt ?? null,
          scheduledStart: args.scheduledStart ?? null,
          scheduledEnd: args.scheduledEnd ?? null,
          allDay: args.allDay ?? false,
          recurrenceRule: args.recurrenceRule ?? null,
          recurrenceTimezone: args.recurrenceRule ? userSettings(user).timezone : null,
          reminderSpec: buildReminderSpec(args.reminderOffsets),
          highlighted: args.highlighted ?? false,
          source: 'chat',
        },
        { actor: 'ai' },
      );
      return {
        status: 'applied',
        taskId: task.id,
        title: task.title,
        confirmation: `Added task “${task.title}”.`,
      };
    }
    case 'update_task': {
      const args = parseArgs(updateTaskArgsSchema, rawArgs);
      const existing = await getTaskOrThrow(user.id, args.taskId);
      const patch = { ...args.patch };
      if (patch.reminderOffsets !== undefined) {
        (patch as Record<string, unknown>).reminderSpec = buildReminderSpec(patch.reminderOffsets);
        delete (patch as Record<string, unknown>).reminderOffsets;
      }
      if (patch.categoryId !== undefined) {
        patch.categoryId = await resolveCategoryId(user.id, patch.categoryId);
      }
      return stageAction(
        user,
        conversationId,
        name,
        { taskId: args.taskId, patch, reason: args.reason },
        describeTaskChange(existing, patch as Record<string, unknown>),
      );
    }
    case 'set_task_reminders': {
      const args = parseArgs(setTaskRemindersArgsSchema, rawArgs);
      const existing = await getTaskOrThrow(user.id, args.taskId);
      const summary =
        args.reminderOffsets.length === 0
          ? `Remove all reminders from task “${existing.title}”`
          : `Set reminders for task “${existing.title}” (${describeReminderOffsets(args.reminderOffsets)})`;
      return stageAction(
        user,
        conversationId,
        'update_task',
        {
          taskId: args.taskId,
          patch: { reminderSpec: buildReminderSpec(args.reminderOffsets) },
          reason: args.reason,
        },
        summary,
      );
    }
    case 'set_event_reminders': {
      const args = parseArgs(setEventRemindersArgsSchema, rawArgs);
      const existing = await getEventOrThrow(user.id, args.eventId);
      const summary =
        args.reminderOffsets.length === 0
          ? `Remove all reminders from event “${existing.title}”`
          : `Set reminders for event “${existing.title}” (${describeReminderOffsets(args.reminderOffsets)})`;
      return stageAction(
        user,
        conversationId,
        'update_event',
        {
          eventId: args.eventId,
          patch: { reminderSpec: buildReminderSpec(args.reminderOffsets) },
          reason: args.reason,
        },
        summary,
      );
    }
    case 'complete_task': {
      const args = parseArgs(completeTaskArgsSchema, rawArgs);
      const existing = await getTaskOrThrow(user.id, args.taskId);
      return stageAction(
        user,
        conversationId,
        name,
        { taskId: args.taskId, occurrenceKey: args.occurrenceKey },
        `Mark task "${existing.title}" as done${
          args.occurrenceKey ? ` (occurrence ${args.occurrenceKey})` : ''
        }`,
      );
    }
    case 'delete_task': {
      const args = parseArgs(deleteArgsSchema, rawArgs);
      if (!args.taskId) throw badRequest('taskId is required');
      const existing = await getTaskOrThrow(user.id, args.taskId);
      return stageAction(
        user,
        conversationId,
        name,
        { taskId: args.taskId, reason: args.reason },
        `Delete task "${existing.title}"`,
      );
    }
    case 'create_event': {
      const args = parseArgs(createEventArgsSchema, rawArgs);
      const categoryId = await resolveCategoryId(user.id, args.categoryId, args.categoryName);
      const event = await createEventRecord(user.id, {
        title: args.title,
        description: args.description ?? '',
        location: args.location ?? null,
        startsAt: args.startsAt,
        endsAt: args.endsAt ?? null,
        allDay: args.allDay ?? false,
        categoryId,
        recurrenceRule: args.recurrenceRule ?? null,
        recurrenceTimezone: args.recurrenceRule ? userSettings(user).timezone : null,
        reminderSpec: buildReminderSpec(args.reminderOffsets),
      });
      return {
        status: 'applied',
        eventId: event.id,
        title: event.title,
        confirmation: `Added event “${event.title}”.`,
      };
    }
    case 'update_event': {
      const args = parseArgs(updateEventArgsSchema, rawArgs);
      const existing = await getEventOrThrow(user.id, args.eventId);
      const patch = { ...args.patch };
      if (patch.reminderOffsets !== undefined) {
        (patch as Record<string, unknown>).reminderSpec = buildReminderSpec(patch.reminderOffsets);
        delete (patch as Record<string, unknown>).reminderOffsets;
      }
      if (patch.categoryId !== undefined) {
        patch.categoryId = await resolveCategoryId(user.id, patch.categoryId);
      }
      return stageAction(
        user,
        conversationId,
        name,
        { eventId: args.eventId, patch, reason: args.reason },
        `Update event "${existing.title}"`,
      );
    }
    case 'delete_event': {
      const args = parseArgs(deleteArgsSchema, rawArgs);
      if (!args.eventId) throw badRequest('eventId is required');
      const existing = await getEventOrThrow(user.id, args.eventId);
      return stageAction(
        user,
        conversationId,
        name,
        { eventId: args.eventId, reason: args.reason },
        `Delete event "${existing.title}"`,
      );
    }
    case 'add_clarification': {
      const args = parseArgs(addClarificationArgsSchema, rawArgs);
      const row = await createClarificationRecord(user.id, args.text, args.note ?? null);
      return {
        status: 'applied',
        clarificationId: row.id,
        confirmation: `Saved to Clarify: “${args.text.slice(0, 160)}”.`,
      };
    }
    case 'promote_clarification': {
      const args = parseArgs(promoteClarificationArgsSchema, rawArgs);
      const clarification = await getClarificationOrThrow(user.id, args.clarificationId);
      const categoryId = await resolveCategoryId(user.id, args.categoryId);
      const task = await createTaskRecord(
        user.id,
        {
          title: args.title,
          description: args.description ?? clarification.rawText,
          categoryId,
          priority: args.priority ?? 'medium',
          dueAt: args.dueAt ?? null,
          scheduledStart: args.scheduledStart ?? null,
          scheduledEnd: args.scheduledEnd ?? null,
          allDay: false,
          recurrenceRule: args.recurrenceRule ?? null,
          recurrenceTimezone: args.recurrenceRule ? userSettings(user).timezone : null,
          reminderSpec: buildReminderSpec(args.reminderOffsets),
          highlighted: false,
          source: 'clarify',
        },
        { actor: 'ai' },
      );
      await updateClarificationRecord(user.id, clarification.id, {
        status: 'promoted',
        resolvedTaskId: task.id,
      });
      return {
        status: 'applied',
        taskId: task.id,
        clarificationId: clarification.id,
        confirmation: `Turned the Clarify note into task “${task.title}”.`,
      };
    }
    default:
      return { status: 'error', message: `Unknown tool: ${name}` };
  }
}

export async function confirmPendingAction(
  user: User,
  actionId: string,
): Promise<Record<string, unknown>> {
  const db = getDb();
  const [action] = await db
    .select()
    .from(pendingActions)
    .where(and(eq(pendingActions.id, actionId), eq(pendingActions.userId, user.id)))
    .limit(1);
  if (!action) throw notFound('Pending action not found');
  if (action.status !== 'pending') throw badRequest(`Action is already ${action.status}`);

  const args = action.toolArgs;
  let result: Record<string, unknown>;

  switch (action.toolName) {
    case 'update_task': {
      const patch = (args.patch ?? {}) as Record<string, unknown>;
      const updated = await updateTaskRecord(
        user.id,
        String(args.taskId),
        patch as Parameters<typeof updateTaskRecord>[2],
        'ai',
        typeof args.reason === 'string' ? args.reason : undefined,
      );
      result = { taskId: updated.id, title: updated.title };
      break;
    }
    case 'complete_task': {
      const updated = await completeTaskRecord(
        user.id,
        String(args.taskId),
        'ai',
        typeof args.occurrenceKey === 'string' ? args.occurrenceKey : undefined,
      );
      result = { taskId: updated.id, title: updated.title };
      break;
    }
    case 'delete_task': {
      await deleteTaskRecord(user.id, String(args.taskId), 'ai');
      result = { taskId: args.taskId, deleted: true };
      break;
    }
    case 'update_event': {
      const patch = (args.patch ?? {}) as Record<string, unknown>;
      const updated = await updateEventRecord(
        user.id,
        String(args.eventId),
        patch as Parameters<typeof updateEventRecord>[2],
      );
      result = { eventId: updated.id, title: updated.title };
      break;
    }
    case 'delete_event': {
      await deleteEventRecord(user.id, String(args.eventId));
      result = { eventId: args.eventId, deleted: true };
      break;
    }
    default:
      throw badRequest(`Action type ${action.toolName} cannot be confirmed`);
  }

  const [updatedRow] = await db
    .update(pendingActions)
    .set({ status: 'confirmed', result, resolvedAt: new Date() })
    .where(eq(pendingActions.id, actionId))
    .returning();
  return { action: updatedRow, result };
}

export async function rejectPendingAction(user: User, actionId: string) {
  const db = getDb();
  const [updated] = await db
    .update(pendingActions)
    .set({ status: 'rejected', resolvedAt: new Date() })
    .where(
      and(
        eq(pendingActions.id, actionId),
        eq(pendingActions.userId, user.id),
        eq(pendingActions.status, 'pending'),
      ),
    )
    .returning();
  if (!updated) throw notFound('Pending action not found or already resolved');
  return updated;
}

export async function listPendingActions(userId: string) {
  return getDb()
    .select()
    .from(pendingActions)
    .where(and(eq(pendingActions.userId, userId), eq(pendingActions.status, 'pending')))
    .orderBy(pendingActions.createdAt);
}

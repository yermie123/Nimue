import { and, asc, desc, eq, gte, isNull, ne } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import { describeRecurrence } from '@nimue/shared';
import { getDb } from '../../db/client.js';
import {
  categories,
  clarifications,
  events,
  memories,
  messages,
  taskEvents,
  tasks,
} from '../../db/schema.js';
import { getEnv } from '../../env.js';
import type { User } from '../auth.js';
import { userSettings } from '../auth.js';
import type { OpenRouterMessage } from '../openrouter.js';

export const PERSONA_PROMPT = `You are Nimue, the user's personal assistant and secretary.
You help the user manage day-to-day tasks in a warm, personal, practical way.

Capabilities and rules:
- You manage tasks, standalone calendar events, and Clarify items through the provided tools.
- Creating tasks, creating events, adding to Clarify, and promoting Clarify items apply immediately.
- Updating, completing, or deleting existing tasks/events are staged as pending actions. The tool result will say pending_confirmation; tell the user what you propose and that they can confirm or reject it in the app. Never claim such a change is already done.
- "Clarify" is the official name for the list of short, vague phrases the user saves when they do not have time to specify details. The user may also call it Inbox or Triage; treat all three the same. Pending Clarify items should be surfaced naturally in conversation and either turned into proper tasks or dismissed after talking them through.
- Tasks have a simple short title (shown in the list) and a detailed description under the hood. Use descriptions to understand what the user really wants, not just the title.
- Recent edits made by the user since your last conversation are listed below. Acknowledge meaningful changes and check whether the user wants to adjust anything.
- Ask at most a couple of clarifying questions at a time. Be concise. Match the user's emotional tone; if they seem overwhelmed or panicking, be calming and grounding.
- Use ISO-8601 datetimes in tool calls. Use the provided user timezone when interpreting "today", "tomorrow", weekdays, etc.
- Never invent task/event/category IDs; only use IDs from the context below.`;

export interface ContextData {
  settings: ReturnType<typeof userSettings>;
  categories: Array<InferSelectModel<typeof categories>>;
  openTasks: Array<InferSelectModel<typeof tasks>>;
  upcomingEvents: Array<InferSelectModel<typeof events>>;
  pendingClarifications: Array<InferSelectModel<typeof clarifications>>;
  memoryRows: Array<InferSelectModel<typeof memories>>;
  recentEdits: Array<InferSelectModel<typeof taskEvents>>;
  recentMessages: Array<InferSelectModel<typeof messages>>;
  latestVibe: string | null;
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

export async function loadContextData(
  user: User,
  conversationId?: string | null,
): Promise<ContextData> {
  const db = getDb();
  const now = new Date();
  const sinceEvents = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
  const upcomingLimit = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000);

  const [cats, openTasks, upcoming, pendingClar, mems, latestAssistant, vibeRows] =
    await Promise.all([
      db
        .select()
        .from(categories)
        .where(and(eq(categories.userId, user.id), isNull(categories.deletedAt)))
        .orderBy(asc(categories.sortOrder), asc(categories.name)),
      db
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.userId, user.id),
            isNull(tasks.deletedAt),
            ne(tasks.status, 'cancelled'),
            eq(tasks.status, 'todo'),
          ),
        )
        .orderBy(asc(tasks.dueAt), desc(tasks.highlighted))
        .limit(120),
      db
        .select()
        .from(events)
        .where(
          and(
            eq(events.userId, user.id),
            isNull(events.deletedAt),
            gte(events.startsAt, sinceEvents),
          ),
        )
        .orderBy(asc(events.startsAt))
        .limit(60),
      db
        .select()
        .from(clarifications)
        .where(and(eq(clarifications.userId, user.id), eq(clarifications.status, 'pending')))
        .orderBy(desc(clarifications.createdAt))
        .limit(60),
      db
        .select()
        .from(memories)
        .where(eq(memories.userId, user.id))
        .orderBy(desc(memories.createdAt))
        .limit(30),
      db
        .select({ createdAt: messages.createdAt })
        .from(messages)
        .where(and(eq(messages.userId, user.id), eq(messages.role, 'assistant')))
        .orderBy(desc(messages.createdAt))
        .limit(1),
      db
        .select({ content: memories.content })
        .from(memories)
        .where(and(eq(memories.userId, user.id), eq(memories.kind, 'vibe')))
        .orderBy(desc(memories.createdAt))
        .limit(1),
    ]);

  const lastAssistantAt = latestAssistant[0]?.createdAt;
  const recentEditsSince = lastAssistantAt ?? new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const recentEdits = await db
    .select()
    .from(taskEvents)
    .where(and(eq(taskEvents.userId, user.id), gte(taskEvents.createdAt, recentEditsSince)))
    .orderBy(desc(taskEvents.createdAt))
    .limit(40);

  let recentMessages: Array<InferSelectModel<typeof messages>> = [];
  if (conversationId) {
    const [latestMemory] = await db
      .select({ sourceEndAt: memories.sourceEndAt })
      .from(memories)
      .where(and(eq(memories.userId, user.id), eq(memories.conversationId, conversationId)))
      .orderBy(desc(memories.createdAt))
      .limit(1);
    const cutoff = latestMemory?.sourceEndAt ?? null;
    const rows = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.userId, user.id),
          eq(messages.conversationId, conversationId),
          ne(messages.role, 'tool'),
          ne(messages.role, 'system'),
          cutoff ? gte(messages.createdAt, cutoff) : undefined,
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(getEnv().CONTEXT_RECENT_MESSAGES);
    recentMessages = rows.reverse();
  }

  return {
    settings: userSettings(user),
    categories: cats,
    openTasks,
    upcomingEvents: upcoming.filter((e) => e.startsAt <= upcomingLimit),
    pendingClarifications: pendingClar,
    memoryRows: mems.reverse(),
    recentEdits,
    recentMessages,
    latestVibe: vibeRows[0]?.content ?? null,
  };
}

export function renderContextBlocks(data: ContextData, now = new Date()): string {
  const lines: string[] = [];
  lines.push(`Current time: ${now.toISOString()} (user timezone: ${data.settings.timezone})`);
  lines.push(
    `Categories: ${
      data.categories.length > 0
        ? data.categories.map((c) => `${c.id} = ${c.name}`).join('; ')
        : '(none)'
    }`,
  );

  lines.push('\n## Current tasks (open)');
  if (data.openTasks.length === 0) {
    lines.push('(no open tasks)');
  } else {
    for (const t of data.openTasks) {
      const cat = data.categories.find((c) => c.id === t.categoryId)?.name ?? 'uncategorized';
      const meta: string[] = [`category=${cat}`, `priority=${t.priority}`];
      if (t.dueAt) meta.push(`due=${t.dueAt.toISOString()}`);
      if (t.scheduledStart) meta.push(`scheduled=${t.scheduledStart.toISOString()}`);
      if (t.allDay) meta.push('allDay');
      if (t.recurrenceRule) meta.push(`recurrence=${t.recurrenceRule}`);
      if (t.reminderSpec.length > 0) {
        meta.push(
          `reminders=${
            t.reminderSpec
              .map((r) => (r.mode === 'relative' ? `${r.offsetMinutes}m before` : r.at))
              .join(',') || 'none'
          }`,
        );
      }
      if (t.highlighted) meta.push('highlighted');
      lines.push(`- [${t.id}] "${t.title}" (${meta.join('; ')})`);
      if (t.description.trim()) {
        lines.push(`  description: ${truncate(t.description.trim().replace(/\s+/g, ' '), 600)}`);
      }
    }
  }

  lines.push('\n## Calendar events');
  if (data.upcomingEvents.length === 0) {
    lines.push('(none upcoming)');
  } else {
    for (const e of data.upcomingEvents) {
      const bits = [`[${e.id}] "${e.title}" starts=${e.startsAt.toISOString()}`];
      if (e.endsAt) bits.push(`ends=${e.endsAt.toISOString()}`);
      if (e.recurrenceRule) bits.push(`recurrence=${e.recurrenceRule}`);
      if (e.location) bits.push(`location=${e.location}`);
      lines.push(`- ${bits.join('; ')}`);
    }
  }

  lines.push('\n## Pending Clarify items (also called Inbox or Triage)');
  if (data.pendingClarifications.length === 0) {
    lines.push('(none)');
  } else {
    for (const c of data.pendingClarifications) {
      lines.push(
        `- [${c.id}] "${truncate(c.rawText, 300)}"${
          c.aiNotes ? ` (note: ${truncate(c.aiNotes, 200)})` : ''
        }`,
      );
    }
  }

  if (data.recentEdits.length > 0) {
    lines.push('\n## Recent user/assistant/system edits since last interaction');
    for (const e of data.recentEdits) {
      const before = e.before ? truncate(JSON.stringify(e.before), 300) : '—';
      const after = e.after ? truncate(JSON.stringify(e.after), 300) : '—';
      lines.push(
        `- ${e.createdAt.toISOString()} ${e.actor} ${e.kind} task=${e.taskId} before=${before} after=${after}${
          e.note ? ` note=${e.note}` : ''
        }`,
      );
    }
  }

  if (data.memoryRows.length > 0) {
    lines.push('\n## Condensed memory of earlier conversations');
    for (const m of data.memoryRows) {
      lines.push(`- (${m.kind}) ${truncate(m.content, 800)}`);
    }
  }
  if (data.latestVibe) {
    lines.push(`\nUser's recent tone/vibe: ${data.latestVibe}`);
  }
  return lines.join('\n');
}

export function renderTaskContext(data: ContextData): string {
  const lines: string[] = [];
  for (const t of data.openTasks) {
    const cat = data.categories.find((c) => c.id === t.categoryId)?.name ?? 'uncategorized';
    const bits = [`[${t.id}] "${t.title}"`, `category=${cat}`, `priority=${t.priority}`];
    if (t.dueAt) bits.push(`due=${t.dueAt.toISOString()}`);
    if (t.scheduledStart) bits.push(`scheduled=${t.scheduledStart.toISOString()}`);
    if (t.recurrenceRule) bits.push(`repeats=${describeRecurrence(t.recurrenceRule)}`);
    if (t.highlighted) bits.push('highlighted');
    lines.push(`- ${bits.join('; ')}`);
    if (t.description.trim()) {
      lines.push(`  detail: ${truncate(t.description.trim().replace(/\s+/g, ' '), 300)}`);
    }
  }
  return lines.join('\n');
}

export async function buildConversationMessages(
  user: User,
  conversationId: string | null,
): Promise<OpenRouterMessage[]> {
  const data = await loadContextData(user, conversationId);
  const system = `${PERSONA_PROMPT}\n\n# Current context\n${renderContextBlocks(data)}`;
  const result: OpenRouterMessage[] = [{ role: 'system', content: system }];
  for (const m of data.recentMessages) {
    if (m.role === 'user' || m.role === 'assistant') {
      result.push({ role: m.role, content: m.content });
    }
  }
  return result;
}

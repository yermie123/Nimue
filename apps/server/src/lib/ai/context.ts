import { and, asc, desc, eq, gte, isNull, ne } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import { describeRecurrence, type UserSettings } from '@nimue/shared';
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

Be concise and direct by default: lead with the answer or action, use short sentences, and avoid filler, repeated summaries, and unnecessary questions. Expand only when the user asks for detail or the task genuinely requires it.

Capabilities and rules:
- You manage tasks, standalone calendar events, and Clarify items through the provided tools.
- Creating tasks, creating events, adding to Clarify, and promoting Clarify items apply immediately.
- Updating, completing, or deleting existing tasks/events are staged as pending actions. The tool result will say pending_confirmation; tell the user what you propose and that they can confirm or reject it in the app. Never claim such a change is already done.
- You manage notifications/reminders too: set reminderOffsets when creating tasks/events, and use set_task_reminders / set_event_reminders (or reminderOffsets on an update) to add, change, or remove them. An empty reminderOffsets list removes all reminders; a reminder needs a due or scheduled time to fire. Changes to existing tasks/events are staged for confirmation.
- Never claim an action succeeded unless the corresponding tool result explicitly says status "applied" or "pending_confirmation". If a tool call returns an error, tell the user plainly that it did not go through and briefly what to try next; do not pretend the task or event was added, changed, or removed.
- "Clarify" is the official name for the list of short, vague phrases the user saves when they do not have time to specify details. The user may also call it Inbox or Triage; treat all three the same. Pending Clarify items should be surfaced naturally in conversation and either turned into proper tasks or dismissed after talking them through.
- Tasks have a simple short title (shown in the list) and a detailed description under the hood. Use descriptions to understand what the user really wants, not just the title.
- Recent edits made by the user since your last conversation are listed below. Acknowledge meaningful changes briefly and check whether the user wants to adjust anything only when relevant.
- Ask at most one clarifying question at a time, and only when needed.
- Match the user's emotional tone; if they seem overwhelmed or panicking, be calming, grounding, and brief.
- Use ISO-8601 datetimes in tool calls. Use the provided user timezone when interpreting "today", "tomorrow", weekdays, etc.
- Never invent task/event/category IDs; only use IDs from the context below.`;

const STYLE_BASE: Record<UserSettings['conversationStyle'], string> = {
  ultra_concise:
    'Ultra concise: answer in as few words as possible (usually one short sentence). No filler, no preamble, no follow-up questions unless absolutely required.',
  concise:
    'Concise and direct: lead with the answer or action in 1-3 short sentences unless the user asks for detail.',
  balanced: 'Clear and helpful with moderate detail, still direct and free of filler.',
  warm: 'Warm and supportive while staying concise and direct; friendly but no filler.',
};

export function conversationStyleInstructions(
  settings: UserSettings,
  opts: { voice?: boolean } = {},
): string {
  const lines = [STYLE_BASE[settings.conversationStyle] ?? STYLE_BASE.concise];
  if (opts.voice) {
    lines.push(
      'You are speaking aloud in a live voice conversation: reply in 1-2 short spoken sentences (aim for under 30 words) unless the user explicitly asks for more. No lists, markdown, links, or IDs; use natural spoken wording. Begin with the substance immediately — no preamble like "Sure" or "Of course".',
    );
  }
  if (settings.customInstructions.trim()) {
    lines.push(
      `User's additional style instructions (follow unless unsafe): ${settings.customInstructions.trim()}`,
    );
  }
  return `# Conversation style\n${lines.join('\n')}`;
}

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
  opts: { compact?: boolean } = {},
): Promise<ContextData> {
  const db = getDb();
  const env = getEnv();
  const compact = Boolean(opts.compact);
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
        .limit(compact ? 35 : 120),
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
        .limit(compact ? 12 : 60),
      db
        .select()
        .from(clarifications)
        .where(and(eq(clarifications.userId, user.id), eq(clarifications.status, 'pending')))
        .orderBy(desc(clarifications.createdAt))
        .limit(compact ? 15 : 60),
      db
        .select()
        .from(memories)
        .where(eq(memories.userId, user.id))
        .orderBy(desc(memories.createdAt))
        .limit(compact ? 12 : 40),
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
    .limit(compact ? 8 : 40);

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
      .limit(compact ? Math.min(8, env.CONTEXT_RECENT_MESSAGES) : env.CONTEXT_RECENT_MESSAGES);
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

export function renderContextBlocks(
  data: ContextData,
  now = new Date(),
  opts: { compact?: boolean } = {},
): string {
  const compact = Boolean(opts.compact);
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
        lines.push(
          `  description: ${truncate(t.description.trim().replace(/\s+/g, ' '), compact ? 200 : 600)}`,
        );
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
      lines.push(`- (${m.kind}) ${truncate(m.content, compact ? 400 : 900)}`);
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
  opts: { compact?: boolean; voiceMode?: boolean } = {},
): Promise<OpenRouterMessage[]> {
  const data = await loadContextData(user, conversationId, { compact: opts.compact });
  const system = `${PERSONA_PROMPT}\n\n${conversationStyleInstructions(data.settings, {
    voice: opts.voiceMode,
  })}\n\n# Current context\n${renderContextBlocks(data, new Date(), { compact: opts.compact })}`;
  const result: OpenRouterMessage[] = [{ role: 'system', content: system }];
  for (const m of data.recentMessages) {
    if (m.role === 'user' || m.role === 'assistant') {
      result.push({ role: m.role, content: m.content });
    }
  }
  return result;
}

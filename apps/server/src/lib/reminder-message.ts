import { and, desc, eq, isNull } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { events, memories, messages, tasks, users } from '../db/schema.js';
import { resolveOptionalAiConfig } from './auth.js';
import { callChat } from './openrouter.js';
import { recordUsage } from './usage.js';
import { extractJson } from './ai/parse.js';

function timeText(when?: Date | null): string | null {
  if (!when) return null;
  try {
    return when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return null;
  }
}

export function fallbackReminderMessages(
  title: string,
  when?: Date | null,
  contextNote?: string | null,
): string[] {
  const time = timeText(when);
  const at = time ? ` at ${time}` : '';
  const extra = contextNote ? ` ${contextNote}` : '';
  return [
    `Reminder: “${title}”${at}. The details are saved in Nimue if you need to adjust them.${extra}`.trim(),
    `“${title}” is due${at}. Open Nimue to review the task or change the reminder.${extra}`.trim(),
    `Heads-up: “${title}”${at} is on your schedule. Open Nimue for the full details and related notes.${extra}`.trim(),
    `Nimue reminder — “${title}”${at}. Open Nimue if you need the details or want to reschedule.${extra}`.trim(),
  ];
}

export function fallbackReminderMessage(title: string, when?: Date | null): string {
  return fallbackReminderMessages(title, when)[0]!;
}

const REMINDER_SYSTEM_PROMPT = `You are Nimue, a competent, warm, real-life secretary and assistant.
Write FOUR distinct notification messages about the SAME item. Return ONLY valid JSON with this shape:
{"messages": ["...", "...", "...", "..."]}
Voice and tone:
- Professional, calm, friendly, and respectful — like an excellent human secretary or assistant.
- Never patronizing, childish, or overly emotional. Do not hold the user's hand.
- Avoid clichés and cheerleading phrases such as "you've got this", "I'm rooting for you", "take a breath", "be kind to yourself", "I'm here for you", "just checking in", "gentle reminder", "little nudge".
Rules for each message:
- One or two practical sentences, aiming for 120-220 characters and never more than 300 characters.
- Include the item's title and the time if one is given.
- Be genuinely helpful with information: when the context below offers a relevant detail (another task due around the same time, a nearby event, a specific detail the user mentioned recently), include it naturally in at least some of the messages. Do not force context that is not useful or add unrelated details.
- Make the four messages clearly different: vary the opening, sentence structure, and which helpful detail is included. Do not repeat the same opening phrase or template.
- Match the emotional tone of the user's recent conversation without becoming sentimental:
  - stressed, anxious, or panicking: calm, grounding, and practical
  - upbeat: warm and efficient
  - tired or low: gentle but still respectful and direct
- No quotes, prefixes, or emojis unless the user uses emojis. Keep the wording natural.`;

function sanitizeMessage(raw: string): string {
  return raw
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 300);
}

function formatShortTime(date: Date | null | undefined, timezone: string): string | null {
  if (!date) return null;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export async function generateReminderMessages(
  userId: string,
  item: { kind: 'task' | 'event'; id: string; title: string; when?: Date | null },
  count = 4,
): Promise<string[]> {
  const [user] = await getDb().select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return fallbackReminderMessages(item.title, item.when).slice(0, count);
  const ai = resolveOptionalAiConfig(user);
  if (!ai) return fallbackReminderMessages(item.title, item.when).slice(0, count);

  try {
    const db = getDb();
    const [latestVibe] = await db
      .select({ content: memories.content })
      .from(memories)
      .where(and(eq(memories.userId, userId), eq(memories.kind, 'vibe')))
      .orderBy(desc(memories.createdAt))
      .limit(1);

    const recentDesc = await db
      .select({ role: messages.role, content: messages.content })
      .from(messages)
      .where(eq(messages.userId, userId))
      .orderBy(desc(messages.createdAt))
      .limit(6);
    const recent = recentDesc.reverse();

    const [openTasks, upcomingEvents] = await Promise.all([
      db
        .select({
          id: tasks.id,
          title: tasks.title,
          dueAt: tasks.dueAt,
          scheduledStart: tasks.scheduledStart,
        })
        .from(tasks)
        .where(and(eq(tasks.userId, userId), eq(tasks.status, 'todo'), isNull(tasks.deletedAt)))
        .orderBy(tasks.dueAt)
        .limit(30),
      db
        .select({
          id: events.id,
          title: events.title,
          startsAt: events.startsAt,
          location: events.location,
        })
        .from(events)
        .where(and(eq(events.userId, userId), isNull(events.deletedAt)))
        .orderBy(events.startsAt)
        .limit(20),
    ]);

    const now = Date.now();
    const otherTasks = openTasks
      .filter((t) => !(item.kind === 'task' && t.id === item.id))
      .filter((t) => t.dueAt || t.scheduledStart)
      .slice(0, 3);
    const nextEvents = upcomingEvents
      .filter((e) => !(item.kind === 'event' && e.id === item.id))
      .filter((e) => e.startsAt.getTime() >= now - 3_600_000)
      .slice(0, 3);

    const contextLines: string[] = [];
    if (latestVibe?.content) contextLines.push(`User's recent tone/vibe: ${latestVibe.content}`);
    if (recent.length > 0) {
      contextLines.push(
        'Recent conversation excerpt:\n' +
          recent
            .map((m) => `${m.role === 'user' ? 'User' : 'Nimue'}: ${m.content.slice(0, 400)}`)
            .join('\n'),
      );
    }
    if (otherTasks.length > 0) {
      contextLines.push(
        'Other open tasks nearby:\n' +
          otherTasks
            .map((t) => {
              const when = t.dueAt ?? t.scheduledStart;
              const label = formatShortTime(when, ai.settings.timezone) ?? when?.toISOString();
              return `- "${t.title}"${label ? ` (${label})` : ''}`;
            })
            .join('\n'),
      );
    }
    if (nextEvents.length > 0) {
      contextLines.push(
        'Upcoming events:\n' +
          nextEvents
            .map((e) => {
              const label =
                formatShortTime(e.startsAt, ai.settings.timezone) ?? e.startsAt.toISOString();
              return `- "${e.title}" (${label})${e.location ? ` at ${e.location}` : ''}`;
            })
            .join('\n'),
      );
    }

    const whenText = item.when
      ? ` When: ${item.when.toISOString()} (timezone: ${ai.settings.timezone}).`
      : '';
    const prompt = `Reminder for a ${item.kind}: "${item.title}".${whenText}\n${
      contextLines.length > 0 ? contextLines.join('\n\n') : 'No additional context.'
    }\n\nWrite ${count} distinct notification messages as JSON.`;

    const result = await callChat({
      apiKey: ai.apiKey,
      model: ai.settings.chatModel,
      messages: [
        { role: 'system', content: REMINDER_SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
      maxTokens: 800,
      temperature: 0.95,
      timeoutMs: 45_000,
    });
    await recordUsage({
      userId,
      kind: 'reminder',
      model: result.model,
      taskId: item.kind === 'task' ? item.id : null,
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
      costUsd: result.usage.costUsd,
      generationId: result.generationId,
    });

    const parsed = extractJson<{ messages?: unknown } | unknown[]>(result.content);
    let candidates: string[] = [];
    if (Array.isArray(parsed)) {
      candidates = parsed.filter((x): x is string => typeof x === 'string');
    } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.messages)) {
      candidates = parsed.messages.filter((x): x is string => typeof x === 'string');
    }

    const unique: string[] = [];
    const seen = new Set<string>();
    const addUnique = (raw: string) => {
      const message = sanitizeMessage(raw);
      if (!message) return;
      const key = message.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      unique.push(message);
    };
    for (const raw of candidates) {
      if (unique.length >= count) break;
      addUnique(raw);
    }
    if (unique.length < count) {
      const nextEvent = nextEvents[0];
      const otherTask = otherTasks[0];
      let contextNote: string | null = null;
      if (nextEvent) {
        const label = formatShortTime(nextEvent.startsAt, ai.settings.timezone);
        contextNote = `Next on your calendar: “${nextEvent.title}”${label ? ` at ${label}` : ''}.`;
      } else if (otherTask) {
        contextNote = `Also open: “${otherTask.title}”.`;
      }
      for (const raw of fallbackReminderMessages(item.title, item.when, contextNote)) {
        if (unique.length >= count) break;
        addUnique(raw);
      }
    }
    return unique.slice(0, count);
  } catch (err) {
    console.error('[reminders] AI message generation failed, using fallback', err);
    return fallbackReminderMessages(item.title, item.when).slice(0, count);
  }
}

export async function generateReminderMessage(
  userId: string,
  item: { kind: 'task' | 'event'; id: string; title: string; when?: Date | null },
): Promise<string | null> {
  const messages = await generateReminderMessages(userId, item, 4);
  return messages[0] ?? null;
}

export async function maybeFillReminderMessage(
  userId: string,
  task: {
    id: string;
    title: string;
    reminderSpec: unknown[];
    reminderMessage: string | null;
    reminderMessages?: string[];
    dueAt?: Date | null;
    scheduledStart?: Date | null;
  },
): Promise<void> {
  if (!task.reminderSpec || task.reminderSpec.length === 0) return;
  if (task.reminderMessages && task.reminderMessages.length > 0) return;
  const generated = await generateReminderMessages(userId, {
    kind: 'task',
    id: task.id,
    title: task.title,
    when: task.dueAt ?? task.scheduledStart ?? null,
  });
  if (generated.length > 0) {
    await getDb()
      .update(tasks)
      .set({ reminderMessage: generated[0] ?? null, reminderMessages: generated })
      .where(eq(tasks.id, task.id));
  }
}

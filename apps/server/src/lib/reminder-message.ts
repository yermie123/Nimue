import { and, desc, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { memories, messages, tasks, users } from '../db/schema.js';
import { resolveOptionalAiConfig } from './auth.js';
import { callChat } from './openrouter.js';
import { recordUsage } from './usage.js';
import { extractJson } from './ai/parse.js';

function timeText(when?: Date | null): string | null {
  if (!when) return null;
  return runSafe(() => when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
}

function runSafe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

export function fallbackReminderMessages(title: string, when?: Date | null): string[] {
  const time = timeText(when);
  const at = time ? ` at ${time}` : '';
  return [
    `A gentle reminder from Nimue: “${title}” is coming up${at}. I’m here if you need a hand — take it one step at a time.`,
    `Nimue here, just checking in about “${title}”${at}. You’ve got this, and I’m right here if you want to talk it through.`,
    `Keeping “${title}” on your radar${at}. No rush — one small step is enough, and I can help with the rest.`,
    `A caring nudge about “${title}”${at}. Take a breath, do what you can, and be kind to yourself — I’m rooting for you.`,
  ];
}

export function fallbackReminderMessage(title: string, when?: Date | null): string {
  return fallbackReminderMessages(title, when)[0]!;
}

const REMINDER_SYSTEM_PROMPT = `You are Nimue, a warm and caring personal assistant and secretary.
Write FOUR distinct notification messages about the SAME item. Return ONLY valid JSON with this shape:
{"messages": ["...", "...", "...", "..."]}
Rules for each message:
- One or two kind, thoughtful sentences, aiming for 140-240 characters and never more than 300 characters.
- Write as a caring secretary who knows the user well: calm, supportive, practical, never guilt-tripping or bossy.
- Include the item's title and the time if one is given.
- Make the four messages clearly different from one another: vary the opening, sentence structure and angle (for example: warm reminder, practical nudge, encouraging note, gentle check-in). Do not repeat the same opening phrase or template; avoid starting every message with "A gentle reminder".
- Match the emotional tone of the user's recent conversation:
  - stressed, anxious, or panicking: calm, grounding, reassuring, low-pressure
  - upbeat: warm and encouraging
  - tired or low: gentle and kind
- Keep them natural and human, not templated. No quotes, prefixes, or emojis unless the user uses emojis.`;

function sanitizeMessage(raw: string): string {
  return raw
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 300);
}

export async function generateReminderMessages(
  userId: string,
  item: { kind: 'task' | 'event'; id: string; title: string; when?: Date | null },
  count = 4,
): Promise<string[]> {
  const fallback = fallbackReminderMessages(item.title, item.when);
  const [user] = await getDb().select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return fallback.slice(0, count);
  const ai = resolveOptionalAiConfig(user);
  if (!ai) return fallback.slice(0, count);

  try {
    const [latestVibe] = await getDb()
      .select({ content: memories.content })
      .from(memories)
      .where(and(eq(memories.userId, userId), eq(memories.kind, 'vibe')))
      .orderBy(desc(memories.createdAt))
      .limit(1);

    const recentDesc = await getDb()
      .select({ role: messages.role, content: messages.content })
      .from(messages)
      .where(eq(messages.userId, userId))
      .orderBy(desc(messages.createdAt))
      .limit(6);
    const recent = recentDesc.reverse();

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
    const whenText = item.when
      ? ` When: ${item.when.toISOString()} (timezone: ${ai.settings.timezone}).`
      : '';
    const prompt = `Reminder for a ${item.kind}: "${item.title}".${whenText}\n${
      contextLines.length > 0 ? contextLines.join('\n\n') : 'No recent conversation context.'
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
    for (const raw of candidates) {
      const message = sanitizeMessage(raw);
      if (!message) continue;
      const key = message.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(message);
      if (unique.length >= count) break;
    }
    for (const raw of fallback) {
      if (unique.length >= count) break;
      const message = sanitizeMessage(raw);
      const key = message.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(message);
    }
    return unique.slice(0, count);
  } catch (err) {
    console.error('[reminders] AI message generation failed, using fallback', err);
    return fallback.slice(0, count);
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

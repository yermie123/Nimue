import { and, desc, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { memories, messages, tasks, users } from '../db/schema.js';
import { resolveOptionalAiConfig } from './auth.js';
import { callChat } from './openrouter.js';
import { recordUsage } from './usage.js';

export function fallbackReminderMessage(title: string, when?: Date | null): string {
  if (when) {
    const time = when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return `A gentle reminder from Nimue: “${title}” is coming up at ${time}. I’m here if you need a hand — take it one step at a time.`;
  }
  return `A gentle reminder from Nimue: “${title}” is on your list. Whenever you’re ready, I’m here to help you through it.`;
}

const REMINDER_SYSTEM_PROMPT = `You are Nimue, a warm and caring personal assistant and secretary.
Write a notification message of one or two kind, thoughtful sentences (aim for 140-220 characters, never more than 300 characters) reminding the user about an item.
Write as a caring secretary who knows the user well: calm, supportive, practical, and never guilt-tripping or bossy. Mention the item's title, and include the time if one is given.
Match the emotional tone of the user's recent conversation:
- if they seem stressed, anxious, or panicking: calm, grounding, reassuring, low-pressure
- if they seem upbeat: warm and encouraging
- if they seem tired or low: gentle and kind
Keep it natural and human, not templated. Do not add quotes, prefixes, or emojis unless the user uses emojis.`;

export async function generateReminderMessage(
  userId: string,
  item: { kind: 'task' | 'event'; id: string; title: string; when?: Date | null },
): Promise<string | null> {
  const [user] = await getDb().select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return null;
  const ai = resolveOptionalAiConfig(user);
  if (!ai) return null;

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
  const whenText = item.when ? ` When: ${item.when.toISOString()}.` : '';
  const prompt = `Reminder for a ${item.kind}: "${item.title}".${whenText}\n${
    contextLines.length > 0 ? contextLines.join('\n\n') : 'No recent conversation context.'
  }\n\nWrite only the notification message.`;

  const result = await callChat({
    apiKey: ai.apiKey,
    model: ai.settings.chatModel,
    messages: [
      { role: 'system', content: REMINDER_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ],
    maxTokens: 180,
    temperature: 0.7,
    timeoutMs: 30_000,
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
  const text = result.content
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .slice(0, 300);
  return text || null;
}

export async function maybeFillReminderMessage(
  userId: string,
  task: {
    id: string;
    title: string;
    reminderSpec: unknown[];
    reminderMessage: string | null;
    dueAt?: Date | null;
    scheduledStart?: Date | null;
  },
): Promise<void> {
  if (!task.reminderSpec || task.reminderSpec.length === 0) return;
  if (task.reminderMessage) return;
  const message = await generateReminderMessage(userId, {
    kind: 'task',
    id: task.id,
    title: task.title,
    when: task.dueAt ?? task.scheduledStart ?? null,
  });
  if (message) {
    await getDb().update(tasks).set({ reminderMessage: message }).where(eq(tasks.id, task.id));
  }
}

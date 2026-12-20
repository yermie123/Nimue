import { eq } from 'drizzle-orm';
import { getDb } from '../../db/client.js';
import { conversations, messages } from '../../db/schema.js';
import { resolveAiConfig, type User } from '../auth.js';
import { callChat } from '../openrouter.js';
import { recordUsage } from '../usage.js';
import { toMessageDto } from '../serialize.js';
import { ensureConversation } from './chat.js';
import { loadContextData, renderContextBlocks } from './context.js';

function dateKeyInTimezone(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export interface ReviewResult {
  conversationId: string;
  script: string;
  model: string;
  message: ReturnType<typeof toMessageDto> | null;
  reviewedTaskIds: string[];
  clarificationIds: string[];
}

const REVIEW_SYSTEM_PROMPT = `You are Nimue, giving the user a spoken review of their tasks and clarifications.
Write plain conversational prose intended to be read aloud by a text-to-speech voice.
- No markdown, no bullet points, no headings, no emojis, no IDs.
- Start with a warm, natural greeting appropriate to the user's tone.
- Overdue items first, then items due or scheduled for today, then highlighted items, then other open items if relevant.
- Mention recent edits the user made to tasks in a natural way and check whether they want to adjust anything.
- Bring up pending Clarify items (also called Inbox or Triage) and ask what they really mean so they can be turned into tasks or dropped.
- If the user seems stressed or panicking, stay calm, grounding, and do not overwhelm them; offer to focus on the single most important thing first.
- End by asking what the user would like to focus on or change.
- Keep it under about 350 words unless there are many tasks.`;

export async function generateReview(
  user: User,
  input: { conversationId?: string | null; scope: 'today' | 'all_open' },
): Promise<ReviewResult> {
  const ai = resolveAiConfig(user);
  const data = await loadContextData(user, input.conversationId ?? null);
  const todayKey = dateKeyInTimezone(new Date(), ai.settings.timezone);
  const now = Date.now();

  let selectedTasks = data.openTasks;
  if (input.scope === 'today') {
    selectedTasks = data.openTasks.filter((t) => {
      const dueKey = t.dueAt ? dateKeyInTimezone(t.dueAt, ai.settings.timezone) : null;
      const schedKey = t.scheduledStart
        ? dateKeyInTimezone(t.scheduledStart, ai.settings.timezone)
        : null;
      const overdue = t.dueAt ? t.dueAt.getTime() < now : false;
      if (overdue) return true;
      if (dueKey === todayKey || schedKey === todayKey) return true;
      if (t.highlighted) return true;
      if (!t.dueAt && !t.scheduledStart) return true;
      if (dueKey && dueKey < todayKey) return true;
      return false;
    });
  }

  const reviewData = { ...data, openTasks: selectedTasks };
  const context = renderContextBlocks(reviewData);
  const scopeText =
    input.scope === 'today'
      ? 'Review what matters today (today, overdue, highlighted, and undated open items).'
      : 'Review all open tasks.';

  const result = await callChat({
    apiKey: ai.apiKey,
    model: ai.settings.chatModel,
    messages: [
      { role: 'system', content: `${REVIEW_SYSTEM_PROMPT}\n\n# Current context\n${context}` },
      { role: 'user', content: scopeText },
    ],
    maxTokens: 1000,
    temperature: 0.6,
    timeoutMs: 120_000,
  });

  await recordUsage({
    userId: user.id,
    kind: 'review',
    model: result.model,
    promptTokens: result.usage.promptTokens,
    completionTokens: result.usage.completionTokens,
    costUsd: result.usage.costUsd,
    generationId: result.generationId,
  });

  const script = result.content.trim();
  const conv = await ensureConversation(user.id, input.conversationId, 'Review');
  const db = getDb();
  const [message] = await db
    .insert(messages)
    .values({
      userId: user.id,
      conversationId: conv.id,
      role: 'assistant',
      content: script,
      model: result.model,
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
    })
    .returning();
  await db
    .update(conversations)
    .set({ lastMessageAt: new Date() })
    .where(eq(conversations.id, conv.id));

  return {
    conversationId: conv.id,
    script,
    model: result.model,
    message: message ? toMessageDto(message) : null,
    reviewedTaskIds: selectedTasks.map((t) => t.id),
    clarificationIds: data.pendingClarifications.map((c) => c.id),
  };
}

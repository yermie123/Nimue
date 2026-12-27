import { eq } from 'drizzle-orm';
import { getDb } from '../../db/client.js';
import { conversations, messages } from '../../db/schema.js';
import { resolveAiConfig, type User } from '../auth.js';
import { callChat, callChatStream } from '../openrouter.js';
import { recordUsage } from '../usage.js';
import { toMessageDto } from '../serialize.js';
import { closePreviousConversation, ensureConversation } from './chat.js';
import { conversationStyleInstructions, loadContextData, renderContextBlocks } from './context.js';
import { maybeCondenseConversation } from './condense.js';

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

export interface ReviewInput {
  conversationId?: string | null;
  scope: 'today' | 'all_open';
  mode?: 'quick' | 'full';
}

export interface ReviewResult {
  conversationId: string;
  script: string;
  model: string;
  message: ReturnType<typeof toMessageDto> | null;
  reviewedTaskIds: string[];
  clarificationIds: string[];
}

export type ReviewStreamEvent =
  { type: 'delta'; text: string } | { type: 'done'; payload: ReviewResult };

const REVIEW_SYSTEM_PROMPT_FULL = `You are Nimue, giving the user a concise spoken review of their tasks and clarifications.
Write plain conversational prose intended to be read aloud by a text-to-speech voice.
- No markdown, no bullet points, no headings, no emojis, no IDs.
- Start with a short, warm greeting.
- Overdue items first, then today's items, then at most a couple of other important/highlighted items. Do not list everything; keep only what matters.
- If the user made recent task edits, mention only meaningful ones briefly and ask if they want to adjust anything.
- Bring up pending Clarify items (Inbox/Triage) briefly and ask what they really mean.
- If the user seems stressed or panicking, stay calm, grounding, and do not overwhelm them.
- End by asking what they want to focus on or change.
- Keep it under about 180 words. Be direct and free of filler.`;

const REVIEW_SYSTEM_PROMPT_QUICK = `You are Nimue doing a very quick spoken check-in/meeting with the user.
Write plain conversational prose intended to be read aloud.
- Maximum 60 words total. No markdown, lists, emojis, or IDs.
- Greet in a few words, name the single most important task (overdue/today/highlighted) and any truly time-sensitive item.
- Mention at most one pending Clarify note (Inbox/Triage) and ask one short question to clarify it.
- End with one short question about what they want to do.
- If nothing is open, say so briefly and ask what is on their mind.
- Be extremely brief, direct, and natural.`;

async function buildReviewPrompt(user: User, input: ReviewInput) {
  const ai = resolveAiConfig(user);
  const mode = input.mode ?? 'full';
  const quick = mode === 'quick';
  const data = await loadContextData(user, input.conversationId ?? null, { compact: quick });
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
  if (quick) {
    selectedTasks = [...selectedTasks]
      .sort((a, b) => {
        const aOverdue = a.dueAt && a.dueAt.getTime() < now ? 0 : 1;
        const bOverdue = b.dueAt && b.dueAt.getTime() < now ? 0 : 1;
        if (aOverdue !== bOverdue) return aOverdue - bOverdue;
        if (a.highlighted !== b.highlighted) return a.highlighted ? -1 : 1;
        const aDue = (a.dueAt ?? a.scheduledStart)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const bDue = (b.dueAt ?? b.scheduledStart)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        return aDue - bDue;
      })
      .slice(0, 15);
  }

  const reviewData = { ...data, openTasks: selectedTasks };
  const context = renderContextBlocks(reviewData, new Date(), { compact: quick });
  const prompt = quick ? REVIEW_SYSTEM_PROMPT_QUICK : REVIEW_SYSTEM_PROMPT_FULL;
  const style = conversationStyleInstructions(data.settings, { voice: true });
  const scopeText =
    input.scope === 'today'
      ? 'Review what matters today (today, overdue, highlighted, and undated open items).'
      : 'Review all open tasks.';

  return {
    ai,
    quick,
    messages: [
      {
        role: 'system' as const,
        content: `${prompt}\n\n${style}\n\n# Current context\n${context}`,
      },
      {
        role: 'user' as const,
        content: quick ? 'Quick review now. Keep it very brief.' : scopeText,
      },
    ],
    selectedTasks,
    clarificationIds: data.pendingClarifications.map((c) => c.id),
  };
}

async function persistReview(
  user: User,
  input: ReviewInput,
  model: string,
  script: string,
  reviewedTaskIds: string[],
  clarificationIds: string[],
  promptTokens: number,
  completionTokens: number,
): Promise<ReviewResult> {
  if (!input.conversationId) await closePreviousConversation(user);
  const conv = await ensureConversation(user.id, input.conversationId, 'Review');
  const db = getDb();
  const [message] = await db
    .insert(messages)
    .values({
      userId: user.id,
      conversationId: conv.id,
      role: 'assistant',
      content: script,
      model,
      promptTokens,
      completionTokens,
    })
    .returning();
  await db
    .update(conversations)
    .set({ lastMessageAt: new Date() })
    .where(eq(conversations.id, conv.id));

  void maybeCondenseConversation(user, conv.id, { incremental: true }).catch((err) =>
    console.error('[condense] incremental summary failed', err),
  );

  return {
    conversationId: conv.id,
    script,
    model,
    message: message ? toMessageDto(message) : null,
    reviewedTaskIds,
    clarificationIds,
  };
}

export async function* streamReview(
  user: User,
  input: ReviewInput,
): AsyncGenerator<ReviewStreamEvent, void, unknown> {
  if (!input.conversationId) await closePreviousConversation(user);
  const built = await buildReviewPrompt(user, input);
  const model = built.quick ? built.ai.settings.voiceModel : built.ai.settings.chatModel;
  let result = null;
  let script = '';
  for await (const event of callChatStream({
    apiKey: built.ai.apiKey,
    model,
    messages: built.messages,
    maxTokens: built.quick ? 180 : 700,
    temperature: built.quick ? 0.4 : 0.5,
    timeoutMs: 120_000,
  })) {
    if (event.type === 'delta') {
      script += event.text;
      yield { type: 'delta', text: event.text };
    } else {
      result = event.result;
    }
  }
  if (!result) throw new Error('Review stream ended without a result');

  await recordUsage({
    userId: user.id,
    kind: 'review',
    model: result.model,
    promptTokens: result.usage.promptTokens,
    completionTokens: result.usage.completionTokens,
    costUsd: result.usage.costUsd,
    generationId: result.generationId,
  });

  const payload = await persistReview(
    user,
    input,
    result.model,
    script.trim(),
    built.selectedTasks.map((t) => t.id),
    built.clarificationIds,
    result.usage.promptTokens,
    result.usage.completionTokens,
  );
  yield { type: 'done', payload };
}

export async function generateReview(user: User, input: ReviewInput): Promise<ReviewResult> {
  let payload: ReviewResult | null = null;
  for await (const event of streamReview(user, input)) {
    if (event.type === 'done') payload = event.payload;
  }
  if (!payload) throw new Error('Review failed');
  return payload;
}

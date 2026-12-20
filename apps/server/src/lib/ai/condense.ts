import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { getDb } from '../../db/client.js';
import { conversations, memories, messages } from '../../db/schema.js';
import { getEnv } from '../../env.js';
import { resolveOptionalAiConfig, type User } from '../auth.js';
import { callChat } from '../openrouter.js';
import { recordSystemEvent, recordUsage } from '../usage.js';
import { extractJson } from './parse.js';

export interface CondenseResult {
  condensed: boolean;
  reason?: string;
  summarizedMessages?: number;
  chars?: number;
  summaryChars?: number;
}

const CONDENSE_SYSTEM_PROMPT = `You condense personal-assistant conversations into durable memory.
Return ONLY valid JSON with this exact shape:
{
  "summary": "concise third-person summary of what the user discussed, decided, changed, and what remains open; keep names, dates, task details and preferences",
  "vibe": "one or two words describing the user's recent emotional tone (e.g. calm, upbeat, stressed, anxious/panicking, tired, frustrated) plus a very short note"
}
Do not invent facts. Keep the summary under 1200 characters.`;

export async function maybeCondenseConversation(
  user: User,
  conversationId: string,
  opts: { force?: boolean } = {},
): Promise<CondenseResult> {
  const db = getDb();
  const env = getEnv();

  const rows = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.userId, user.id),
        ne(messages.role, 'tool'),
        ne(messages.role, 'system'),
      ),
    )
    .orderBy(asc(messages.createdAt));

  if (rows.length === 0) return { condensed: false, reason: 'no_messages' };

  const [latestMemory] = await db
    .select({ sourceEndAt: memories.sourceEndAt })
    .from(memories)
    .where(and(eq(memories.conversationId, conversationId), eq(memories.userId, user.id)))
    .orderBy(desc(memories.createdAt))
    .limit(1);
  const cutoff = latestMemory?.sourceEndAt?.getTime() ?? 0;
  const active = rows.filter((m) => m.createdAt.getTime() > cutoff);

  const keep = opts.force
    ? Math.min(env.CONTEXT_KEEP_AFTER_CONDENSE, 2)
    : env.CONTEXT_KEEP_AFTER_CONDENSE;
  if (active.length <= keep) return { condensed: false, reason: 'too_short' };

  const chars = active.reduce((sum, m) => sum + m.content.length, 0);
  if (!opts.force && chars < env.CONTEXT_CONDENSE_CHAR_THRESHOLD) {
    return { condensed: false, reason: 'below_threshold' };
  }

  const toSummarize = active.slice(0, active.length - keep);
  const lastSummarized = toSummarize[toSummarize.length - 1];
  const firstSummarized = toSummarize[0];
  if (!firstSummarized || !lastSummarized)
    return { condensed: false, reason: 'nothing_to_summarize' };

  const ai = resolveOptionalAiConfig(user);
  if (!ai) return { condensed: false, reason: 'ai_not_configured' };

  const transcript = toSummarize
    .map((m) => `${m.role === 'user' ? 'User' : 'Nimue'}: ${m.content}`)
    .join('\n')
    .slice(-24000);

  const result = await callChat({
    apiKey: ai.apiKey,
    model: ai.settings.chatModel,
    messages: [
      { role: 'system', content: CONDENSE_SYSTEM_PROMPT },
      { role: 'user', content: `Conversation to condense:\n\n${transcript}` },
    ],
    maxTokens: 700,
    temperature: 0.2,
    timeoutMs: 60_000,
  });

  const parsed = extractJson<{ summary?: string; vibe?: string }>(result.content);
  const summary = (parsed?.summary ?? result.content).trim();
  const vibe = (parsed?.vibe ?? '').trim();
  if (!summary) return { condensed: false, reason: 'empty_summary' };

  await db.insert(memories).values([
    {
      userId: user.id,
      conversationId,
      kind: 'summary',
      content: summary.slice(0, 4000),
      sourceStartAt: firstSummarized.createdAt,
      sourceEndAt: lastSummarized.createdAt,
    },
    ...(vibe
      ? [
          {
            userId: user.id,
            conversationId,
            kind: 'vibe' as const,
            content: vibe.slice(0, 200),
            sourceStartAt: firstSummarized.createdAt,
            sourceEndAt: lastSummarized.createdAt,
          },
        ]
      : []),
  ]);

  await db
    .update(conversations)
    .set({ lastMessageAt: new Date() })
    .where(eq(conversations.id, conversationId));

  await recordUsage({
    userId: user.id,
    kind: 'condense',
    model: result.model,
    conversationId,
    promptTokens: result.usage.promptTokens,
    completionTokens: result.usage.completionTokens,
    costUsd: result.usage.costUsd,
    generationId: result.generationId,
  });

  await recordSystemEvent(user.id, 'context_condensed', {
    conversationId,
    summarizedMessages: toSummarize.length,
    chars,
    summaryChars: summary.length,
    keep,
    forced: Boolean(opts.force),
  });

  return {
    condensed: true,
    summarizedMessages: toSummarize.length,
    chars,
    summaryChars: summary.length,
  };
}

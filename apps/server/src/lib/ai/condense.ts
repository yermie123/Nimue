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

export interface CondenseOptions {
  force?: boolean;
  incremental?: boolean;
  close?: boolean;
}

const CONDENSE_SYSTEM_PROMPT = `You condense personal-assistant conversations into durable memory.
Return ONLY valid JSON with this exact shape:
{
  "summary": "concise third-person summary of what the user discussed, decided, changed, and what remains open; keep names, dates, task details and preferences",
  "vibe": "one or two words describing the user's recent emotional tone (e.g. calm, upbeat, stressed, anxious/panicking, tired, frustrated) plus a very short note"
}
If an existing summary is provided, merge it with the new messages into one updated summary covering the whole conversation.
Do not invent facts. Keep the summary under 1200 characters.`;

export async function maybeCondenseConversation(
  user: User,
  conversationId: string,
  opts: CondenseOptions = {},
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
  if (active.length === 0) return { condensed: false, reason: 'no_new_messages' };

  const chars = active.reduce((sum, m) => sum + m.content.length, 0);
  let keep: number;
  if (opts.close) {
    keep = 0;
  } else if (opts.force) {
    keep = Math.min(env.CONTEXT_KEEP_AFTER_CONDENSE, 2);
  } else if (opts.incremental) {
    keep = env.CONTEXT_DIGEST_KEEP_MESSAGES;
    if (active.length < env.CONTEXT_DIGEST_MIN_MESSAGES || chars < env.CONTEXT_DIGEST_MIN_CHARS) {
      return { condensed: false, reason: 'below_digest_threshold' };
    }
  } else {
    keep = env.CONTEXT_KEEP_AFTER_CONDENSE;
    if (chars < env.CONTEXT_CONDENSE_CHAR_THRESHOLD) {
      return { condensed: false, reason: 'below_threshold' };
    }
  }

  if (active.length <= keep) return { condensed: false, reason: 'too_short' };

  const toSummarize = keep === 0 ? active : active.slice(0, active.length - keep);
  const firstSummarized = toSummarize[0];
  const lastSummarized = toSummarize[toSummarize.length - 1];
  if (!firstSummarized || !lastSummarized) {
    return { condensed: false, reason: 'nothing_to_summarize' };
  }

  const ai = resolveOptionalAiConfig(user);
  if (!ai) return { condensed: false, reason: 'ai_not_configured' };

  const [existingSummary] = await db
    .select()
    .from(memories)
    .where(
      and(
        eq(memories.conversationId, conversationId),
        eq(memories.userId, user.id),
        eq(memories.kind, 'summary'),
      ),
    )
    .orderBy(desc(memories.createdAt))
    .limit(1);

  const transcript = toSummarize
    .map((m) => `${m.role === 'user' ? 'User' : 'Nimue'}: ${m.content}`)
    .join('\n')
    .slice(-24000);

  const userPrompt = existingSummary?.content
    ? `Existing summary of earlier messages:\n${existingSummary.content}\n\nNew messages to merge:\n\n${transcript}`
    : `Conversation to condense:\n\n${transcript}`;

  const result = await callChat({
    apiKey: ai.apiKey,
    model: ai.settings.chatModel,
    messages: [
      { role: 'system', content: CONDENSE_SYSTEM_PROMPT },
      { role: 'user', content: userPrompt },
    ],
    maxTokens: 700,
    temperature: 0.2,
    timeoutMs: 60_000,
  });

  const parsed = extractJson<{ summary?: string; vibe?: string }>(result.content);
  const summary = (parsed?.summary ?? result.content).trim();
  const vibe = (parsed?.vibe ?? '').trim();
  if (!summary) return { condensed: false, reason: 'empty_summary' };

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

  const now = new Date();
  const startAt =
    existingSummary?.sourceStartAt && existingSummary.sourceStartAt < firstSummarized.createdAt
      ? existingSummary.sourceStartAt
      : firstSummarized.createdAt;
  const summaryContent = summary.slice(0, 4000);

  if (existingSummary) {
    await db
      .update(memories)
      .set({
        content: summaryContent,
        sourceStartAt: startAt,
        sourceEndAt: lastSummarized.createdAt,
        createdAt: now,
      })
      .where(eq(memories.id, existingSummary.id));
  } else {
    await db.insert(memories).values({
      userId: user.id,
      conversationId,
      kind: 'summary',
      content: summaryContent,
      sourceStartAt: startAt,
      sourceEndAt: lastSummarized.createdAt,
      createdAt: now,
    });
  }

  if (vibe) {
    const [existingVibe] = await db
      .select()
      .from(memories)
      .where(
        and(
          eq(memories.conversationId, conversationId),
          eq(memories.userId, user.id),
          eq(memories.kind, 'vibe'),
        ),
      )
      .orderBy(desc(memories.createdAt))
      .limit(1);
    const vibeContent = vibe.slice(0, 200);
    if (existingVibe) {
      await db
        .update(memories)
        .set({
          content: vibeContent,
          sourceStartAt: startAt,
          sourceEndAt: lastSummarized.createdAt,
          createdAt: now,
        })
        .where(eq(memories.id, existingVibe.id));
    } else {
      await db.insert(memories).values({
        userId: user.id,
        conversationId,
        kind: 'vibe',
        content: vibeContent,
        sourceStartAt: startAt,
        sourceEndAt: lastSummarized.createdAt,
        createdAt: now,
      });
    }
  }

  await db
    .update(conversations)
    .set({ lastMessageAt: new Date() })
    .where(eq(conversations.id, conversationId));

  await recordSystemEvent(user.id, 'context_condensed', {
    conversationId,
    summarizedMessages: toSummarize.length,
    chars,
    summaryChars: summary.length,
    keep,
    forced: Boolean(opts.force),
    incremental: Boolean(opts.incremental),
    closed: Boolean(opts.close),
  });

  return {
    condensed: true,
    summarizedMessages: toSummarize.length,
    chars,
    summaryChars: summary.length,
  };
}

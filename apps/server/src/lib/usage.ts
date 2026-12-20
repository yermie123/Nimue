import { and, eq, gte, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { aiUsage, systemEvents } from '../db/schema.js';

export interface UsageInput {
  userId: string;
  kind: 'chat' | 'classify' | 'review' | 'tts' | 'stt' | 'reminder' | 'condense' | 'other';
  model?: string | null;
  conversationId?: string | null;
  taskId?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  characters?: number;
  costUsd?: number | null;
  generationId?: string | null;
}

export async function recordUsage(input: UsageInput): Promise<void> {
  try {
    await getDb()
      .insert(aiUsage)
      .values({
        userId: input.userId,
        kind: input.kind,
        model: input.model ?? null,
        conversationId: input.conversationId ?? null,
        taskId: input.taskId ?? null,
        promptTokens: input.promptTokens ?? 0,
        completionTokens: input.completionTokens ?? 0,
        characters: input.characters ?? 0,
        costUsd: input.costUsd != null ? String(input.costUsd) : null,
        generationId: input.generationId ?? null,
      });
  } catch (err) {
    console.error('[usage] failed to record usage', err);
  }
}

export async function recordSystemEvent(
  userId: string,
  kind: string,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await getDb().insert(systemEvents).values({ userId, kind, detail });
}

export interface UsageSummary {
  days: number;
  totals: {
    calls: number;
    promptTokens: number;
    completionTokens: number;
    characters: number;
    costUsd: number | null;
  };
  byKind: Array<{
    kind: string;
    calls: number;
    promptTokens: number;
    completionTokens: number;
    characters: number;
    costUsd: number | null;
  }>;
}

export async function getUsageSummary(userId: string, days: number): Promise<UsageSummary> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const rows = await getDb()
    .select({
      kind: aiUsage.kind,
      calls: sql<number>`count(*)::int`,
      promptTokens: sql<number>`coalesce(sum(${aiUsage.promptTokens}), 0)::int`,
      completionTokens: sql<number>`coalesce(sum(${aiUsage.completionTokens}), 0)::int`,
      characters: sql<number>`coalesce(sum(${aiUsage.characters}), 0)::int`,
      costUsd: sql<string | null>`sum(${aiUsage.costUsd})`,
    })
    .from(aiUsage)
    .where(and(eq(aiUsage.userId, userId), gte(aiUsage.createdAt, since)))
    .groupBy(aiUsage.kind);

  const byKind = rows.map((r) => ({
    kind: r.kind,
    calls: Number(r.calls),
    promptTokens: Number(r.promptTokens),
    completionTokens: Number(r.completionTokens),
    characters: Number(r.characters),
    costUsd: r.costUsd != null ? Number(r.costUsd) : null,
  }));
  const totals = byKind.reduce(
    (acc, r) => ({
      calls: acc.calls + r.calls,
      promptTokens: acc.promptTokens + r.promptTokens,
      completionTokens: acc.completionTokens + r.completionTokens,
      characters: acc.characters + r.characters,
      costUsd:
        r.costUsd == null && acc.costUsd == null ? null : (acc.costUsd ?? 0) + (r.costUsd ?? 0),
    }),
    {
      calls: 0,
      promptTokens: 0,
      completionTokens: 0,
      characters: 0,
      costUsd: null as number | null,
    },
  );
  return { days, totals, byKind };
}

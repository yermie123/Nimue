import { and, desc, eq, inArray } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import { getDb } from '../../db/client.js';
import { conversations, messages, pendingActions } from '../../db/schema.js';
import { notFound } from '../errors.js';
import { resolveAiConfig, type User } from '../auth.js';
import { callChat, type OpenRouterMessage, type OpenRouterToolCall } from '../openrouter.js';
import { recordUsage } from '../usage.js';
import { toMessageDto, toPendingActionDto } from '../serialize.js';
import { buildConversationMessages } from './context.js';
import { maybeCondenseConversation } from './condense.js';
import { AI_TOOLS, executeToolCall } from './tools.js';

type ConversationRow = InferSelectModel<typeof conversations>;

export async function listConversations(userId: string) {
  return getDb()
    .select()
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(100);
}

export async function getConversationMessages(userId: string, conversationId: string) {
  const db = getDb();
  const [conv] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
    .limit(1);
  if (!conv) throw notFound('Conversation not found');
  const rows = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(messages.createdAt);
  return {
    conversation: conv,
    messages: rows.filter((m) => m.role === 'user' || m.role === 'assistant').map(toMessageDto),
  };
}

export async function ensureConversation(
  userId: string,
  conversationId?: string | null,
  title?: string,
): Promise<ConversationRow> {
  const db = getDb();
  if (conversationId) {
    const [conv] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
      .limit(1);
    if (!conv) throw notFound('Conversation not found');
    return conv;
  }
  const [conv] = await db
    .insert(conversations)
    .values({ userId, title: title?.slice(0, 120) ?? null })
    .returning();
  if (!conv) throw new Error('Failed to create conversation');
  return conv;
}

export interface ChatTurnResult {
  conversationId: string;
  message: ReturnType<typeof toMessageDto>;
  pendingActions: ReturnType<typeof toPendingActionDto>[];
}

export async function sendChatMessage(
  user: User,
  input: { conversationId?: string | null; message: string },
): Promise<ChatTurnResult> {
  const db = getDb();
  const ai = resolveAiConfig(user);
  const conv = await ensureConversation(user.id, input.conversationId, input.message);
  const now = new Date();

  await db.insert(messages).values({
    userId: user.id,
    conversationId: conv.id,
    role: 'user',
    content: input.message,
  });
  await db
    .update(conversations)
    .set({
      lastMessageAt: now,
      ...(conv.title ? {} : { title: input.message.slice(0, 80) }),
    })
    .where(eq(conversations.id, conv.id));

  try {
    await maybeCondenseConversation(user, conv.id);
  } catch (err) {
    console.error('[condense] auto condensation failed', err);
  }

  const aiMessages: OpenRouterMessage[] = await buildConversationMessages(user, conv.id);
  const actionIds: string[] = [];
  let finalContent = '';
  let finalModel = ai.settings.chatModel;
  let totalPrompt = 0;
  let totalCompletion = 0;
  let totalCost: number | null = null;
  let generationId: string | null = null;

  for (let round = 0; round < 4; round += 1) {
    const result = await callChat({
      apiKey: ai.apiKey,
      model: ai.settings.chatModel,
      messages: aiMessages,
      tools: AI_TOOLS,
      toolChoice: 'auto',
      maxTokens: 1400,
    });
    totalPrompt += result.usage.promptTokens;
    totalCompletion += result.usage.completionTokens;
    if (result.usage.costUsd != null) {
      totalCost = (totalCost ?? 0) + result.usage.costUsd;
    }
    generationId = result.generationId;
    finalModel = result.model;

    await recordUsage({
      userId: user.id,
      kind: 'chat',
      model: result.model,
      conversationId: conv.id,
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
      costUsd: result.usage.costUsd,
      generationId: result.generationId,
    });

    if (result.toolCalls.length === 0) {
      finalContent = result.content.trim();
      break;
    }

    const assistantMessage: OpenRouterMessage = {
      role: 'assistant',
      content: result.content || null,
      tool_calls: result.toolCalls,
    };
    aiMessages.push(assistantMessage);

    for (const call of result.toolCalls as OpenRouterToolCall[]) {
      let toolResult: Record<string, unknown>;
      try {
        toolResult = await executeToolCall(
          user,
          conv.id,
          call.function.name,
          call.function.arguments,
        );
      } catch (err) {
        toolResult = {
          status: 'error',
          message: err instanceof Error ? err.message : 'Tool execution failed',
        };
      }
      if (typeof toolResult.actionId === 'string') actionIds.push(toolResult.actionId);
      aiMessages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(toolResult),
      });
    }
  }

  if (!finalContent) finalContent = 'Done.';

  const [assistantRow] = await db
    .insert(messages)
    .values({
      userId: user.id,
      conversationId: conv.id,
      role: 'assistant',
      content: finalContent,
      model: finalModel,
      promptTokens: totalPrompt,
      completionTokens: totalCompletion,
    })
    .returning();
  if (!assistantRow) throw new Error('Failed to save assistant message');

  await db
    .update(conversations)
    .set({ lastMessageAt: new Date() })
    .where(eq(conversations.id, conv.id));

  const actionRows =
    actionIds.length > 0
      ? await db
          .select()
          .from(pendingActions)
          .where(and(eq(pendingActions.userId, user.id), inArray(pendingActions.id, actionIds)))
      : [];

  void maybeCondenseConversation(user, conv.id).catch((err) =>
    console.error('[condense] post-turn condensation failed', err),
  );

  return {
    conversationId: conv.id,
    message: toMessageDto(assistantRow),
    pendingActions: actionRows.map(toPendingActionDto),
  };
}

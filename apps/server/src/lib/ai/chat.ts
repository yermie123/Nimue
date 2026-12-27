import { and, desc, eq, inArray } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import { getDb } from '../../db/client.js';
import { conversations, messages, pendingActions } from '../../db/schema.js';
import { notFound } from '../errors.js';
import { resolveAiConfig, type User } from '../auth.js';
import {
  callChat,
  callChatStream,
  type ChatResult,
  type OpenRouterMessage,
  type OpenRouterToolCall,
} from '../openrouter.js';
import { recordUsage } from '../usage.js';
import { toMessageDto, toPendingActionDto } from '../serialize.js';
import { buildConversationMessages } from './context.js';
import { maybeCondenseConversation } from './condense.js';
import { AI_TOOLS, executeToolCall, summarizeToolConfirmations } from './tools.js';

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

export async function closePreviousConversation(user: User): Promise<void> {
  const [previous] = await getDb()
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.userId, user.id))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(1);
  if (!previous) return;
  try {
    await maybeCondenseConversation(user, previous.id, { close: true });
  } catch (err) {
    console.error('[condense] closing previous conversation summary failed', err);
  }
}

export interface ChatTurnResult {
  conversationId: string;
  message: ReturnType<typeof toMessageDto>;
  pendingActions: ReturnType<typeof toPendingActionDto>[];
}

export type AssistantStreamEvent =
  { type: 'delta'; text: string } | { type: 'done'; payload: ChatTurnResult };

interface ChatInput {
  conversationId?: string | null;
  message: string;
  voiceMode?: boolean;
}

async function persistAssistantTurn(
  user: User,
  conversationId: string,
  content: string,
  model: string,
  promptTokens: number,
  completionTokens: number,
  actionIds: string[],
): Promise<ChatTurnResult> {
  const db = getDb();
  const [assistantRow] = await db
    .insert(messages)
    .values({
      userId: user.id,
      conversationId,
      role: 'assistant',
      content,
      model,
      promptTokens,
      completionTokens,
    })
    .returning();
  if (!assistantRow) throw new Error('Failed to save assistant message');
  await db
    .update(conversations)
    .set({ lastMessageAt: new Date() })
    .where(eq(conversations.id, conversationId));

  const actionRows =
    actionIds.length > 0
      ? await db
          .select()
          .from(pendingActions)
          .where(and(eq(pendingActions.userId, user.id), inArray(pendingActions.id, actionIds)))
      : [];

  return {
    conversationId,
    message: toMessageDto(assistantRow),
    pendingActions: actionRows.map(toPendingActionDto),
  };
}

export async function sendChatMessage(user: User, input: ChatInput): Promise<ChatTurnResult> {
  const db = getDb();
  const ai = resolveAiConfig(user);
  if (!input.conversationId) await closePreviousConversation(user);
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

  const voiceMode = Boolean(input.voiceMode);
  const chatModel = voiceMode ? ai.settings.voiceModel : ai.settings.chatModel;
  const aiMessages: OpenRouterMessage[] = await buildConversationMessages(user, conv.id, {
    compact: voiceMode,
    voiceMode,
  });
  const actionIds: string[] = [];
  let finalContent = '';
  let finalModel = chatModel;
  let totalPrompt = 0;
  let totalCompletion = 0;

  for (let round = 0; round < 4; round += 1) {
    const result = await callChat({
      apiKey: ai.apiKey,
      model: chatModel,
      messages: aiMessages,
      tools: AI_TOOLS,
      toolChoice: 'auto',
      maxTokens: voiceMode ? 900 : 1200,
    });
    totalPrompt += result.usage.promptTokens;
    totalCompletion += result.usage.completionTokens;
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

    const results: Record<string, unknown>[] = [];
    for (const call of result.toolCalls) {
      let toolResult: Record<string, unknown>;
      try {
        toolResult = await executeToolCall(
          user,
          conv.id,
          call.function.name,
          call.function.arguments,
        );
      } catch (err) {
        console.warn(`[chat] tool ${call.function.name} failed`, err);
        toolResult = {
          status: 'error',
          message: err instanceof Error ? err.message : 'Tool execution failed',
        };
      }
      if (typeof toolResult.actionId === 'string') actionIds.push(toolResult.actionId);
      results.push(toolResult);
    }

    const confirmation = summarizeToolConfirmations(results);
    if (confirmation) {
      finalContent = confirmation;
      break;
    }

    aiMessages.push({
      role: 'assistant',
      content: result.content || null,
      tool_calls: result.toolCalls,
    });
    for (let i = 0; i < result.toolCalls.length; i += 1) {
      const call = result.toolCalls[i] as OpenRouterToolCall;
      aiMessages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(results[i] ?? { status: 'error' }),
      });
    }
  }

  if (!finalContent) finalContent = 'Done.';
  const turn = await persistAssistantTurn(
    user,
    conv.id,
    finalContent,
    finalModel,
    totalPrompt,
    totalCompletion,
    actionIds,
  );
  void maybeCondenseConversation(user, conv.id, { incremental: true }).catch((err) =>
    console.error('[condense] incremental summary failed', err),
  );
  return turn;
}

export async function* streamChatMessage(
  user: User,
  input: ChatInput,
): AsyncGenerator<AssistantStreamEvent, void, unknown> {
  const db = getDb();
  const ai = resolveAiConfig(user);
  if (!input.conversationId) await closePreviousConversation(user);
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

  const voiceMode = Boolean(input.voiceMode);
  const chatModel = voiceMode ? ai.settings.voiceModel : ai.settings.chatModel;
  const aiMessages: OpenRouterMessage[] = await buildConversationMessages(user, conv.id, {
    compact: voiceMode,
    voiceMode,
  });
  const actionIds: string[] = [];
  let finalContent = '';
  let finalModel = chatModel;
  let totalPrompt = 0;
  let totalCompletion = 0;

  for (let round = 0; round < 4; round += 1) {
    let roundContent = '';
    let result: ChatResult | null = null;
    for await (const event of callChatStream({
      apiKey: ai.apiKey,
      model: chatModel,
      messages: aiMessages,
      tools: AI_TOOLS,
      toolChoice: 'auto',
      maxTokens: voiceMode ? 900 : 1200,
      temperature: voiceMode ? 0.4 : undefined,
      timeoutMs: 150_000,
    })) {
      if (event.type === 'delta') {
        roundContent += event.text;
        yield { type: 'delta', text: event.text };
      } else {
        result = event.result;
      }
    }
    if (!result) throw new Error('Stream ended without a result');

    totalPrompt += result.usage.promptTokens;
    totalCompletion += result.usage.completionTokens;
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
      finalContent = roundContent.trim();
      break;
    }

    const results: Record<string, unknown>[] = [];
    for (const call of result.toolCalls) {
      let toolResult: Record<string, unknown>;
      try {
        toolResult = await executeToolCall(
          user,
          conv.id,
          call.function.name,
          call.function.arguments,
        );
      } catch (err) {
        console.warn(`[chat] tool ${call.function.name} failed`, err);
        toolResult = {
          status: 'error',
          message: err instanceof Error ? err.message : 'Tool execution failed',
        };
      }
      if (typeof toolResult.actionId === 'string') actionIds.push(toolResult.actionId);
      results.push(toolResult);
    }

    const confirmation = summarizeToolConfirmations(results);
    if (confirmation) {
      finalContent = `${roundContent.trim() ? `${roundContent.trim()} ` : ''}${confirmation}`;
      yield { type: 'delta', text: `${roundContent.trim() ? '\n' : ''}${confirmation}` };
      break;
    }

    aiMessages.push({
      role: 'assistant',
      content: result.content || null,
      tool_calls: result.toolCalls,
    });
    for (let i = 0; i < result.toolCalls.length; i += 1) {
      const call = result.toolCalls[i] as OpenRouterToolCall;
      aiMessages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(results[i] ?? { status: 'error' }),
      });
    }
  }

  if (!finalContent) {
    finalContent = 'Done.';
    yield { type: 'delta', text: finalContent };
  }
  const payload = await persistAssistantTurn(
    user,
    conv.id,
    finalContent,
    finalModel,
    totalPrompt,
    totalCompletion,
    actionIds,
  );
  yield { type: 'done', payload };
  void maybeCondenseConversation(user, conv.id, { incremental: true }).catch((err) =>
    console.error('[condense] incremental summary failed', err),
  );
}

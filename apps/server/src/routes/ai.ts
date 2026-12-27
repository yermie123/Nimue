import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  captureSchema,
  chatRequestSchema,
  reviewRequestSchema,
  sttRequestSchema,
  ttsRequestSchema,
} from '@nimue/shared';
import { getDb } from '../db/client.js';
import { memories } from '../db/schema.js';
import { requireUser, resolveAiConfig } from '../lib/auth.js';
import { capturePhrase } from '../lib/ai/capture.js';
import {
  getConversationMessages,
  listConversations,
  sendChatMessage,
  streamChatMessage,
} from '../lib/ai/chat.js';
import { generateReview, streamReview } from '../lib/ai/review.js';
import { confirmPendingAction, listPendingActions, rejectPendingAction } from '../lib/ai/tools.js';
import { synthesizeSpeech, transcribeAudio } from '../lib/openrouter.js';
import { recordUsage } from '../lib/usage.js';
import {
  toClarificationDto,
  toMemoryDto,
  toPendingActionDto,
  toTaskDto,
} from '../lib/serialize.js';

const ttsCache = new Map<string, { audio: Buffer; mimeType: string }>();
const TTS_CACHE_MAX_ENTRIES = 64;

function openSse(reply: FastifyReply): (event: string, data: unknown) => void {
  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  return (event: string, data: unknown) => {
    if (!reply.raw.writableEnded) {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };
}

export async function aiRoutes(app: FastifyInstance): Promise<void> {
  app.post('/capture', async (request) => {
    const user = await requireUser(request);
    const body = captureSchema.parse(request.body);
    const result = await capturePhrase(user, {
      text: body.text,
      source: body.source,
      mode: body.mode,
    });
    return {
      kind: result.kind,
      task: result.task ? toTaskDto(result.task) : null,
      clarification: result.clarification ? toClarificationDto(result.clarification) : null,
    };
  });

  app.post('/chat', async (request) => {
    const user = await requireUser(request);
    const body = chatRequestSchema.parse(request.body);
    return sendChatMessage(user, body);
  });

  app.post('/chat/stream', async (request, reply) => {
    const user = await requireUser(request);
    const body = chatRequestSchema.parse(request.body);
    resolveAiConfig(user);
    const send = openSse(reply);
    try {
      for await (const event of streamChatMessage(user, {
        conversationId: body.conversationId,
        message: body.message,
        voiceMode: body.voiceMode,
      })) {
        if (event.type === 'delta') send('delta', { text: event.text });
        else send('done', event.payload);
      }
    } catch (err) {
      const code =
        typeof (err as { code?: unknown })?.code === 'string'
          ? (err as { code: string }).code
          : 'stream_error';
      send('error', {
        code,
        message: err instanceof Error ? err.message : 'Chat stream failed',
      });
    } finally {
      if (!reply.raw.writableEnded) reply.raw.end();
    }
    return reply;
  });

  app.get('/conversations', async (request) => {
    const user = await requireUser(request);
    const rows = await listConversations(user.id);
    return {
      conversations: rows.map((c) => ({
        id: c.id,
        title: c.title,
        createdAt: c.createdAt.toISOString(),
        lastMessageAt: c.lastMessageAt.toISOString(),
      })),
    };
  });

  app.get('/conversations/:id', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const result = await getConversationMessages(user.id, id);
    const memoryRows = await getDb()
      .select()
      .from(memories)
      .where(and(eq(memories.userId, user.id), eq(memories.conversationId, id)))
      .orderBy(desc(memories.createdAt));
    return {
      conversation: {
        id: result.conversation.id,
        title: result.conversation.title,
        createdAt: result.conversation.createdAt.toISOString(),
        lastMessageAt: result.conversation.lastMessageAt.toISOString(),
      },
      messages: result.messages,
      memories: memoryRows.map(toMemoryDto),
    };
  });

  app.post('/review', async (request) => {
    const user = await requireUser(request);
    const body = reviewRequestSchema.parse(request.body ?? {});
    return generateReview(user, {
      conversationId: body.conversationId,
      scope: body.scope,
      mode: body.mode,
    });
  });

  app.post('/review/stream', async (request, reply) => {
    const user = await requireUser(request);
    const body = reviewRequestSchema.parse(request.body ?? {});
    resolveAiConfig(user);
    const send = openSse(reply);
    try {
      for await (const event of streamReview(user, {
        conversationId: body.conversationId,
        scope: body.scope,
        mode: body.mode,
      })) {
        if (event.type === 'delta') send('delta', { text: event.text });
        else send('done', event.payload);
      }
    } catch (err) {
      const code =
        typeof (err as { code?: unknown })?.code === 'string'
          ? (err as { code: string }).code
          : 'stream_error';
      send('error', {
        code,
        message: err instanceof Error ? err.message : 'Review stream failed',
      });
    } finally {
      if (!reply.raw.writableEnded) reply.raw.end();
    }
    return reply;
  });

  app.post('/review/tts', async (request, reply) => {
    const user = await requireUser(request);
    const body = ttsRequestSchema.parse(request.body);
    const ai = resolveAiConfig(user);
    const cacheKey = createHash('sha256')
      .update(
        `${ai.settings.ttsModel}\u0000${ai.settings.ttsVoice}\u0000${ai.settings.ttsInstructions}\u0000${body.text}`,
      )
      .digest('hex');
    const cached = ttsCache.get(cacheKey);
    if (cached) {
      ttsCache.delete(cacheKey);
      ttsCache.set(cacheKey, cached);
      return reply.header('Content-Type', cached.mimeType).send(cached.audio);
    }
    const result = await synthesizeSpeech({
      apiKey: ai.apiKey,
      model: ai.settings.ttsModel,
      text: body.text,
      voice: ai.settings.ttsVoice,
      instructions: ai.settings.ttsInstructions,
      format: 'wav',
    });
    if (ttsCache.size >= TTS_CACHE_MAX_ENTRIES) {
      const oldest = ttsCache.keys().next().value;
      if (oldest) ttsCache.delete(oldest);
    }
    ttsCache.set(cacheKey, { audio: result.audio, mimeType: result.mimeType });
    await recordUsage({
      userId: user.id,
      kind: 'tts',
      model: ai.settings.ttsModel,
      taskId: body.taskId ?? null,
      characters: body.text.length,
      generationId: result.generationId,
    });
    return reply.header('Content-Type', result.mimeType).send(result.audio);
  });

  app.post('/transcribe', async (request) => {
    const user = await requireUser(request);
    const body = sttRequestSchema.parse(request.body);
    const ai = resolveAiConfig(user);
    const audio = Buffer.from(body.audioBase64, 'base64');
    const result = await transcribeAudio({
      apiKey: ai.apiKey,
      model: ai.settings.sttModel,
      audio,
      mimeType: body.mimeType,
      language: body.language,
    });
    await recordUsage({
      userId: user.id,
      kind: 'stt',
      model: result.model,
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
      characters: result.text.length,
    });
    return { text: result.text, model: result.model };
  });

  app.get('/actions/pending', async (request) => {
    const user = await requireUser(request);
    const rows = await listPendingActions(user.id);
    return { actions: rows.map(toPendingActionDto) };
  });

  app.post('/actions/:id/confirm', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const result = await confirmPendingAction(user, id);
    const action = result.action as Parameters<typeof toPendingActionDto>[0] | undefined;
    return {
      action: action ? toPendingActionDto(action) : null,
      result: result.result,
    };
  });

  app.post('/actions/:id/reject', async (request) => {
    const user = await requireUser(request);
    const { id } = request.params as { id: string };
    const action = await rejectPendingAction(user, id);
    return { action: toPendingActionDto(action) };
  });

  void z;
}

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  captureSchema,
  chatRequestSchema,
  reviewRequestSchema,
  sttRequestSchema,
  ttsRequestSchema,
} from '@nimue/shared';
import { requireUser, resolveAiConfig } from '../lib/auth.js';
import { capturePhrase } from '../lib/ai/capture.js';
import { getConversationMessages, listConversations, sendChatMessage } from '../lib/ai/chat.js';
import { generateReview } from '../lib/ai/review.js';
import { confirmPendingAction, listPendingActions, rejectPendingAction } from '../lib/ai/tools.js';
import { synthesizeSpeech, transcribeAudio } from '../lib/openrouter.js';
import { recordUsage } from '../lib/usage.js';
import { toClarificationDto, toPendingActionDto, toTaskDto } from '../lib/serialize.js';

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
    return {
      conversation: {
        id: result.conversation.id,
        title: result.conversation.title,
        createdAt: result.conversation.createdAt.toISOString(),
        lastMessageAt: result.conversation.lastMessageAt.toISOString(),
      },
      messages: result.messages,
    };
  });

  app.post('/review', async (request) => {
    const user = await requireUser(request);
    const body = reviewRequestSchema.parse(request.body ?? {});
    return generateReview(user, { conversationId: body.conversationId, scope: body.scope });
  });

  app.post('/review/tts', async (request, reply) => {
    const user = await requireUser(request);
    const body = ttsRequestSchema.parse(request.body);
    const ai = resolveAiConfig(user);
    const result = await synthesizeSpeech({
      apiKey: ai.apiKey,
      model: ai.settings.ttsModel,
      text: body.text,
      voice: ai.settings.ttsVoice,
      instructions: ai.settings.ttsInstructions,
      format: 'wav',
    });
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

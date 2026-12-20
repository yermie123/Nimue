import { z } from 'zod';
import { resolveOptionalAiConfig, type User } from '../auth.js';
import { callChat, type OpenRouterTool } from '../openrouter.js';
import { recordUsage } from '../usage.js';
import { createClarificationRecord } from '../clarifications.js';
import { createTaskRecord } from '../tasks.js';
import { buildReminderSpec, resolveCategoryId } from './tools.js';
import { extractJson } from './parse.js';
import { renderContextBlocks, loadContextData } from './context.js';

const captureDecisionSchema = z.object({
  kind: z.enum(['task', 'clarification']),
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().max(4000).optional(),
  categoryId: z.string().nullable().optional(),
  categoryName: z.string().nullable().optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  dueAt: z.string().nullable().optional(),
  scheduledStart: z.string().nullable().optional(),
  scheduledEnd: z.string().nullable().optional(),
  allDay: z.boolean().optional(),
  recurrenceRule: z.string().nullable().optional(),
  reminderOffsets: z.array(z.number().int().min(0)).max(10).optional(),
  clarificationText: z.string().max(2000).optional(),
  clarificationNote: z.string().max(1000).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

type CaptureDecision = z.infer<typeof captureDecisionSchema>;

const CAPTURE_TOOL: OpenRouterTool = {
  type: 'function',
  function: {
    name: 'submit_capture',
    description: 'Submit the structured interpretation of the user capture.',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['task', 'clarification'],
          description:
            'task when the phrase is concrete enough to become a real task now; clarification when it is vague, incomplete, or needs a conversation first.',
        },
        title: { type: 'string', description: 'Short task title (only for kind=task).' },
        description: {
          type: 'string',
          description: 'Detailed task description under the hood (only for kind=task).',
        },
        categoryId: { type: 'string', description: 'Existing category UUID if clearly matching.' },
        categoryName: { type: 'string', description: 'Existing category name if id unknown.' },
        priority: { type: 'string', enum: ['low', 'medium', 'high'] },
        dueAt: { type: 'string', description: 'ISO-8601 deadline if implied.' },
        scheduledStart: { type: 'string', description: 'ISO-8601 planned start if implied.' },
        scheduledEnd: { type: 'string', description: 'ISO-8601 planned end if implied.' },
        allDay: { type: 'boolean' },
        recurrenceRule: {
          type: 'string',
          description: 'RFC 5545 RRULE without DTSTART if the task repeats.',
        },
        reminderOffsets: {
          type: 'array',
          items: { type: 'integer' },
          description:
            'Reminder offsets in minutes before due/scheduled time if the user asked for reminders.',
        },
        clarificationText: {
          type: 'string',
          description: 'Text to save to Clarify (defaults to the raw phrase).',
        },
        clarificationNote: {
          type: 'string',
          description: 'Short note about what is unclear / what to ask the user later.',
        },
        confidence: { type: 'number', description: '0..1 confidence in the interpretation.' },
      },
      required: ['kind'],
    },
  },
};

const CAPTURE_SYSTEM_PROMPT = `You are Nimue's capture classifier.
The user sent a quick phrase to capture. Decide whether it is:
- "task": concrete enough to create a real task now (has a clear action). Produce a short title, a detailed description, the best matching existing category (never invent categories), and any due date, schedule, recurrence or reminders implied. Resolve relative dates using the current time and user timezone. If the user mentions recurring (daily/weekly/monthly etc.), produce an RFC 5545 RRULE.
- "clarification": vague, fragmentary, or missing key details. Save it to the Clarify list (also called Inbox/Triage) with a short note about what to clarify next conversation.

Be careful: "call mom" is a task; "that thing with the form" is a clarification.
If the phrase says reminder/time ("remind me at 5pm"), set dueAt and reminderOffsets [0].
Categories available are listed in the context. Use categoryId when it clearly matches one; otherwise omit.`;

export interface CaptureResult {
  kind: 'task' | 'clarification';
  task?: ReturnType<typeof createTaskRecord> extends Promise<infer T> ? T : never;
  clarification?: Awaited<ReturnType<typeof createClarificationRecord>>;
  aiNotes?: string | null;
}

export async function capturePhrase(
  user: User,
  input: {
    text: string;
    source: 'manual' | 'share' | 'voice' | 'web' | 'chat' | 'clarify';
    mode: 'auto' | 'clarify';
  },
): Promise<CaptureResult> {
  if (input.mode === 'clarify') {
    const clarification = await createClarificationRecord(user.id, input.text);
    return { kind: 'clarification', clarification };
  }

  const ai = resolveOptionalAiConfig(user);
  if (!ai) {
    const clarification = await createClarificationRecord(
      user.id,
      input.text,
      'AI is not configured yet; saved to Clarify until you add an OpenRouter key.',
    );
    return { kind: 'clarification', clarification };
  }

  try {
    const data = await loadContextData(user, null);
    const context = renderContextBlocks(data);
    const result = await callChat({
      apiKey: ai.apiKey,
      model: ai.settings.chatModel,
      messages: [
        { role: 'system', content: `${CAPTURE_SYSTEM_PROMPT}\n\n# Context\n${context}` },
        { role: 'user', content: `Capture: ${input.text}` },
      ],
      tools: [CAPTURE_TOOL],
      toolChoice: 'auto',
      maxTokens: 700,
      temperature: 0.1,
    });

    await recordUsage({
      userId: user.id,
      kind: 'classify',
      model: result.model,
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
      costUsd: result.usage.costUsd,
      generationId: result.generationId,
    });

    let decision: CaptureDecision | null = null;
    const call = result.toolCalls.find((c) => c.function.name === 'submit_capture');
    if (call) {
      const parsed = captureDecisionSchema.safeParse(extractJson(call.function.arguments));
      if (parsed.success) decision = parsed.data;
    }
    if (!decision) {
      const parsed = captureDecisionSchema.safeParse(extractJson(result.content));
      if (parsed.success) decision = parsed.data;
    }

    if (!decision) {
      const clarification = await createClarificationRecord(
        user.id,
        input.text,
        'Saved to Clarify because the capture could not be interpreted automatically.',
      );
      return { kind: 'clarification', clarification };
    }

    if (decision.kind === 'task' && decision.title) {
      const categoryId = await resolveCategoryId(
        user.id,
        decision.categoryId,
        decision.categoryName,
      );
      const task = await createTaskRecord(
        user.id,
        {
          title: decision.title,
          description: decision.description ?? input.text,
          categoryId,
          priority: decision.priority ?? 'medium',
          dueAt: decision.dueAt ?? null,
          scheduledStart: decision.scheduledStart ?? null,
          scheduledEnd: decision.scheduledEnd ?? null,
          allDay: decision.allDay ?? false,
          recurrenceRule: decision.recurrenceRule ?? null,
          recurrenceTimezone: decision.recurrenceRule ? ai.settings.timezone : null,
          reminderSpec: buildReminderSpec(decision.reminderOffsets),
          highlighted: false,
          source: input.source,
        },
        { actor: 'ai', aiConfidence: decision.confidence ?? null },
      );
      return { kind: 'task', task };
    }

    const clarification = await createClarificationRecord(
      user.id,
      decision.clarificationText?.trim() || input.text,
      decision.clarificationNote ?? null,
    );
    return { kind: 'clarification', clarification };
  } catch (err) {
    console.error('[capture] AI capture failed, falling back to Clarify', err);
    const clarification = await createClarificationRecord(
      user.id,
      input.text,
      'Saved to Clarify because the AI request failed. It will be reviewed next conversation.',
    );
    return {
      kind: 'clarification',
      clarification,
      aiNotes: err instanceof Error ? err.message : null,
    };
  }
}

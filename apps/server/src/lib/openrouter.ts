import { getEnv } from '../env.js';
import { AppError } from './errors.js';

export interface OpenRouterToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface OpenRouterMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: OpenRouterToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface OpenRouterTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatUsage {
  promptTokens: number;
  completionTokens: number;
  costUsd: number | null;
}

export interface ChatResult {
  content: string;
  toolCalls: OpenRouterToolCall[];
  usage: ChatUsage;
  model: string;
  generationId: string | null;
  finishReason: string | null;
}

export interface ChatOptions {
  apiKey: string;
  model: string;
  messages: OpenRouterMessage[];
  tools?: OpenRouterTool[];
  toolChoice?: 'auto' | 'none' | { type: 'function'; function: { name: string } };
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

function headers(apiKey: string): Record<string, string> {
  const env = getEnv();
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': env.OPENROUTER_HTTP_REFERER,
    'X-Title': env.OPENROUTER_APP_TITLE,
  };
}

async function openRouterFetch(
  path: string,
  init: RequestInit,
  apiKey?: string,
): Promise<Response> {
  const base = getEnv().OPENROUTER_BASE_URL.replace(/\/$/, '');
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      ...(apiKey ? headers(apiKey) : { 'Content-Type': 'application/json' }),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new AppError(
      502,
      'openrouter_error',
      `OpenRouter request failed (${response.status}): ${body.slice(0, 500)}`,
    );
  }
  return response;
}

export async function callChat(opts: ChatOptions): Promise<ChatResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 120_000);
  try {
    const body: Record<string, unknown> = {
      model: opts.model,
      messages: opts.messages,
    };
    if (opts.tools && opts.tools.length > 0) {
      body.tools = opts.tools;
      body.tool_choice = opts.toolChoice ?? 'auto';
    }
    if (opts.maxTokens) body.max_tokens = opts.maxTokens;
    if (opts.temperature != null) body.temperature = opts.temperature;

    const response = await openRouterFetch(
      '/chat/completions',
      {
        method: 'POST',
        body: JSON.stringify(body),
        signal: controller.signal,
      },
      opts.apiKey,
    );
    const json = (await response.json()) as {
      model?: string;
      id?: string;
      choices?: Array<{
        finish_reason?: string | null;
        message?: {
          content?: string | null;
          tool_calls?: OpenRouterToolCall[];
        };
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        cost?: number;
      };
    };
    const choice = json.choices?.[0];
    const message = choice?.message;
    return {
      content: message?.content ?? '',
      toolCalls: message?.tool_calls ?? [],
      usage: {
        promptTokens: json.usage?.prompt_tokens ?? 0,
        completionTokens: json.usage?.completion_tokens ?? 0,
        costUsd: typeof json.usage?.cost === 'number' ? json.usage.cost : null,
      },
      model: json.model ?? opts.model,
      generationId: json.id ?? response.headers.get('X-Generation-Id'),
      finishReason: choice?.finish_reason ?? null,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export type ChatStreamEvent =
  { type: 'delta'; text: string } | { type: 'done'; result: ChatResult };

export async function* callChatStream(
  opts: ChatOptions,
): AsyncGenerator<ChatStreamEvent, void, unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 120_000);
  try {
    const body: Record<string, unknown> = {
      model: opts.model,
      messages: opts.messages,
      stream: true,
    };
    if (opts.tools && opts.tools.length > 0) {
      body.tools = opts.tools;
      body.tool_choice = opts.toolChoice ?? 'auto';
    }
    if (opts.maxTokens) body.max_tokens = opts.maxTokens;
    if (opts.temperature != null) body.temperature = opts.temperature;

    const response = await openRouterFetch(
      '/chat/completions',
      { method: 'POST', body: JSON.stringify(body), signal: controller.signal },
      opts.apiKey,
    );

    const reader = response.body?.getReader();
    let content = '';
    let model = opts.model;
    let generationId: string | null = response.headers.get('X-Generation-Id');
    let promptTokens = 0;
    let completionTokens = 0;
    let costUsd: number | null = null;
    let finishReason: string | null = null;
    const toolCalls = new Map<number, { id: string; name: string; arguments: string }>();

    if (reader) {
      const decoder = new TextDecoder();
      let buffer = '';
      let finished = false;
      while (!finished) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newlineIndex: number;
        while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newlineIndex).trim();
          buffer = buffer.slice(newlineIndex + 1);
          if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') {
            finished = true;
            break;
          }
          let chunk: {
            id?: string;
            model?: string;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              cost?: number;
            };
            choices?: Array<{
              finish_reason?: string | null;
              delta?: {
                content?: string | null;
                tool_calls?: Array<{
                  index?: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>;
          };
          try {
            chunk = JSON.parse(data);
          } catch {
            continue;
          }
          if (chunk.model) model = chunk.model;
          if (chunk.id) generationId = chunk.id;
          if (chunk.usage) {
            promptTokens = chunk.usage.prompt_tokens ?? promptTokens;
            completionTokens = chunk.usage.completion_tokens ?? completionTokens;
            if (typeof chunk.usage.cost === 'number') costUsd = chunk.usage.cost;
          }
          const choice = chunk.choices?.[0];
          if (choice?.finish_reason) finishReason = choice.finish_reason;
          const delta = choice?.delta;
          if (delta?.content) {
            content += delta.content;
            yield { type: 'delta', text: delta.content };
          }
          if (Array.isArray(delta?.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const index = typeof tc.index === 'number' ? tc.index : 0;
              const existing = toolCalls.get(index) ?? { id: '', name: '', arguments: '' };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) {
                const incomingName = tc.function.name;
                if (existing.name.length === 0) existing.name = incomingName;
                else if (!existing.name.endsWith(incomingName)) existing.name += incomingName;
              }
              if (tc.function?.arguments) existing.arguments += tc.function.arguments;
              toolCalls.set(index, existing);
            }
          }
        }
      }
    } else {
      const json = (await response.json()) as {
        model?: string;
        id?: string;
        choices?: Array<{
          finish_reason?: string | null;
          message?: { content?: string | null; tool_calls?: OpenRouterToolCall[] };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
      };
      const choice = json.choices?.[0];
      const message = choice?.message;
      content = message?.content ?? '';
      if (content) yield { type: 'delta', text: content };
      if (message?.tool_calls) {
        message.tool_calls.forEach((tc, index) =>
          toolCalls.set(index, {
            id: tc.id,
            name: tc.function.name,
            arguments: tc.function.arguments,
          }),
        );
      }
      finishReason = choice?.finish_reason ?? null;
      model = json.model ?? model;
      generationId = json.id ?? generationId;
      promptTokens = json.usage?.prompt_tokens ?? 0;
      completionTokens = json.usage?.completion_tokens ?? 0;
      costUsd = typeof json.usage?.cost === 'number' ? json.usage.cost : null;
    }

    if (promptTokens === 0 && completionTokens === 0) {
      promptTokens = Math.ceil(JSON.stringify(opts.messages).length / 4);
      completionTokens = Math.ceil(content.length / 4);
    }

    const calls: OpenRouterToolCall[] = [...toolCalls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, tc], index) => ({
        id: tc.id || `call_${index}_${Date.now()}`,
        type: 'function' as const,
        function: { name: tc.name, arguments: tc.arguments || '{}' },
      }))
      .filter((c) => c.function.name.length > 0);

    yield {
      type: 'done',
      result: {
        content,
        toolCalls: calls,
        usage: { promptTokens, completionTokens, costUsd },
        model,
        generationId,
        finishReason,
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}

export interface TtsOptions {
  apiKey: string;
  model: string;
  text: string;
  voice: string;
  instructions?: string;
  format?: 'wav' | 'mp3' | 'pcm';
}

export interface TtsResult {
  audio: Buffer;
  mimeType: string;
  generationId: string | null;
}

export async function synthesizeSpeech(opts: TtsOptions): Promise<TtsResult> {
  const format = opts.format ?? 'wav';
  const payload: Record<string, unknown> = {
    model: opts.model,
    input: opts.text,
    voice: opts.voice,
    response_format: format,
  };
  if (opts.instructions) payload.instructions = opts.instructions;

  const response = await openRouterFetch(
    '/audio/speech',
    { method: 'POST', body: JSON.stringify(payload) },
    opts.apiKey,
  );
  const arrayBuffer = await response.arrayBuffer();
  const mimeType =
    response.headers.get('Content-Type')?.split(';')[0] ??
    (format === 'mp3' ? 'audio/mpeg' : format === 'pcm' ? 'audio/pcm' : 'audio/wav');
  return {
    audio: Buffer.from(arrayBuffer),
    mimeType,
    generationId: response.headers.get('X-Generation-Id'),
  };
}

export interface SttOptions {
  apiKey: string;
  model: string;
  audio: Buffer;
  mimeType: string;
  language?: string;
}

export interface SttResult {
  text: string;
  usage: ChatUsage;
  model: string;
}

export async function transcribeAudio(opts: SttOptions): Promise<SttResult> {
  const base = getEnv().OPENROUTER_BASE_URL.replace(/\/$/, '');
  const form = new FormData();
  const ext = opts.mimeType.includes('mp3')
    ? 'mp3'
    : opts.mimeType.includes('ogg')
      ? 'ogg'
      : opts.mimeType.includes('webm')
        ? 'webm'
        : opts.mimeType.includes('m4a')
          ? 'm4a'
          : 'wav';
  form.append(
    'file',
    new Blob([new Uint8Array(opts.audio)], { type: opts.mimeType }),
    `audio.${ext}`,
  );
  form.append('model', opts.model);
  if (opts.language) form.append('language', opts.language);

  const response = await fetch(`${base}/audio/transcriptions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.apiKey}`,
      'HTTP-Referer': getEnv().OPENROUTER_HTTP_REFERER,
      'X-Title': getEnv().OPENROUTER_APP_TITLE,
    },
    body: form,
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new AppError(
      502,
      'openrouter_error',
      `OpenRouter transcription failed (${response.status}): ${body.slice(0, 500)}`,
    );
  }
  const json = (await response.json()) as {
    text?: string;
    model?: string;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  return {
    text: json.text ?? '',
    model: json.model ?? opts.model,
    usage: {
      promptTokens: json.usage?.prompt_tokens ?? json.usage?.total_tokens ?? 0,
      completionTokens: json.usage?.completion_tokens ?? 0,
      costUsd: null,
    },
  };
}

export interface CatalogModel {
  id: string;
  name: string;
  description?: string;
}

const catalogCache = new Map<string, { at: number; models: CatalogModel[] }>();
const CATALOG_TTL_MS = 10 * 60 * 1000;

export async function listCatalogModels(
  kind: 'chat' | 'tts' | 'stt',
  apiKey?: string,
): Promise<CatalogModel[]> {
  const cached = catalogCache.get(kind);
  if (cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.models;

  let path = '/models';
  if (kind === 'tts') path = '/audio/speech/models';
  if (kind === 'stt') path = '/audio/transcriptions/models';

  const response = await openRouterFetch(path, { method: 'GET' }, apiKey);
  const json = (await response.json()) as {
    data?: Array<{ id?: string; name?: string; description?: string }>;
  };
  const models = (json.data ?? [])
    .filter((m): m is { id: string; name?: string; description?: string } => Boolean(m.id))
    .map((m) => ({
      id: m.id,
      name: m.name ?? m.id,
      description: m.description ? m.description.slice(0, 220) : undefined,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  catalogCache.set(kind, { at: Date.now(), models });
  return models;
}

export async function verifyOpenRouterKey(apiKey: string): Promise<{
  valid: boolean;
  label?: string;
  usage?: number;
  limit?: number | null;
}> {
  const base = getEnv().OPENROUTER_BASE_URL.replace(/\/$/, '');
  const response = await fetch(`${base}/key`, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': getEnv().OPENROUTER_HTTP_REFERER,
      'X-Title': getEnv().OPENROUTER_APP_TITLE,
    },
  });
  if (!response.ok) {
    return { valid: false };
  }
  const json = (await response.json()) as {
    data?: { label?: string; usage?: number; limit?: number | null };
  };
  return {
    valid: true,
    label: json.data?.label,
    usage: json.data?.usage,
    limit: json.data?.limit ?? null,
  };
}

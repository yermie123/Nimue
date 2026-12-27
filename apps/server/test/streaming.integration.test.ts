import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../src/env.js';

const testUrl = process.env.TEST_DATABASE_URL;

interface MockCall {
  url: string;
  body: string;
}

describe.skipIf(!testUrl)('Streaming and memory e2e (mock OpenRouter)', () => {
  let app: Awaited<ReturnType<(typeof import('../src/app.js'))['buildApp']>>;
  let mockServer: Server;
  let cookie = '';
  let conversationId = '';
  let mode: 'text' | 'tool' | 'reminders' | 'condense' = 'text';
  let toolTaskId = '';
  let toolReminderOffsets: number[] = [];
  const calls: MockCall[] = [];
  let email = '';
  const password = 'password123';

  beforeAll(async () => {
    mockServer = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        calls.push({ url: req.url ?? '', body });
        let parsed: { stream?: boolean } = {};
        try {
          parsed = JSON.parse(body) as { stream?: boolean };
        } catch {
          // ignore
        }
        if (!parsed.stream) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'gen-nonstream',
              model: 'mock/model',
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      summary: 'User greeted Nimue and added a task to buy milk.',
                      vibe: 'calm, focused',
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 20, completion_tokens: 10, cost: 0.0001 },
            }),
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const send = (payload: unknown) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
        const finish = (reason: string) =>
          send({
            id: 'gen-stream',
            model: 'mock/model',
            choices: [{ delta: {}, finish_reason: reason }],
            usage: { prompt_tokens: 30, completion_tokens: 8, cost: 0.0002 },
          });
        if (mode === 'tool') {
          send({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_1',
                      type: 'function',
                      function: { name: 'create_task', arguments: '' },
                    },
                  ],
                },
              },
            ],
          });
          send({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, function: { arguments: JSON.stringify({ title: 'Buy milk' }) } },
                  ],
                },
              },
            ],
          });
          finish('tool_calls');
        } else if (mode === 'reminders') {
          send({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_r',
                      type: 'function',
                      function: { name: 'set_task_reminders', arguments: '' },
                    },
                  ],
                },
              },
            ],
          });
          send({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      function: {
                        arguments: JSON.stringify({
                          taskId: toolTaskId,
                          reminderOffsets: toolReminderOffsets,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          });
          finish('tool_calls');
        } else {
          send({ choices: [{ delta: { content: 'Hello ' } }] });
          send({ choices: [{ delta: { content: 'there.' } }] });
          finish('stop');
        }
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const address = mockServer.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    process.env.NODE_ENV = 'test';
    process.env.APP_SECRET = 'test-secret-that-is-long-enough-1234567890';
    process.env.DATABASE_URL = testUrl!;
    process.env.SIGNUP_ALLOWLIST = '';
    process.env.DEFAULT_VOICE_MODEL = 'mock/voice-model';
    process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${port}/api/v1`;
    const { resetEnvCacheForTests } = await import('../src/env.js');
    resetEnvCacheForTests();
    const { runMigrations } = await import('../src/db/migrate.js');
    await runMigrations(testUrl);
    const { buildApp } = await import('../src/app.js');
    app = await buildApp();

    email = `stream-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
    const register = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password, timezone: 'Europe/London', client: 'web' },
    });
    expect(register.statusCode).toBe(200);
    cookie = String(register.headers['set-cookie']).split(';')[0] ?? '';
    const key = await app.inject({
      method: 'PUT',
      url: '/api/settings/openrouter-key',
      headers: { cookie },
      payload: { key: 'sk-or-v1-stream-test-0123456789abcdef' },
    });
    expect(key.statusCode).toBe(200);
  });

  afterAll(async () => {
    if (app) await app.close();
    const { closeDb } = await import('../src/db/client.js');
    await closeDb();
    if (mockServer) await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  });

  it('streams chat deltas, saves the conversation, and supports deterministic tool confirmations', async () => {
    mode = 'text';
    const first = await app.inject({
      method: 'POST',
      url: '/api/chat/stream',
      headers: { cookie },
      payload: { message: 'hello Nimue', voiceMode: true },
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.body;
    expect(firstBody).toContain('event: delta');
    expect(firstBody).toContain('Hello ');
    expect(firstBody).toContain('event: done');
    const donePayload = JSON.parse(
      firstBody.split('event: done\ndata: ')[1]?.split('\n\n')[0] ?? '{}',
    );
    conversationId = donePayload.conversationId;
    expect(conversationId).toBeTruthy();
    expect(donePayload.message.content).toBe('Hello there.');
    expect(calls.at(-1)?.body).toContain('"stream":true');
    // Voice mode uses the dedicated fast voice model and generous tool-call budget.
    expect(calls.at(-1)?.body).toContain('"model":"mock/voice-model"');
    expect(calls.at(-1)?.body).toContain('"max_tokens":900');

    const view = await app.inject({
      method: 'GET',
      url: `/api/conversations/${conversationId}`,
      headers: { cookie },
    });
    expect(view.json().messages.length).toBe(2);
    expect(view.json().memories).toEqual([]);

    mode = 'tool';
    const beforeCalls = calls.length;
    const toolTurn = await app.inject({
      method: 'POST',
      url: '/api/chat/stream',
      headers: { cookie },
      payload: { conversationId, message: 'add buy milk', voiceMode: true },
    });
    expect(toolTurn.statusCode).toBe(200);
    expect(toolTurn.body).toContain('Added task');
    expect(toolTurn.body).toContain('Buy milk');
    // Deterministic confirmation avoids a second model round trip.
    expect(calls.length - beforeCalls).toBe(1);

    const tasks = await app.inject({ method: 'GET', url: '/api/tasks', headers: { cookie } });
    expect(tasks.json().tasks.some((t: { title: string }) => t.title === 'Buy milk')).toBe(true);
  });

  it('adds and removes task reminders via assistant tools and confirmation', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { cookie },
      payload: {
        title: 'Call bank',
        description: '',
        dueAt: new Date(Date.now() + 3_600_000).toISOString(),
        reminderSpec: [{ id: 'r1', mode: 'relative', offsetMinutes: 10 }],
        source: 'web',
      },
    });
    expect(create.statusCode).toBe(200);
    toolTaskId = create.json().task.id;

    async function runReminderToolTurn(offsets: number[]) {
      toolReminderOffsets = offsets;
      mode = 'reminders';
      const turn = await app.inject({
        method: 'POST',
        url: '/api/chat/stream',
        headers: { cookie },
        payload: {
          conversationId,
          message: offsets.length
            ? 'Remind me about Call bank 15 minutes before'
            : 'Remove reminders from Call bank',
        },
      });
      expect(turn.statusCode).toBe(200);
      const donePayload = JSON.parse(
        turn.body.split('event: done\ndata: ')[1]?.split('\n\n')[0] ?? '{}',
      );
      expect(donePayload.pendingActions.length).toBeGreaterThanOrEqual(1);
      const actionId = donePayload.pendingActions[0].id as string;
      const confirm = await app.inject({
        method: 'POST',
        url: `/api/actions/${actionId}/confirm`,
        headers: { cookie },
        payload: {},
      });
      expect(confirm.statusCode).toBe(200);
    }

    await runReminderToolTurn([]);
    let task = await app.inject({
      method: 'GET',
      url: `/api/tasks/${toolTaskId}`,
      headers: { cookie },
    });
    expect(task.json().task.reminderSpec).toEqual([]);

    await runReminderToolTurn([15]);
    task = await app.inject({
      method: 'GET',
      url: `/api/tasks/${toolTaskId}`,
      headers: { cookie },
    });
    expect(task.json().task.reminderSpec.length).toBe(1);
    expect(task.json().task.reminderSpec[0].offsetMinutes).toBe(15);
  });

  it('streams a quick review and stores it in the conversation', async () => {
    mode = 'text';
    const review = await app.inject({
      method: 'POST',
      url: '/api/review/stream',
      headers: { cookie },
      payload: { conversationId, scope: 'today', mode: 'quick' },
    });
    expect(review.statusCode).toBe(200);
    expect(review.body).toContain('event: delta');
    expect(review.body).toContain('event: done');
    const donePayload = JSON.parse(
      review.body.split('event: done\ndata: ')[1]?.split('\n\n')[0] ?? '{}',
    );
    expect(donePayload.script).toBe('Hello there.');
    expect(donePayload.conversationId).toBe(conversationId);
    const lastCall = calls.at(-1);
    expect(lastCall?.body).toContain('"max_tokens":180');
    expect(lastCall?.body).toContain('"model":"mock/voice-model"');
  });

  it('condenses a conversation into visible memories via the mock model', async () => {
    mode = 'condense';
    const condense = await app.inject({
      method: 'POST',
      url: '/api/danger/condense',
      headers: { cookie },
      payload: { password, conversationId },
    });
    expect(condense.statusCode).toBe(200);
    expect(condense.json().results[0].condensed).toBe(true);

    const view = await app.inject({
      method: 'GET',
      url: `/api/conversations/${conversationId}`,
      headers: { cookie },
    });
    const kinds = view.json().memories.map((m: { kind: string }) => m.kind);
    expect(kinds).toContain('summary');
    expect(kinds).toContain('vibe');
    const summary = view.json().memories.find((m: { kind: string }) => m.kind === 'summary');
    expect(summary.content).toContain('buy milk');

    const systemEvents = await app.inject({
      method: 'GET',
      url: '/api/system-events',
      headers: { cookie },
    });
    expect(
      systemEvents.json().events.some((e: { kind: string }) => e.kind === 'context_condensed'),
    ).toBe(true);
  });
});

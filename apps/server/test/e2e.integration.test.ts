import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../src/env.js';

const testUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testUrl)('API e2e integration (requires TEST_DATABASE_URL)', () => {
  let app: Awaited<ReturnType<(typeof import('../src/app.js'))['buildApp']>>;
  let db: Awaited<ReturnType<(typeof import('../src/db/client.js'))['getDb']>>;
  let schema: typeof import('../src/db/schema.js');
  let cookie = '';
  let deviceToken = '';
  let userId = '';
  let email = '';
  const password = 'password123';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.APP_SECRET = 'test-secret-that-is-long-enough-1234567890';
    process.env.DATABASE_URL = testUrl!;
    const { resetEnvCacheForTests } = await import('../src/env.js');
    resetEnvCacheForTests();
    const { runMigrations } = await import('../src/db/migrate.js');
    await runMigrations(testUrl);
    const { buildApp } = await import('../src/app.js');
    app = await buildApp();
    schema = await import('../src/db/schema.js');
    const client = await import('../src/db/client.js');
    db = client.getDb();
    email = `allowed-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
    process.env.SIGNUP_ALLOWLIST = `allowed@example.com,${email}`;
    resetEnvCacheForTests();
  });

  afterAll(async () => {
    if (app) await app.close();
    const { closeDb } = await import('../src/db/client.js');
    await closeDb();
  });

  it('enforces the signup allowlist, readiness check and health', async () => {
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    const ready = await app.inject({ method: 'GET', url: '/api/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json().ok).toBe(true);

    const rejected = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'notallowed@example.com', password, client: 'web' },
    });
    expect(rejected.statusCode).toBe(403);

    const created = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password, timezone: 'Europe/London', client: 'web' },
    });
    expect(created.statusCode).toBe(200);
    userId = created.json().user.id;
    const setCookie = created.headers['set-cookie'];
    cookie = String(setCookie).split(';')[0] ?? '';
    expect(cookie).toContain('nimue_session=');

    const androidLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password, client: 'android', deviceName: 'Pixel test' },
    });
    expect(androidLogin.statusCode).toBe(200);
    deviceToken = androidLogin.json().deviceToken;
    expect(deviceToken).toMatch(/^nim_/);

    const devices = await app.inject({
      method: 'GET',
      url: '/api/auth/devices',
      headers: { cookie },
    });
    expect(devices.statusCode).toBe(200);
    expect(
      devices.json().devices.some((d: { deviceName: string }) => d.deviceName === 'Pixel test'),
    ).toBe(true);

    // Wrong password re-entry is rejected.
    const badVerify = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-password',
      headers: { cookie },
      payload: { password: 'wrong' },
    });
    expect(badVerify.statusCode).toBe(401);
  });

  it('supports category lifecycle including delete and recreate', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { cookie },
      payload: { name: 'Side Project', color: '#ff00aa' },
    });
    expect(create.statusCode).toBe(200);
    const catId = create.json().category.id as string;

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { cookie },
      payload: { name: 'side project' },
    });
    expect(duplicate.statusCode).toBe(409);

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/categories/${catId}`,
      headers: { cookie },
    });
    expect(del.statusCode).toBe(200);

    const recreate = await app.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { cookie },
      payload: { name: 'Side Project', color: '#00ffaa' },
    });
    expect(recreate.statusCode).toBe(200);
  });

  it('handles tasks, edit history, recurrence completion and sync', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { cookie },
      payload: {
        title: 'Work on Project X',
        description: 'Ship the MVP',
        priority: 'high',
        dueAt: new Date(Date.now() + 86_400_000).toISOString(),
        recurrenceRule: 'FREQ=DAILY',
        reminderSpec: [{ id: 'r1', mode: 'relative', offsetMinutes: 60 }],
      },
    });
    expect(create.statusCode).toBe(200);
    const taskId = create.json().task.id as string;

    const edit = await app.inject({
      method: 'PATCH',
      url: `/api/tasks/${taskId}`,
      headers: { authorization: `Bearer ${deviceToken}` },
      payload: {
        title: 'Ship Project X MVP',
        description: 'Focus on the core flow first',
        highlighted: true,
      },
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().task.highlighted).toBe(true);

    const complete = await app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/complete`,
      headers: { cookie },
      payload: { occurrenceKey: '2026-12-20' },
    });
    expect(complete.statusCode).toBe(200);

    const reopen = await app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/reopen`,
      headers: { cookie },
      payload: {},
    });
    expect(reopen.statusCode).toBe(200);
    expect(reopen.json().task.status).toBe('todo');

    const events = await app.inject({
      method: 'GET',
      url: `/api/tasks/${taskId}/events`,
      headers: { cookie },
    });
    const kinds = events.json().events.map((e: { kind: string }) => e.kind);
    expect(kinds).toContain('created');
    expect(kinds).toContain('edited');
    expect(kinds).toContain('completed');

    const sync = await app.inject({ method: 'GET', url: '/api/sync', headers: { cookie } });
    expect(sync.statusCode).toBe(200);
    const syncedTask = sync.json().tasks.find((t: { id: string }) => t.id === taskId);
    expect(syncedTask.title).toBe('Ship Project X MVP');
  });

  it('supports standalone calendar events', async () => {
    const startsAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const create = await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: { cookie },
      payload: {
        title: 'Dentist appointment',
        location: 'High Street',
        startsAt,
        endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
        reminderSpec: [{ id: 'er1', mode: 'relative', offsetMinutes: 60 }],
      },
    });
    expect(create.statusCode).toBe(200);
    const eventId = create.json().event.id as string;

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/events/${eventId}`,
      headers: { cookie },
      payload: { title: 'Dentist check-up', location: 'High Street Clinic' },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().event.title).toBe('Dentist check-up');

    const list = await app.inject({ method: 'GET', url: '/api/events', headers: { cookie } });
    expect(list.json().events.some((e: { id: string }) => e.id === eventId)).toBe(true);

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/events/${eventId}`,
      headers: { cookie },
    });
    expect(del.statusCode).toBe(200);
  });

  it('handles Clarify capture fallback, promotion and dismissal', async () => {
    const capture = await app.inject({
      method: 'POST',
      url: '/api/capture',
      headers: { cookie },
      payload: { text: 'that thing with the form', source: 'share', mode: 'auto' },
    });
    expect(capture.statusCode).toBe(200);
    expect(capture.json().kind).toBe('clarification');
    expect(capture.json().clarification.aiNotes).toContain('not configured');
    const clarificationId = capture.json().clarification.id as string;

    const promote = await app.inject({
      method: 'POST',
      url: `/api/clarifications/${clarificationId}/promote`,
      headers: { cookie },
      payload: { title: 'Sort out the form', priority: 'high' },
    });
    expect(promote.statusCode).toBe(200);
    expect(promote.json().task.title).toBe('Sort out the form');
    expect(promote.json().clarification.status).toBe('promoted');
    expect(promote.json().clarification.resolvedTaskId).toBe(promote.json().task.id);

    const added = await app.inject({
      method: 'POST',
      url: '/api/clarifications',
      headers: { cookie },
      payload: { rawText: 'something vague' },
    });
    expect(added.statusCode).toBe(200);
    const secondId = added.json().clarification.id as string;
    const dismissed = await app.inject({
      method: 'DELETE',
      url: `/api/clarifications/${secondId}`,
      headers: { cookie },
    });
    expect(dismissed.statusCode).toBe(200);
    expect(dismissed.json().clarification.status).toBe('dismissed');
  });

  it('confirms and rejects staged AI actions', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { cookie },
      payload: { title: 'Original task title', description: '' },
    });
    const taskId = create.json().task.id as string;

    const [updateAction] = await db
      .insert(schema.pendingActions)
      .values({
        userId,
        toolName: 'update_task',
        toolArgs: { taskId, patch: { title: 'AI proposed title' }, reason: 'e2e' },
        summary: 'Update task title',
      })
      .returning();

    const pending = await app.inject({
      method: 'GET',
      url: '/api/actions/pending',
      headers: { cookie },
    });
    expect(pending.json().actions.some((a: { id: string }) => a.id === updateAction!.id)).toBe(
      true,
    );

    const confirm = await app.inject({
      method: 'POST',
      url: `/api/actions/${updateAction!.id}/confirm`,
      headers: { cookie },
      payload: {},
    });
    expect(confirm.statusCode).toBe(200);
    expect(confirm.json().action.status).toBe('confirmed');

    const taskAfter = await app.inject({
      method: 'GET',
      url: `/api/tasks/${taskId}`,
      headers: { cookie },
    });
    expect(taskAfter.json().task.title).toBe('AI proposed title');
    expect(
      taskAfter
        .json()
        .events.some(
          (e: { actor: string; kind: string }) => e.actor === 'ai' && e.kind === 'edited',
        ),
    ).toBe(true);

    const [rejectAction] = await db
      .insert(schema.pendingActions)
      .values({
        userId,
        toolName: 'delete_task',
        toolArgs: { taskId },
        summary: 'Delete task',
      })
      .returning();

    const reject = await app.inject({
      method: 'POST',
      url: `/api/actions/${rejectAction!.id}/reject`,
      headers: { cookie },
      payload: {},
    });
    expect(reject.statusCode).toBe(200);
    expect(reject.json().action.status).toBe('rejected');

    const stillThere = await app.inject({
      method: 'GET',
      url: `/api/tasks/${taskId}`,
      headers: { cookie },
    });
    expect(stillThere.statusCode).toBe(200);
  });

  it('stores and removes the per-user OpenRouter key and updates settings', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/settings/openrouter-key',
      headers: { cookie },
      payload: { key: 'sk-or-v1-test-key-0123456789abcdef' },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().hasOpenRouterKey).toBe(true);

    const settings = await app.inject({ method: 'GET', url: '/api/settings', headers: { cookie } });
    expect(settings.json().hasOpenRouterKey).toBe(true);
    expect(settings.json().openRouterKeyHint).toContain('…');
    expect(JSON.stringify(settings.json())).not.toContain('0123456789abcdef');

    const patch = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { cookie },
      payload: {
        timezone: 'Europe/London',
        ttsVoice: 'Leda',
        ttsInstructions: 'Speak with a natural British accent.',
        quietHours: { enabled: true, start: '23:00', end: '07:00' },
      },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().settings.timezone).toBe('Europe/London');
    expect(patch.json().settings.quietHours.enabled).toBe(true);

    const del = await app.inject({
      method: 'DELETE',
      url: '/api/settings/openrouter-key',
      headers: { cookie },
    });
    expect(del.statusCode).toBe(200);
    expect(del.json().hasOpenRouterKey).toBe(false);

    // AI endpoints explain that a key is required instead of crashing.
    const chat = await app.inject({
      method: 'POST',
      url: '/api/chat',
      headers: { cookie },
      payload: { message: 'hello' },
    });
    expect(chat.statusCode).toBe(409);
    expect(chat.json().error.code).toBe('ai_not_configured');

    const review = await app.inject({
      method: 'POST',
      url: '/api/review',
      headers: { cookie },
      payload: { scope: 'today' },
    });
    expect(review.statusCode).toBe(409);
    expect(review.json().error.code).toBe('ai_not_configured');

    const tts = await app.inject({
      method: 'POST',
      url: '/api/review/tts',
      headers: { cookie },
      payload: { text: 'Hello there' },
    });
    expect(tts.statusCode).toBe(409);
    expect(tts.json().error.code).toBe('ai_not_configured');

    const chatStream = await app.inject({
      method: 'POST',
      url: '/api/chat/stream',
      headers: { cookie },
      payload: { message: 'hello' },
    });
    expect(chatStream.statusCode).toBe(409);
    expect(chatStream.json().error.code).toBe('ai_not_configured');

    const reviewStream = await app.inject({
      method: 'POST',
      url: '/api/review/stream',
      headers: { cookie },
      payload: { scope: 'today', mode: 'quick' },
    });
    expect(reviewStream.statusCode).toBe(409);
    expect(reviewStream.json().error.code).toBe('ai_not_configured');
  });

  it('gates dangerous operations behind password re-entry and records them', async () => {
    const [conv] = await db
      .insert(schema.conversations)
      .values({ userId, title: 'Test conversation' })
      .returning();
    await db.insert(schema.messages).values([
      { userId, conversationId: conv!.id, role: 'user', content: 'hello' },
      { userId, conversationId: conv!.id, role: 'assistant', content: 'hi there' },
    ]);
    await db.insert(schema.memories).values({
      userId,
      conversationId: conv!.id,
      kind: 'summary',
      content: 'Earlier chat summary',
    });

    const condenseNoKey = await app.inject({
      method: 'POST',
      url: '/api/danger/condense',
      headers: { cookie },
      payload: { password, conversationId: conv!.id },
    });
    expect(condenseNoKey.statusCode).toBe(409);
    expect(condenseNoKey.json().error.code).toBe('ai_not_configured');

    // The conversation endpoint exposes condensed memories for in-chat visibility.
    const convView = await app.inject({
      method: 'GET',
      url: `/api/conversations/${conv!.id}`,
      headers: { cookie },
    });
    expect(convView.statusCode).toBe(200);
    expect(convView.json().messages.length).toBe(2);
    expect(convView.json().memories.some((m: { kind: string }) => m.kind === 'summary')).toBe(true);

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/danger/clear-history',
      headers: { cookie },
      payload: { password: 'nope' },
    });
    expect(wrong.statusCode).toBe(401);

    const clear = await app.inject({
      method: 'POST',
      url: '/api/danger/clear-history',
      headers: { cookie },
      payload: { password },
    });
    expect(clear.statusCode).toBe(200);
    expect(clear.json().deletedConversations).toBeGreaterThanOrEqual(1);
    expect(clear.json().deletedMessages).toBeGreaterThanOrEqual(2);
    expect(clear.json().deletedMemories).toBeGreaterThanOrEqual(1);

    const memories = await app.inject({ method: 'GET', url: '/api/memories', headers: { cookie } });
    expect(memories.json().memories.length).toBe(0);
    const conversations = await app.inject({
      method: 'GET',
      url: '/api/conversations',
      headers: { cookie },
    });
    expect(conversations.json().conversations.length).toBe(0);

    const sysEvents = await app.inject({
      method: 'GET',
      url: '/api/system-events',
      headers: { cookie },
    });
    expect(
      sysEvents.json().events.some((e: { kind: string }) => e.kind === 'history_deleted'),
    ).toBe(true);

    const usage = await app.inject({
      method: 'GET',
      url: '/api/usage?days=30',
      headers: { cookie },
    });
    expect(usage.statusCode).toBe(200);
    expect(usage.json().summary.totals.calls).toBe(0);
  });
});

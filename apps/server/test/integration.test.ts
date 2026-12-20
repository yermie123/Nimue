import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../src/env.js';

const testUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testUrl)('API integration (requires TEST_DATABASE_URL)', () => {
  let app: Awaited<ReturnType<(typeof import('../src/app.js'))['buildApp']>>;
  let cookie = '';
  let deviceToken = '';
  let email = '';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.APP_SECRET = 'test-secret-that-is-long-enough-1234567890';
    process.env.DATABASE_URL = testUrl!;
    process.env.SIGNUP_ALLOWLIST = '';
    const { runMigrations } = await import('../src/db/migrate.js');
    await runMigrations(testUrl);
    const { buildApp } = await import('../src/app.js');
    app = await buildApp();
    email = `test-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  });

  afterAll(async () => {
    if (app) await app.close();
    const { closeDb } = await import('../src/db/client.js');
    await closeDb();
  });

  it('registers, creates and completes a task, captures to Clarify, and syncs', async () => {
    const register = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'password123', timezone: 'Europe/London', client: 'web' },
    });
    expect(register.statusCode).toBe(200);
    const setCookie = register.headers['set-cookie'];
    expect(setCookie).toBeTruthy();
    cookie = String(setCookie).split(';')[0] ?? '';

    const androidLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password: 'password123', client: 'android', deviceName: 'Test phone' },
    });
    expect(androidLogin.statusCode).toBe(200);
    deviceToken = androidLogin.json().deviceToken;
    expect(deviceToken).toMatch(/^nim_/);

    const categories = await app.inject({
      method: 'GET',
      url: '/api/categories',
      headers: { cookie },
    });
    expect(categories.statusCode).toBe(200);
    expect(categories.json().categories.length).toBeGreaterThan(0);
    const categoryId = categories.json().categories[0].id;

    const create = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { authorization: `Bearer ${deviceToken}` },
      payload: {
        title: 'Work on Project X',
        description: 'Ship the MVP milestone',
        categoryId,
        priority: 'high',
        recurrenceRule: 'FREQ=DAILY',
      },
    });
    expect(create.statusCode).toBe(200);
    const taskId = create.json().task.id as string;

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/tasks/${taskId}`,
      headers: { cookie },
      payload: { title: 'Ship Project X MVP' },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().task.title).toBe('Ship Project X MVP');

    const events = await app.inject({
      method: 'GET',
      url: `/api/tasks/${taskId}/events`,
      headers: { cookie },
    });
    expect(events.json().events.some((e: { kind: string }) => e.kind === 'edited')).toBe(true);

    const complete = await app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/complete`,
      headers: { cookie },
      payload: {},
    });
    expect(complete.statusCode).toBe(200);

    const capture = await app.inject({
      method: 'POST',
      url: '/api/capture',
      headers: { cookie },
      payload: { text: 'that thing with the form', source: 'web', mode: 'auto' },
    });
    expect(capture.statusCode).toBe(200);
    expect(capture.json().kind).toBe('clarification');

    const sync = await app.inject({
      method: 'GET',
      url: '/api/sync',
      headers: { cookie },
    });
    expect(sync.statusCode).toBe(200);
    expect(sync.json().tasks.some((t: { id: string }) => t.id === taskId)).toBe(true);
    expect(sync.json().clarifications.length).toBeGreaterThan(0);
  });
});

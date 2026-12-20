import { beforeAll, describe, expect, it } from 'vitest';

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.APP_SECRET = 'test-secret-that-is-long-enough-1234567890';
});

describe('app basics', () => {
  it('responds to health checks and returns JSON errors for unknown routes', async () => {
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();
    try {
      const health = await app.inject({ method: 'GET', url: '/api/health' });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ ok: true, service: 'nimue-api' });

      const missing = await app.inject({ method: 'GET', url: '/api/nope' });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().error.code).toBe('not_found');

      const unauth = await app.inject({ method: 'GET', url: '/api/tasks' });
      expect(unauth.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});

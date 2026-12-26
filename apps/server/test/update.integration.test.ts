import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../src/env.js';

const testUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testUrl)('Server-side update proxy', () => {
  let app: Awaited<ReturnType<(typeof import('../src/app.js'))['buildApp']>>;
  let mockServer: Server;
  let cookie = '';
  let githubCalls = 0;
  let lastAuthHeader = '';
  const email = `updates-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

  beforeAll(async () => {
    mockServer = createServer((req, res) => {
      githubCalls += 1;
      lastAuthHeader = String(req.headers.authorization ?? '');
      const repo = /\/repos\/([^/]+\/[^/]+)\/releases\/latest/.exec(req.url ?? '')?.[1] ?? '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          tag_name: 'v0.9.0',
          html_url: `https://github.com/${repo}/releases/tag/v0.9.0`,
          body: 'Release notes for 0.9.0',
          published_at: '2026-12-26T00:00:00Z',
          assets: [
            {
              name: 'nimue-0.9.0.apk',
              browser_download_url: `https://github.com/${repo}/releases/download/v0.9.0/nimue-0.9.0.apk`,
            },
          ],
        }),
      );
    });
    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const address = mockServer.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    process.env.NODE_ENV = 'test';
    process.env.APP_SECRET = 'test-secret-that-is-long-enough-1234567890';
    process.env.DATABASE_URL = testUrl!;
    process.env.SIGNUP_ALLOWLIST = '';
    process.env.GITHUB_API_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.GITHUB_TOKEN = 'test-gh-token';
    process.env.UPDATE_REPO = 'yermie123/Nimue';
    process.env.UPDATE_CHECK_TTL_SECONDS = '60';
    const { resetEnvCacheForTests } = await import('../src/env.js');
    resetEnvCacheForTests();
    const { runMigrations } = await import('../src/db/migrate.js');
    await runMigrations(testUrl);
    const { buildApp } = await import('../src/app.js');
    app = await buildApp();

    const register = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'password123', client: 'web' },
    });
    expect(register.statusCode).toBe(200);
    cookie = String(register.headers['set-cookie']).split(';')[0] ?? '';
  });

  afterAll(async () => {
    if (app) await app.close();
    const { closeDb } = await import('../src/db/client.js');
    await closeDb();
    if (mockServer) await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  });

  it('requires authentication', async () => {
    const unauth = await app.inject({ method: 'GET', url: '/api/update/latest' });
    expect(unauth.statusCode).toBe(401);
  });

  it('fetches the latest release through the VPS and caches it', async () => {
    githubCalls = 0;
    const first = await app.inject({
      method: 'GET',
      url: '/api/update/latest',
      headers: { cookie },
    });
    expect(first.statusCode).toBe(200);
    const payload = first.json();
    expect(payload.version).toBe('0.9.0');
    expect(payload.tagName).toBe('v0.9.0');
    expect(payload.downloadUrl).toBe(
      'https://github.com/yermie123/Nimue/releases/download/v0.9.0/nimue-0.9.0.apk',
    );
    expect(payload.notes).toContain('0.9.0');
    expect(githubCalls).toBe(1);
    expect(lastAuthHeader).toBe('Bearer test-gh-token');

    const second = await app.inject({
      method: 'GET',
      url: '/api/update/latest',
      headers: { cookie },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().version).toBe('0.9.0');
    expect(githubCalls).toBe(1);

    const custom = await app.inject({
      method: 'GET',
      url: '/api/update/latest?repo=someone%2Felse',
      headers: { cookie },
    });
    expect(custom.statusCode).toBe(200);
    expect(githubCalls).toBe(2);
    expect(custom.json().downloadUrl).toContain('someone/else');

    const invalid = await app.inject({
      method: 'GET',
      url: '/api/update/latest?repo=not-a-repo',
      headers: { cookie },
    });
    expect(invalid.statusCode).toBe(400);
  });
});

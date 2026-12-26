import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser } from '../lib/auth.js';
import { AppError } from '../lib/errors.js';
import { getEnv } from '../env.js';

const repoPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

interface GitHubRelease {
  tag_name?: string;
  html_url?: string;
  body?: string | null;
  published_at?: string | null;
  assets?: Array<{ name?: string; browser_download_url?: string }>;
}

export interface UpdatePayload {
  version: string;
  tagName: string;
  downloadUrl: string;
  notes: string;
  htmlUrl: string | null;
  publishedAt: string | null;
  checkedAt: string;
}

interface CachedUpdate {
  data: UpdatePayload;
  fetchedAt: number;
}

const cache = new Map<string, CachedUpdate>();

export function clearUpdateCache(): void {
  cache.clear();
}

export async function updateRoutes(app: FastifyInstance): Promise<void> {
  app.get('/update/latest', async (request) => {
    await requireUser(request);
    const env = getEnv();
    const query = z
      .object({ repo: z.string().regex(repoPattern).optional() })
      .parse(request.query ?? {});
    const repo = query.repo ?? env.UPDATE_REPO;
    if (!repoPattern.test(repo)) {
      throw new AppError(400, 'bad_request', 'Invalid repository format (expected owner/name)');
    }

    const now = Date.now();
    const cached = cache.get(repo);
    if (cached && now - cached.fetchedAt < env.UPDATE_CHECK_TTL_SECONDS * 1000) {
      return cached.data;
    }

    try {
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': `${env.OPENROUTER_APP_TITLE || 'Nimue'}-Server`,
        'X-GitHub-Api-Version': '2022-11-28',
      };
      if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
      const base = env.GITHUB_API_BASE_URL.replace(/\/$/, '');
      const response = await fetch(`${base}/repos/${repo}/releases/latest`, { headers });
      if (!response.ok) {
        if (response.status === 403 || response.status === 429) {
          throw new AppError(
            502,
            'github_rate_limited',
            'GitHub API rate limit reached; try again later.',
          );
        }
        throw new AppError(
          502,
          'github_error',
          `GitHub returned HTTP ${response.status} while checking the latest release.`,
        );
      }
      const json = (await response.json()) as GitHubRelease;
      const tagName = json.tag_name?.trim();
      const version = tagName?.replace(/^v/i, '').trim();
      const assets = json.assets ?? [];
      const apk = assets.find(
        (asset) =>
          typeof asset.name === 'string' &&
          asset.name.toLowerCase().endsWith('.apk') &&
          typeof asset.browser_download_url === 'string',
      );
      if (!tagName || !version || !apk?.browser_download_url) {
        throw new AppError(
          502,
          'github_error',
          'The latest GitHub release does not contain an APK asset.',
        );
      }
      const payload: UpdatePayload = {
        version,
        tagName,
        downloadUrl: apk.browser_download_url,
        notes: (json.body ?? '').slice(0, 4000),
        htmlUrl: json.html_url ?? null,
        publishedAt: json.published_at ?? null,
        checkedAt: new Date().toISOString(),
      };
      cache.set(repo, { data: payload, fetchedAt: now });
      return payload;
    } catch (err) {
      if (cached) return cached.data;
      if (err instanceof AppError) throw err;
      throw new AppError(
        502,
        'github_error',
        err instanceof Error ? err.message : 'Could not check GitHub releases.',
      );
    }
  });
}

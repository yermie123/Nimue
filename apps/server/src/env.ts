import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';
import { FALLBACK_DEFAULTS } from '@nimue/shared';

// Support both running from the repo root and from apps/server.
for (const candidate of [
  resolve(process.cwd(), '.env'),
  resolve(process.cwd(), '../../.env'),
  resolve(process.cwd(), '../.env'),
]) {
  if (existsSync(candidate)) {
    dotenv.config({ path: candidate, override: false });
  }
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3000),
  WEB_ORIGIN: z.string().default('http://localhost:4321'),
  DATABASE_URL: z.string().min(1).default('postgres://nimue:nimue@localhost:5432/nimue'),
  TEST_DATABASE_URL: z.string().optional(),
  APP_SECRET: z.string().min(16).default('dev-only-change-me-please-32chars'),
  SIGNUP_ALLOWLIST: z.string().default(''),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  DEVICE_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(365),
  OPENROUTER_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1'),
  OPENROUTER_APP_TITLE: z.string().default('Nimue'),
  OPENROUTER_HTTP_REFERER: z.string().default('http://localhost:4321'),
  DEFAULT_CHAT_MODEL: z.string().default(FALLBACK_DEFAULTS.chatModel),
  DEFAULT_VOICE_MODEL: z.string().default(FALLBACK_DEFAULTS.voiceModel),
  DEFAULT_TTS_MODEL: z.string().default(FALLBACK_DEFAULTS.ttsModel),
  DEFAULT_TTS_VOICE: z.string().default(FALLBACK_DEFAULTS.ttsVoice),
  DEFAULT_TTS_INSTRUCTIONS: z.string().default(FALLBACK_DEFAULTS.ttsInstructions),
  DEFAULT_STT_MODEL: z.string().default(FALLBACK_DEFAULTS.sttModel),
  CONTEXT_CONDENSE_CHAR_THRESHOLD: z.coerce.number().int().positive().default(120000),
  CONTEXT_RECENT_MESSAGES: z.coerce.number().int().positive().default(40),
  CONTEXT_KEEP_AFTER_CONDENSE: z.coerce.number().int().positive().default(20),
  CONTEXT_DIGEST_MIN_MESSAGES: z.coerce.number().int().positive().default(8),
  CONTEXT_DIGEST_MIN_CHARS: z.coerce.number().int().positive().default(1200),
  CONTEXT_DIGEST_KEEP_MESSAGES: z.coerce.number().int().positive().default(4),
  GITHUB_API_BASE_URL: z.string().url().default('https://api.github.com'),
  GITHUB_TOKEN: z.string().optional(),
  UPDATE_REPO: z.string().default('yermie123/Nimue'),
  UPDATE_CHECK_TTL_SECONDS: z.coerce.number().int().positive().default(900),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function getEnv(): Env {
  if (!cached) {
    cached = envSchema.parse(process.env);
  }
  return cached;
}

export function resetEnvCacheForTests(): void {
  cached = null;
}

export function signupAllowlist(): string[] {
  return getEnv()
    .SIGNUP_ALLOWLIST.split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

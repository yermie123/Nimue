import argon2 from 'argon2';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import { DEFAULT_CATEGORIES, type UserSettings } from '@nimue/shared';
import { getDb } from '../db/client.js';
import { apiTokens, categories, sessions, users } from '../db/schema.js';
import { getEnv, signupAllowlist } from '../env.js';
import { decryptSecret, generateToken, hashToken, hintSecret } from './crypto.js';
import { AppError, aiNotConfigured, conflict, forbidden, unauthorized } from './errors.js';
import { defaultSettings, normalizeSettings } from './settings.js';

export type User = InferSelectModel<typeof users>;

export const SESSION_COOKIE = 'nimue_session';

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function isSignupAllowed(email: string): boolean {
  const allowlist = signupAllowlist();
  if (allowlist.length === 0) return true;
  return allowlist.includes(email.trim().toLowerCase());
}

export async function registerUser(
  email: string,
  password: string,
  timezone?: string,
): Promise<User> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!isSignupAllowed(normalizedEmail)) {
    throw forbidden('This email is not allowed to sign up on this instance.');
  }
  const existing = await getDb()
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);
  if (existing.length > 0) throw conflict('An account with that email already exists.');

  const settings: UserSettings = defaultSettings();
  if (timezone) settings.timezone = timezone;
  const passwordHash = await hashPassword(password);
  const [user] = await getDb()
    .insert(users)
    .values({ email: normalizedEmail, passwordHash, settings })
    .returning();

  if (!user) throw new AppError(500, 'internal', 'Failed to create user');

  await getDb()
    .insert(categories)
    .values(
      DEFAULT_CATEGORIES.map((c, index) => ({
        userId: user.id,
        name: c.name,
        color: c.color,
        icon: c.icon,
        sortOrder: index,
        isDefault: true,
      })),
    );
  return user;
}

export async function verifyUserCredentials(email: string, password: string): Promise<User> {
  const normalizedEmail = email.trim().toLowerCase();
  const [user] = await getDb()
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);
  if (!user) throw unauthorized('Invalid email or password');
  const ok = await verifyPassword(user.passwordHash, password);
  if (!ok) throw unauthorized('Invalid email or password');
  return user;
}

export async function createSession(
  userId: string,
  userAgent?: string,
): Promise<{
  token: string;
  expiresAt: Date;
}> {
  const env = getEnv();
  const token = generateToken('sess');
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  await getDb()
    .insert(sessions)
    .values({
      userId,
      tokenHash: hashToken(token),
      userAgent: userAgent?.slice(0, 300) ?? null,
      expiresAt,
    });
  return { token, expiresAt };
}

export async function createDeviceToken(
  userId: string,
  deviceName: string,
): Promise<{ token: string; id: string; expiresAt: Date; prefix: string }> {
  const env = getEnv();
  const token = generateToken('nim');
  const expiresAt = new Date(Date.now() + env.DEVICE_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  const prefix = token.slice(0, 12);
  const [row] = await getDb()
    .insert(apiTokens)
    .values({
      userId,
      deviceName: deviceName.slice(0, 120) || 'Android device',
      tokenHash: hashToken(token),
      tokenPrefix: prefix,
      expiresAt,
    })
    .returning({ id: apiTokens.id });
  return { token, id: row?.id ?? '', expiresAt, prefix };
}

export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: getEnv().NODE_ENV === 'production',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim();
}

export async function resolveUser(request: FastifyRequest): Promise<User | null> {
  const db = getDb();
  const bearer = bearerToken(request);
  if (bearer) {
    const [row] = await db
      .select({ user: users, tokenId: apiTokens.id })
      .from(apiTokens)
      .innerJoin(users, eq(apiTokens.userId, users.id))
      .where(
        and(
          eq(apiTokens.tokenHash, hashToken(bearer)),
          isNull(apiTokens.revokedAt),
          gt(apiTokens.expiresAt, new Date()),
        ),
      )
      .limit(1);
    if (!row) return null;
    void db
      .update(apiTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiTokens.id, row.tokenId))
      .catch(() => undefined);
    return row.user;
  }

  const cookie = request.cookies[SESSION_COOKIE];
  if (!cookie) return null;
  const [row] = await db
    .select({ user: users, sessionId: sessions.id })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, hashToken(cookie)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row) return null;
  void db
    .update(sessions)
    .set({ lastUsedAt: new Date() })
    .where(eq(sessions.id, row.sessionId))
    .catch(() => undefined);
  return row.user;
}

export async function requireUser(request: FastifyRequest): Promise<User> {
  const user = await resolveUser(request);
  if (!user) throw unauthorized();
  return user;
}

export async function revokeSessionByToken(token: string): Promise<void> {
  await getDb()
    .delete(sessions)
    .where(eq(sessions.tokenHash, hashToken(token)));
}

export async function revokeBearerToken(token: string): Promise<void> {
  await getDb()
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(eq(apiTokens.tokenHash, hashToken(token)));
}

export async function requireReauth(user: User, password: string): Promise<void> {
  const ok = await verifyPassword(user.passwordHash, password);
  if (!ok) throw unauthorized('Password confirmation failed');
}

export function userSettings(user: User): UserSettings {
  return normalizeSettings(user.settings);
}

export function hasOpenRouterKey(user: User): boolean {
  return Boolean(user.openrouterKeyEnc);
}

export function openRouterKeyHint(user: User): string | null {
  return user.openrouterKeyHint;
}

export interface AiConfig {
  apiKey: string;
  settings: UserSettings;
}

export function resolveAiConfig(user: User): AiConfig {
  if (!user.openrouterKeyEnc) throw aiNotConfigured();
  let apiKey: string;
  try {
    apiKey = decryptSecret(user.openrouterKeyEnc);
  } catch {
    throw aiNotConfigured(
      'Stored OpenRouter key could not be decrypted. Please re-enter it in Settings.',
    );
  }
  return { apiKey, settings: normalizeSettings(user.settings) };
}

export function resolveOptionalAiConfig(user: User): AiConfig | null {
  try {
    return resolveAiConfig(user);
  } catch {
    return null;
  }
}

export function setEncryptedOpenRouterKey(
  userId: string,
  key: string,
  encrypted: string,
): Promise<unknown> {
  const trimmed = key.trim();
  return getDb()
    .update(users)
    .set({
      openrouterKeyEnc: encrypted,
      openrouterKeyHint: hintSecret(trimmed),
      openrouterKeyUpdatedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));
}

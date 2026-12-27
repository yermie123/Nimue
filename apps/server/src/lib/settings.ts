import { userSettingsSchema, type UserSettings } from '@nimue/shared';
import { getEnv } from '../env.js';

export function defaultSettings(): UserSettings {
  const env = getEnv();
  return userSettingsSchema.parse({
    chatModel: env.DEFAULT_CHAT_MODEL,
    voiceModel: env.DEFAULT_VOICE_MODEL,
    ttsModel: env.DEFAULT_TTS_MODEL,
    ttsVoice: env.DEFAULT_TTS_VOICE,
    ttsInstructions: env.DEFAULT_TTS_INSTRUCTIONS,
    sttModel: env.DEFAULT_STT_MODEL,
  });
}

export function normalizeSettings(raw: unknown): UserSettings {
  const base = defaultSettings();
  const parsed = userSettingsSchema.partial().safeParse(raw ?? {});
  if (!parsed.success) return base;
  return userSettingsSchema.parse({
    ...base,
    ...parsed.data,
    quietHours: { ...base.quietHours, ...(parsed.data.quietHours ?? {}) },
    reviewSchedule: { ...base.reviewSchedule, ...(parsed.data.reviewSchedule ?? {}) },
    periodicNotifications: {
      ...base.periodicNotifications,
      ...(parsed.data.periodicNotifications ?? {}),
    },
  });
}

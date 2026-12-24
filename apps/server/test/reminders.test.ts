import { describe, expect, it } from 'vitest';
import { userSettingsSchema } from '@nimue/shared';
import { fallbackReminderMessages } from '../src/lib/reminder-message.js';

describe('reminder message variants', () => {
  it('provides four distinct caring fallback messages for an item', () => {
    const messages = fallbackReminderMessages('Call the dentist', new Date('2026-12-24T10:00:00Z'));
    expect(messages.length).toBeGreaterThanOrEqual(4);
    expect(new Set(messages).size).toBe(messages.length);
    for (const message of messages) {
      expect(message).toContain('Call the dentist');
      expect(message.length).toBeGreaterThan(80);
      expect(message.length).toBeLessThanOrEqual(300);
    }
  });
});

describe('occasional notification settings', () => {
  it('defaults to disabled with two preferred times', () => {
    const settings = userSettingsSchema.parse({
      chatModel: 'mock/model',
      ttsModel: 'mock/tts',
      ttsVoice: 'Leda',
      sttModel: 'mock/stt',
    });
    expect(settings.periodicNotifications.enabled).toBe(false);
    expect(settings.periodicNotifications.times).toEqual(['08:30', '18:30']);
  });
});

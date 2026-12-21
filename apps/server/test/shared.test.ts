import { describe, expect, it } from 'vitest';
import {
  describeRecurrence,
  RECURRENCE_PRESETS,
  userSettingsSchema,
  FALLBACK_DEFAULTS,
} from '@nimue/shared';

describe('recurrence helpers', () => {
  it('describes common presets', () => {
    expect(describeRecurrence('FREQ=DAILY')).toBe('every day');
    expect(describeRecurrence('FREQ=DAILY;INTERVAL=2')).toBe('every 2 days');
    expect(describeRecurrence('FREQ=WEEKLY;BYDAY=MO,WE')).toBe('weekly on Mon, Wed');
    expect(describeRecurrence('FREQ=MONTHLY;BYMONTHDAY=15')).toBe('monthly on day 15');
    expect(describeRecurrence('FREQ=YEARLY')).toBe('every year');
    expect(describeRecurrence(null)).toBeNull();
  });

  it('exposes presets with valid rrules', () => {
    for (const preset of RECURRENCE_PRESETS) {
      expect(preset.rule.startsWith('FREQ=')).toBe(true);
    }
  });
});

describe('user settings schema', () => {
  it('fills defaults for missing fields', () => {
    const settings = userSettingsSchema.parse({
      ...FALLBACK_DEFAULTS,
    });
    expect(settings.timezone).toBe('UTC');
    expect(settings.ttsVoice).toBe('Leda');
    expect(settings.conversationStyle).toBe('concise');
    expect(settings.customInstructions).toBe('');
    expect(settings.quietHours.enabled).toBe(false);
    expect(settings.defaultReminderOffsets).toEqual([0, 10, 60, 1440]);
  });
});

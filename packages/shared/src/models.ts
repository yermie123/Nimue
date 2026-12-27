export const FALLBACK_DEFAULTS = {
  chatModel: 'deepseek/deepseek-v4.1-flash-1214',
  voiceModel: 'google/gemini-3.5-flash-lite',
  ttsModel: 'google/gemini-3.8-flash-lite-tts',
  ttsVoice: 'Leda',
  ttsInstructions: 'Speak with a natural British accent.',
  sttModel: 'qwen/qwen-audio-3.1-asr-flash',
} as const;

export const SUGGESTED_CHAT_MODELS = [
  'deepseek/deepseek-v4.1-flash-1214',
  'google/gemini-3.5-flash-lite',
] as const;

export const SUGGESTED_TTS_VOICES = [
  'Leda',
  'Kore',
  'Aoede',
  'Puck',
  'Charon',
  'Fenrir',
  'Zephyr',
] as const;

export const DEFAULT_CATEGORIES = [
  { name: 'Personal', color: '#7c9cff', icon: 'home' },
  { name: 'Work', color: '#f2a65a', icon: 'briefcase' },
  { name: 'Home', color: '#6fd3a8', icon: 'house' },
  { name: 'Health', color: '#f27a9b', icon: 'heart' },
  { name: 'Errands', color: '#b591ff', icon: 'bag' },
] as const;

export const DEFAULT_REMINDER_OFFSETS = [0, 10, 60, 1440] as const;

export const REMINDER_PRESET_LABELS: Record<number, string> = {
  0: 'At time',
  10: '10 minutes before',
  30: '30 minutes before',
  60: '1 hour before',
  180: '3 hours before',
  1440: '1 day before',
  2880: '2 days before',
};

export const CLARIFY_LABELS = ['Clarify', 'Inbox', 'Triage'] as const;

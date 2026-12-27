import { z } from 'zod';
import { FALLBACK_DEFAULTS } from './models.js';

export const taskStatusSchema = z.enum(['todo', 'done', 'cancelled']);
export const prioritySchema = z.enum(['low', 'medium', 'high']);
export const taskSourceSchema = z.enum(['manual', 'share', 'voice', 'web', 'chat', 'clarify']);
export const actorSchema = z.enum(['user', 'ai', 'system']);
export const clarificationStatusSchema = z.enum(['pending', 'promoted', 'dismissed']);
export const reminderModeSchema = z.enum(['relative', 'absolute']);
export const messageRoleSchema = z.enum(['user', 'assistant', 'system', 'tool']);

export const reminderSpecSchema = z.object({
  id: z.string().min(1),
  mode: reminderModeSchema,
  offsetMinutes: z
    .number()
    .int()
    .min(0)
    .max(60 * 24 * 365)
    .optional(),
  at: z.string().datetime().optional(),
  label: z.string().max(120).optional(),
});
export type ReminderSpec = z.infer<typeof reminderSpecSchema>;

export const quietHoursSchema = z.object({
  enabled: z.boolean().default(false),
  start: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default('22:00'),
  end: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default('07:00'),
});

export const reviewScheduleSchema = z.object({
  enabled: z.boolean().default(false),
  morningTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default('08:00'),
  eveningTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default('20:30'),
});

export const periodicNotificationsSchema = z.object({
  enabled: z.boolean().default(false),
  times: z
    .array(z.string().regex(/^\d{2}:\d{2}$/))
    .max(8)
    .default(['08:30', '18:30']),
});
export type PeriodicNotifications = z.infer<typeof periodicNotificationsSchema>;

export const conversationStyleSchema = z.enum(['ultra_concise', 'concise', 'balanced', 'warm']);

export const userSettingsSchema = z.object({
  chatModel: z.string().min(1),
  voiceModel: z.string().min(1).default(FALLBACK_DEFAULTS.voiceModel),
  ttsModel: z.string().min(1),
  ttsVoice: z.string().min(1),
  ttsInstructions: z.string().max(500).default('Speak with a natural British accent.'),
  sttModel: z.string().min(1),
  timezone: z.string().min(1).default('UTC'),
  conversationStyle: conversationStyleSchema.default('concise'),
  customInstructions: z.string().max(1000).default(''),
  defaultReminderOffsets: z.array(z.number().int().min(0)).default([0, 10, 60, 1440]),
  quietHours: quietHoursSchema.default({ enabled: false, start: '22:00', end: '07:00' }),
  reviewSchedule: reviewScheduleSchema.default({
    enabled: false,
    morningTime: '08:00',
    eveningTime: '20:30',
  }),
  periodicNotifications: periodicNotificationsSchema.default({
    enabled: false,
    times: ['08:30', '18:30'],
  }),
});
export type UserSettings = z.infer<typeof userSettingsSchema>;
export type ConversationStyle = z.infer<typeof conversationStyleSchema>;

export const userSettingsPatchSchema = userSettingsSchema.partial();

export const registerSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(8).max(200),
  timezone: z.string().min(1).max(64).optional(),
});

export const loginSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(200),
  client: z.enum(['web', 'android']).default('web'),
  deviceName: z.string().max(120).optional(),
});

export const taskCreateSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(20000).default(''),
  categoryId: z.string().uuid().nullable().optional(),
  priority: prioritySchema.default('medium'),
  dueAt: z.string().datetime().nullable().optional(),
  scheduledStart: z.string().datetime().nullable().optional(),
  scheduledEnd: z.string().datetime().nullable().optional(),
  allDay: z.boolean().default(false),
  recurrenceRule: z.string().max(500).nullable().optional(),
  recurrenceTimezone: z.string().max(64).nullable().optional(),
  reminderSpec: z.array(reminderSpecSchema).max(10).default([]),
  highlighted: z.boolean().default(false),
  source: taskSourceSchema.default('manual'),
});

export const taskUpdateSchema = taskCreateSchema.partial().extend({
  status: taskStatusSchema.optional(),
});

export const categoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#7c9cff'),
  icon: z.string().max(40).default('tag'),
  sortOrder: z.number().int().default(0),
});

export const categoryUpdateSchema = categoryCreateSchema.partial();

export const eventCreateSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(20000).default(''),
  location: z.string().max(300).nullable().optional(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().nullable().optional(),
  allDay: z.boolean().default(false),
  categoryId: z.string().uuid().nullable().optional(),
  recurrenceRule: z.string().max(500).nullable().optional(),
  recurrenceTimezone: z.string().max(64).nullable().optional(),
  reminderSpec: z.array(reminderSpecSchema).max(10).default([]),
});

export const eventUpdateSchema = eventCreateSchema.partial();

export const clarificationCreateSchema = z.object({
  rawText: z.string().trim().min(1).max(2000),
});

export const clarificationUpdateSchema = z.object({
  status: clarificationStatusSchema.optional(),
  aiNotes: z.string().max(4000).nullable().optional(),
  resolvedTaskId: z.string().uuid().nullable().optional(),
});

export const captureSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  source: taskSourceSchema.default('manual'),
  mode: z.enum(['auto', 'clarify']).default('auto'),
});

export const chatRequestSchema = z.object({
  conversationId: z.string().uuid().nullable().optional(),
  message: z.string().trim().min(1).max(8000),
  voiceMode: z.boolean().default(false),
});

export const reviewRequestSchema = z.object({
  conversationId: z.string().uuid().nullable().optional(),
  scope: z.enum(['today', 'all_open']).default('today'),
  mode: z.enum(['quick', 'full']).default('full'),
});

export const ttsRequestSchema = z.object({
  text: z.string().trim().min(1).max(12000),
  taskId: z.string().uuid().nullable().optional(),
});

export const sttRequestSchema = z.object({
  audioBase64: z.string().min(1),
  mimeType: z.string().default('audio/wav'),
  language: z.string().max(16).optional(),
});

export const workflowActionSchema = z.object({
  id: z.string().min(1),
  kind: z.enum([
    'task_create',
    'task_update',
    'task_complete',
    'task_delete',
    'event_create',
    'event_update',
    'event_delete',
    'clarification_create',
    'clarification_promote',
  ]),
  summary: z.string(),
  payload: z.record(z.unknown()),
  status: z.enum(['applied', 'pending_confirmation']).default('applied'),
});

export const openrouterKeySchema = z.object({
  key: z.string().trim().min(20).max(300),
});

export const dangerPasswordSchema = z.object({
  password: z.string().min(1).max(200),
});

export interface TaskDto {
  id: string;
  userId: string;
  categoryId: string | null;
  title: string;
  description: string;
  status: 'todo' | 'done' | 'cancelled';
  priority: 'low' | 'medium' | 'high';
  dueAt: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  allDay: boolean;
  recurrenceRule: string | null;
  recurrenceTimezone: string | null;
  reminderSpec: ReminderSpec[];
  reminderMessage: string | null;
  reminderMessages: string[];
  highlighted: boolean;
  aiConfidence: number | null;
  source: 'manual' | 'share' | 'voice' | 'web' | 'chat' | 'clarify';
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CategoryDto {
  id: string;
  userId: string;
  name: string;
  color: string;
  icon: string;
  sortOrder: number;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CalendarEventDto {
  id: string;
  userId: string;
  categoryId: string | null;
  title: string;
  description: string;
  location: string | null;
  startsAt: string;
  endsAt: string | null;
  allDay: boolean;
  recurrenceRule: string | null;
  recurrenceTimezone: string | null;
  reminderSpec: ReminderSpec[];
  reminderMessage: string | null;
  reminderMessages: string[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ClarificationDto {
  id: string;
  userId: string;
  rawText: string;
  status: 'pending' | 'promoted' | 'dismissed';
  aiNotes: string | null;
  resolvedTaskId: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface MemoryDto {
  id: string;
  conversationId: string | null;
  kind: 'summary' | 'fact' | 'preference' | 'vibe';
  content: string;
  sourceStartAt: string | null;
  sourceEndAt: string | null;
  createdAt: string;
}

export interface TaskEventDto {
  id: string;
  taskId: string;
  userId: string;
  actor: 'user' | 'ai' | 'system';
  kind: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  note: string | null;
  createdAt: string;
}

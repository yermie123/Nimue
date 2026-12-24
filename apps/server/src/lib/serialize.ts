import type { InferSelectModel } from 'drizzle-orm';
import type {
  CalendarEventDto,
  CategoryDto,
  ClarificationDto,
  TaskDto,
  TaskEventDto,
} from '@nimue/shared';
import type {
  aiUsage,
  categories,
  clarifications,
  events,
  memories,
  messages,
  pendingActions,
  systemEvents,
  tasks,
  taskEvents,
} from '../db/schema.js';

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);
const isoReq = (d: Date): string => d.toISOString();

export function toTaskDto(t: InferSelectModel<typeof tasks>): TaskDto {
  return {
    id: t.id,
    userId: t.userId,
    categoryId: t.categoryId,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    dueAt: iso(t.dueAt),
    scheduledStart: iso(t.scheduledStart),
    scheduledEnd: iso(t.scheduledEnd),
    allDay: t.allDay,
    recurrenceRule: t.recurrenceRule,
    recurrenceTimezone: t.recurrenceTimezone,
    reminderSpec: t.reminderSpec ?? [],
    reminderMessage: t.reminderMessage,
    reminderMessages: t.reminderMessages ?? [],
    highlighted: t.highlighted,
    aiConfidence: t.aiConfidence,
    source: t.source as TaskDto['source'],
    completedAt: iso(t.completedAt),
    createdAt: isoReq(t.createdAt),
    updatedAt: isoReq(t.updatedAt),
    deletedAt: iso(t.deletedAt),
  };
}

export function toCategoryDto(c: InferSelectModel<typeof categories>): CategoryDto {
  return {
    id: c.id,
    userId: c.userId,
    name: c.name,
    color: c.color,
    icon: c.icon,
    sortOrder: c.sortOrder,
    isDefault: c.isDefault,
    createdAt: isoReq(c.createdAt),
    updatedAt: isoReq(c.updatedAt),
    deletedAt: iso(c.deletedAt),
  };
}

export function toEventDto(e: InferSelectModel<typeof events>): CalendarEventDto {
  return {
    id: e.id,
    userId: e.userId,
    categoryId: e.categoryId,
    title: e.title,
    description: e.description,
    location: e.location,
    startsAt: isoReq(e.startsAt),
    endsAt: iso(e.endsAt),
    allDay: e.allDay,
    recurrenceRule: e.recurrenceRule,
    recurrenceTimezone: e.recurrenceTimezone,
    reminderSpec: e.reminderSpec ?? [],
    reminderMessage: e.reminderMessage,
    reminderMessages: e.reminderMessages ?? [],
    createdAt: isoReq(e.createdAt),
    updatedAt: isoReq(e.updatedAt),
    deletedAt: iso(e.deletedAt),
  };
}

export function toClarificationDto(c: InferSelectModel<typeof clarifications>): ClarificationDto {
  return {
    id: c.id,
    userId: c.userId,
    rawText: c.rawText,
    status: c.status,
    aiNotes: c.aiNotes,
    resolvedTaskId: c.resolvedTaskId,
    createdAt: isoReq(c.createdAt),
    resolvedAt: iso(c.resolvedAt),
  };
}

export function toTaskEventDto(e: InferSelectModel<typeof taskEvents>): TaskEventDto {
  return {
    id: e.id,
    taskId: e.taskId,
    userId: e.userId,
    actor: e.actor,
    kind: e.kind,
    before: e.before ?? null,
    after: e.after ?? null,
    note: e.note,
    createdAt: isoReq(e.createdAt),
  };
}

export function toMessageDto(m: InferSelectModel<typeof messages>) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    role: m.role,
    content: m.content,
    model: m.model,
    toolCalls: m.toolCalls,
    toolCallId: m.toolCallId,
    promptTokens: m.promptTokens,
    completionTokens: m.completionTokens,
    createdAt: isoReq(m.createdAt),
  };
}

export function toMemoryDto(m: InferSelectModel<typeof memories>) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    kind: m.kind,
    content: m.content,
    sourceStartAt: iso(m.sourceStartAt),
    sourceEndAt: iso(m.sourceEndAt),
    createdAt: isoReq(m.createdAt),
  };
}

export function toUsageDto(u: InferSelectModel<typeof aiUsage>) {
  return {
    id: u.id,
    kind: u.kind,
    model: u.model,
    conversationId: u.conversationId,
    taskId: u.taskId,
    promptTokens: u.promptTokens,
    completionTokens: u.completionTokens,
    characters: u.characters,
    costUsd: u.costUsd ? Number(u.costUsd) : null,
    generationId: u.generationId,
    createdAt: isoReq(u.createdAt),
  };
}

export function toSystemEventDto(e: InferSelectModel<typeof systemEvents>) {
  return {
    id: e.id,
    kind: e.kind,
    detail: e.detail,
    createdAt: isoReq(e.createdAt),
  };
}

export function toPendingActionDto(a: InferSelectModel<typeof pendingActions>) {
  return {
    id: a.id,
    conversationId: a.conversationId,
    toolName: a.toolName,
    toolArgs: a.toolArgs,
    summary: a.summary,
    status: a.status,
    result: a.result,
    createdAt: isoReq(a.createdAt),
    resolvedAt: iso(a.resolvedAt),
  };
}

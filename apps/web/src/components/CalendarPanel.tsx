import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import type { CalendarEventDto, CategoryDto, TaskDto } from '@nimue/shared';
import { api, errorMessage } from '../lib/api';

interface Props {
  version: number;
  categories: CategoryDto[];
}

function localKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function CalendarPanel(props: Props) {
  const [events, setEvents] = createSignal<CalendarEventDto[]>([]);
  const [tasks, setTasks] = createSignal<TaskDto[]>([]);
  const [cursor, setCursor] = createSignal(
    new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const [error, setError] = createSignal<string | null>(null);
  const [modalOpen, setModalOpen] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [form, setForm] = createSignal({
    title: '',
    description: '',
    location: '',
    startsAt: '',
    endsAt: '',
    reminderOffsets: '0, 60',
  });

  async function load() {
    try {
      const [e, t] = await Promise.all([
        api<{ events: CalendarEventDto[] }>('/events'),
        api<{ tasks: TaskDto[] }>('/tasks'),
      ]);
      setEvents(e.events);
      setTasks(t.tasks);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  createEffect(() => {
    void props.version;
    void load();
  });

  const cells = createMemo(() => {
    const first = new Date(cursor().getFullYear(), cursor().getMonth(), 1);
    const daysInMonth = new Date(cursor().getFullYear(), cursor().getMonth() + 1, 0).getDate();
    const mondayOffset = (first.getDay() + 6) % 7;
    const list: Array<{ key: string | null; date: Date | null }> = [];
    for (let i = 0; i < mondayOffset; i += 1) list.push({ key: null, date: null });
    for (let d = 1; d <= daysInMonth; d += 1) {
      const date = new Date(cursor().getFullYear(), cursor().getMonth(), d);
      list.push({ key: localKey(date), date });
    }
    while (list.length % 7 !== 0) list.push({ key: null, date: null });
    return list;
  });

  const eventsByDay = createMemo(() => {
    const map = new Map<string, CalendarEventDto[]>();
    for (const e of events()) {
      const key = localKey(new Date(e.startsAt));
      const arr = map.get(key) ?? [];
      arr.push(e);
      map.set(key, arr);
    }
    return map;
  });

  const tasksByDay = createMemo(() => {
    const map = new Map<string, TaskDto[]>();
    for (const t of tasks()) {
      const iso = t.scheduledStart ?? t.dueAt;
      if (!iso) continue;
      const key = localKey(new Date(iso));
      const arr = map.get(key) ?? [];
      arr.push(t);
      map.set(key, arr);
    }
    return map;
  });

  const todayKey = () => localKey(new Date());

  function shiftMonth(delta: number) {
    const c = cursor();
    setCursor(new Date(c.getFullYear(), c.getMonth() + delta, 1));
  }

  function openCreateForDay(date: Date) {
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 9, 0);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    setForm({
      title: '',
      description: '',
      location: '',
      startsAt: toLocalInput(start),
      endsAt: toLocalInput(end),
      reminderOffsets: '0, 60',
    });
    setModalOpen(true);
  }

  async function createEvent(e: Event) {
    e.preventDefault();
    if (!form().title.trim() || !form().startsAt) return;
    setBusy(true);
    setError(null);
    try {
      const offsets = form()
        .reminderOffsets.split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n >= 0);
      await api('/events', {
        method: 'POST',
        body: {
          title: form().title.trim(),
          description: form().description,
          location: form().location || null,
          startsAt: new Date(form().startsAt).toISOString(),
          endsAt: form().endsAt ? new Date(form().endsAt).toISOString() : null,
          reminderSpec: offsets.map((offsetMinutes) => ({
            id: `r_${Math.random().toString(36).slice(2)}_${Date.now()}`,
            mode: 'relative',
            offsetMinutes,
            label: offsetMinutes === 0 ? 'At time' : `${offsetMinutes} min before`,
          })),
        },
      });
      setModalOpen(false);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteEvent(event: CalendarEventDto) {
    if (!window.confirm(`Delete event "${event.title}"?`)) return;
    try {
      await api(`/events/${event.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const upcoming = createMemo(() =>
    [...events()]
      .filter((e) => new Date(e.startsAt).getTime() >= Date.now() - 24 * 60 * 60 * 1000)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .slice(0, 12),
  );

  return (
    <div class="panel">
      <div class="panel__header">
        <h2 class="panel__title">Calendar</h2>
        <div class="row">
          <span class="muted small">Tasks with dates + standalone events</span>
        </div>
      </div>

      <Show when={error()}>
        <div class="error">{error()}</div>
      </Show>

      <div class="calendar">
        <div class="calendar__header">
          <button class="button button--small" onClick={() => shiftMonth(-1)}>
            ←
          </button>
          <strong>{cursor().toLocaleString(undefined, { month: 'long', year: 'numeric' })}</strong>
          <div class="row">
            <button
              class="button button--small"
              onClick={() =>
                setCursor(new Date(new Date().getFullYear(), new Date().getMonth(), 1))
              }
            >
              Today
            </button>
            <button class="button button--small" onClick={() => shiftMonth(1)}>
              →
            </button>
          </div>
        </div>

        <div class="calendar__grid">
          <For each={WEEKDAYS}>{(d) => <div class="calendar__weekday">{d}</div>}</For>
          <For each={cells()}>
            {(cell) => (
              <div
                class={`calendar__cell ${
                  cell.date && localKey(cell.date) === todayKey() ? 'calendar__cell--today' : ''
                } ${!cell.date ? 'calendar__cell--empty' : ''}`}
                onClick={() => cell.date && openCreateForDay(cell.date)}
                title={cell.date ? 'Click to add an event' : undefined}
              >
                <Show when={cell.date}>
                  {(date) => (
                    <>
                      <span class="calendar__daynum">{date().getDate()}</span>
                      <div class="calendar__events">
                        <For each={eventsByDay().get(cell.key!) ?? []}>
                          {(ev) => (
                            <span class="cal-chip cal-chip--event" title={ev.title}>
                              {new Date(ev.startsAt).toLocaleTimeString(undefined, {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}{' '}
                              {ev.title}
                            </span>
                          )}
                        </For>
                        <For each={tasksByDay().get(cell.key!) ?? []}>
                          {(t) => (
                            <span
                              class={`cal-chip cal-chip--task ${t.status !== 'todo' ? 'cal-chip--done' : ''}`}
                              title={`${t.title}${t.recurrenceRule ? ' (repeats)' : ''}`}
                            >
                              {t.scheduledStart ? '◷ ' : '⚑ '}
                              {t.title}
                              {t.recurrenceRule ? ' ↻' : ''}
                            </span>
                          )}
                        </For>
                      </div>
                    </>
                  )}
                </Show>
              </div>
            )}
          </For>
        </div>
      </div>

      <h3 style={{ 'margin-top': '1.3rem', 'font-size': '0.98rem' }}>Upcoming events</h3>
      <Show
        when={upcoming().length > 0}
        fallback={<div class="empty">No upcoming events. Click a day to add one.</div>}
      >
        <div>
          <For each={upcoming()}>
            {(ev) => (
              <div class="event-row">
                <div>
                  <div style={{ 'font-weight': '560' }}>{ev.title}</div>
                  <div class="muted small">
                    {new Date(ev.startsAt).toLocaleString()}
                    {ev.endsAt
                      ? ` – ${new Date(ev.endsAt).toLocaleTimeString(undefined, {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`
                      : ''}
                    {ev.location ? ` · ${ev.location}` : ''}
                    {ev.recurrenceRule ? ` · repeats` : ''}
                  </div>
                  <Show when={ev.description}>
                    <div class="muted small">{ev.description}</div>
                  </Show>
                </div>
                <button
                  class="icon-btn icon-btn--danger"
                  title="Delete event"
                  onClick={() => void deleteEvent(ev)}
                >
                  🗑
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Show when={modalOpen()}>
        <div class="modal-backdrop" onClick={() => setModalOpen(false)}>
          <form class="modal" onClick={(e) => e.stopPropagation()} onSubmit={createEvent}>
            <div class="modal__header">
              <h3 style={{ margin: 0 }}>New calendar event</h3>
              <button type="button" class="icon-btn" onClick={() => setModalOpen(false)}>
                ✕
              </button>
            </div>
            <label class="field">
              <span>Title</span>
              <input
                class="input"
                required
                value={form().title}
                onInput={(e) => setForm({ ...form(), title: e.currentTarget.value })}
                placeholder="Meeting with…, doctor appointment…"
              />
            </label>
            <div class="settings-grid">
              <label class="field">
                <span>Starts</span>
                <input
                  class="input"
                  type="datetime-local"
                  required
                  value={form().startsAt}
                  onInput={(e) => setForm({ ...form(), startsAt: e.currentTarget.value })}
                />
              </label>
              <label class="field">
                <span>Ends</span>
                <input
                  class="input"
                  type="datetime-local"
                  value={form().endsAt}
                  onInput={(e) => setForm({ ...form(), endsAt: e.currentTarget.value })}
                />
              </label>
            </div>
            <label class="field">
              <span>Location</span>
              <input
                class="input"
                value={form().location}
                onInput={(e) => setForm({ ...form(), location: e.currentTarget.value })}
                placeholder="Optional"
              />
            </label>
            <label class="field">
              <span>Description</span>
              <textarea
                class="textarea"
                value={form().description}
                onInput={(e) => setForm({ ...form(), description: e.currentTarget.value })}
              />
            </label>
            <label class="field">
              <span>Reminder offsets (minutes before)</span>
              <input
                class="input"
                value={form().reminderOffsets}
                onInput={(e) => setForm({ ...form(), reminderOffsets: e.currentTarget.value })}
                placeholder="0, 60"
              />
            </label>
            <div class="row row--between">
              <span class="muted small">Reminder messages are written by Nimue.</span>
              <button class="button button--primary" type="submit" disabled={busy()}>
                {busy() ? 'Saving…' : 'Create event'}
              </button>
            </div>
          </form>
        </div>
      </Show>
    </div>
  );
}

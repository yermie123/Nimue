import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import {
  describeRecurrence,
  RECURRENCE_PRESETS,
  REMINDER_PRESET_LABELS,
  type CategoryDto,
  type ReminderSpec,
  type TaskDto,
} from '@nimue/shared';
import { api, errorMessage } from '../lib/api';

interface Props {
  version: number;
  onChanged: () => void;
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function newReminderId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `r_${Math.random().toString(36).slice(2)}_${Date.now()}`;
}

export default function TasksPanel(props: Props) {
  const [tasks, setTasks] = createSignal<TaskDto[]>([]);
  const [categories, setCategories] = createSignal<CategoryDto[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);
  const [toast, setToast] = createSignal<string | null>(null);
  const [filter, setFilter] = createSignal<'open' | 'done' | 'all'>('open');

  const [captureText, setCaptureText] = createSignal('');
  const [capturing, setCapturing] = createSignal(false);
  const [newTitle, setNewTitle] = createSignal('');
  const [newCategory, setNewCategory] = createSignal('');

  const [editingId, setEditingId] = createSignal<string | null>(null);
  const [editTitle, setEditTitle] = createSignal('');
  const [expandedId, setExpandedId] = createSignal<string | null>(null);
  const [detail, setDetail] = createSignal({
    description: '',
    categoryId: '',
    priority: 'medium',
    dueAt: '',
    scheduledStart: '',
    recurrenceRule: '',
    reminderOffsets: '',
    highlighted: false,
  });
  const [savingDetail, setSavingDetail] = createSignal(false);
  const [editingDesc, setEditingDesc] = createSignal(false);

  async function load() {
    setError(null);
    try {
      const [t, c] = await Promise.all([
        api<{ tasks: TaskDto[] }>('/tasks'),
        api<{ categories: CategoryDto[] }>('/categories'),
      ]);
      setTasks(t.tasks);
      setCategories(c.categories);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  createEffect(() => {
    void props.version;
    void load();
  });

  const filtered = createMemo(() => {
    const f = filter();
    return tasks()
      .filter((t) =>
        f === 'all' ? true : f === 'open' ? t.status === 'todo' : t.status !== 'todo',
      )
      .sort((a, b) => {
        if (a.highlighted !== b.highlighted) return a.highlighted ? -1 : 1;
        if (a.status !== b.status) return a.status === 'todo' ? -1 : 1;
        const ad = a.dueAt ?? a.scheduledStart ?? '9999';
        const bd = b.dueAt ?? b.scheduledStart ?? '9999';
        return ad.localeCompare(bd) || b.updatedAt.localeCompare(a.updatedAt);
      });
  });

  function categoryOf(id: string | null): CategoryDto | undefined {
    return categories().find((c) => c.id === id);
  }

  function flash(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(null), 4000);
  }

  async function capture(mode: 'auto' | 'clarify') {
    const text = captureText().trim();
    if (!text || capturing()) return;
    setCapturing(true);
    setError(null);
    try {
      const res = await api<{ kind: 'task' | 'clarification'; task: TaskDto | null }>('/capture', {
        method: 'POST',
        body: { text, source: 'web', mode },
      });
      setCaptureText('');
      if (res.kind === 'task' && res.task) {
        const cat = categoryOf(res.task.categoryId);
        flash(`Added task "${res.task.title}"${cat ? ` to ${cat.name}` : ''}.`);
      } else {
        flash('Saved to Clarify — Nimue will go over it with you next conversation.');
      }
      await load();
      props.onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCapturing(false);
    }
  }

  async function addTask(e: Event) {
    e.preventDefault();
    const title = newTitle().trim();
    if (!title) return;
    setError(null);
    try {
      await api('/tasks', {
        method: 'POST',
        body: {
          title,
          description: '',
          categoryId: newCategory() || null,
          source: 'web',
        },
      });
      setNewTitle('');
      await load();
      props.onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function startTitleEdit(task: TaskDto) {
    setEditingId(task.id);
    setEditTitle(task.title);
  }

  async function saveTitleEdit(task: TaskDto) {
    const title = editTitle().trim();
    if (!title) return;
    try {
      await api(`/tasks/${task.id}`, { method: 'PATCH', body: { title } });
      setEditingId(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function openDetail(task: TaskDto) {
    if (expandedId() === task.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(task.id);
    setEditingDesc(false);
    setDetail({
      description: task.description,
      categoryId: task.categoryId ?? '',
      priority: task.priority,
      dueAt: toLocalInput(task.dueAt),
      scheduledStart: toLocalInput(task.scheduledStart),
      recurrenceRule: task.recurrenceRule ?? '',
      reminderOffsets: task.reminderSpec
        .filter((r) => r.mode === 'relative' && r.offsetMinutes != null)
        .map((r) => r.offsetMinutes)
        .join(', '),
      highlighted: task.highlighted,
    });
  }

  async function saveDetail(task: TaskDto) {
    const d = detail();
    setSavingDetail(true);
    setError(null);
    try {
      const offsets = d.reminderOffsets
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n >= 0);
      const previous = task.reminderSpec ?? [];
      const reminderSpec: ReminderSpec[] = offsets.map((offsetMinutes) => {
        const match = previous.find(
          (r) => r.mode === 'relative' && r.offsetMinutes === offsetMinutes,
        );
        return (
          match ?? {
            id: newReminderId(),
            mode: 'relative' as const,
            offsetMinutes,
            label: REMINDER_PRESET_LABELS[offsetMinutes] ?? `${offsetMinutes} min before`,
          }
        );
      });
      const payload = {
        description: d.description,
        categoryId: d.categoryId || null,
        priority: d.priority,
        dueAt: fromLocalInput(d.dueAt),
        scheduledStart: fromLocalInput(d.scheduledStart),
        recurrenceRule: d.recurrenceRule || null,
        recurrenceTimezone: d.recurrenceRule
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : null,
        reminderSpec,
        highlighted: d.highlighted,
      };
      await api(`/tasks/${task.id}`, { method: 'PATCH', body: payload });
      setEditingDesc(false);
      await load();
      props.onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingDetail(false);
    }
  }

  async function toggleDone(task: TaskDto) {
    try {
      if (task.status === 'done') {
        await api(`/tasks/${task.id}/reopen`, { method: 'POST', body: {} });
      } else {
        await api(`/tasks/${task.id}/complete`, { method: 'POST', body: {} });
      }
      await load();
      props.onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function toggleHighlight(task: TaskDto) {
    try {
      await api(`/tasks/${task.id}`, {
        method: 'PATCH',
        body: { highlighted: !task.highlighted },
      });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function removeTask(task: TaskDto) {
    if (!window.confirm(`Delete task "${task.title}"?`)) return;
    try {
      await api(`/tasks/${task.id}`, { method: 'DELETE' });
      await load();
      props.onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div>
      <div class="panel">
        <div class="panel__header">
          <h2 class="panel__title">Capture</h2>
          <span class="muted small">
            Tell Nimue anything — she decides whether it is a task or goes to Clarify.
          </span>
        </div>
        <div class="quick-capture">
          <input
            class="input"
            placeholder="e.g. Work on Project X, call the dentist tomorrow at 10am, book that thing…"
            value={captureText()}
            onInput={(e) => setCaptureText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void capture('auto');
            }}
          />
          <button
            class="button button--primary"
            disabled={capturing() || !captureText().trim()}
            onClick={() => void capture('auto')}
          >
            <Show when={capturing()}>
              <span class="spinner" />
            </Show>
            Capture
          </button>
          <button
            class="button"
            disabled={capturing() || !captureText().trim()}
            onClick={() => void capture('clarify')}
          >
            Save to Clarify
          </button>
        </div>
        <Show when={error()}>
          <div class="error">{error()}</div>
        </Show>
        <Show when={toast()}>
          <div class="success">{toast()}</div>
        </Show>
      </div>

      <div class="panel">
        <div class="panel__header">
          <h2 class="panel__title">Tasks</h2>
          <div class="filter-bar" style={{ 'margin-bottom': '0' }}>
            <button
              class={`filter-chip ${filter() === 'open' ? 'filter-chip--active' : ''}`}
              onClick={() => setFilter('open')}
            >
              Open
            </button>
            <button
              class={`filter-chip ${filter() === 'done' ? 'filter-chip--active' : ''}`}
              onClick={() => setFilter('done')}
            >
              Done
            </button>
            <button
              class={`filter-chip ${filter() === 'all' ? 'filter-chip--active' : ''}`}
              onClick={() => setFilter('all')}
            >
              All
            </button>
          </div>
        </div>

        <form class="row" onSubmit={addTask} style={{ 'margin-bottom': '0.9rem' }}>
          <input
            class="input"
            style={{ flex: '1', 'min-width': '200px' }}
            placeholder="Add a task directly (title)…"
            value={newTitle()}
            onInput={(e) => setNewTitle(e.currentTarget.value)}
          />
          <select
            class="select"
            style={{ width: 'auto' }}
            value={newCategory()}
            onChange={(e) => setNewCategory(e.currentTarget.value)}
          >
            <option value="">No category</option>
            <For each={categories()}>{(c) => <option value={c.id}>{c.name}</option>}</For>
          </select>
          <button class="button button--primary" type="submit" disabled={!newTitle().trim()}>
            Add
          </button>
        </form>

        <Show when={!loading()} fallback={<div class="empty">Loading tasks…</div>}>
          <Show when={filtered().length > 0} fallback={<div class="empty">No tasks here yet.</div>}>
            <div class="task-list">
              <For each={filtered()}>
                {(task) => {
                  const cat = () => categoryOf(task.categoryId);
                  return (
                    <div
                      class={`task-row ${task.status === 'done' ? 'task-row--done' : ''} ${
                        task.highlighted ? 'task-row--highlighted' : ''
                      }`}
                    >
                      <div class="task-row__main">
                        <button
                          class={`task-check ${task.status === 'done' ? 'task-check--done' : ''}`}
                          title={task.status === 'done' ? 'Reopen' : 'Mark done'}
                          onClick={() => void toggleDone(task)}
                        >
                          ✓
                        </button>
                        <div class="task-row__body">
                          <Show
                            when={editingId() === task.id}
                            fallback={
                              <div class="task-title" onDblClick={() => startTitleEdit(task)}>
                                {task.title}
                              </div>
                            }
                          >
                            <div class="task-inline-edit">
                              <input
                                class="input"
                                value={editTitle()}
                                autofocus
                                onInput={(e) => setEditTitle(e.currentTarget.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void saveTitleEdit(task);
                                  if (e.key === 'Escape') setEditingId(null);
                                }}
                              />
                              <button
                                class="icon-btn"
                                title="Save"
                                onClick={() => void saveTitleEdit(task)}
                              >
                                ✓
                              </button>
                              <button
                                class="icon-btn"
                                title="Cancel"
                                onClick={() => setEditingId(null)}
                              >
                                ✕
                              </button>
                            </div>
                          </Show>

                          <div class="task-meta">
                            <Show when={cat()}>
                              {(c) => (
                                <span class="badge">
                                  <span class="dot" style={{ background: c().color }} />
                                  {c().name}
                                </span>
                              )}
                            </Show>
                            <Show when={task.dueAt}>
                              <span class="badge">Due {fmtDate(task.dueAt)}</span>
                            </Show>
                            <Show when={task.scheduledStart}>
                              <span class="badge">Scheduled {fmtDate(task.scheduledStart)}</span>
                            </Show>
                            <Show when={task.recurrenceRule}>
                              <span class="badge">{describeRecurrence(task.recurrenceRule)}</span>
                            </Show>
                            <Show when={task.highlighted}>
                              <span class="badge badge--highlight">Highlighted</span>
                            </Show>
                            <Show when={task.reminderSpec.length > 0}>
                              <span class="badge">
                                {task.reminderSpec.length} reminder
                                {task.reminderSpec.length > 1 ? 's' : ''}
                              </span>
                            </Show>
                            <Show when={task.priority !== 'medium'}>
                              <span
                                class={`badge ${task.priority === 'high' ? 'badge--warn' : ''}`}
                              >
                                {task.priority}
                              </span>
                            </Show>
                          </div>
                        </div>

                        <div class="task-row__actions">
                          <button
                            class="icon-btn"
                            title="Highlight"
                            onClick={() => void toggleHighlight(task)}
                          >
                            {task.highlighted ? '★' : '☆'}
                          </button>
                          <button
                            class="icon-btn"
                            title="Edit title"
                            onClick={() => startTitleEdit(task)}
                          >
                            ✎
                          </button>
                          <button class="icon-btn" title="Details" onClick={() => openDetail(task)}>
                            {expandedId() === task.id ? '▴' : '▾'}
                          </button>
                          <button
                            class="icon-btn icon-btn--danger"
                            title="Delete"
                            onClick={() => void removeTask(task)}
                          >
                            🗑
                          </button>
                        </div>
                      </div>

                      <Show when={expandedId() === task.id}>
                        <div class="task-detail">
                          <div class="field">
                            <div class="row row--between">
                              <span>Description (what Nimue knows under the hood)</span>
                              <Show
                                when={editingDesc()}
                                fallback={
                                  <button
                                    class="icon-btn"
                                    title="Edit description"
                                    onClick={() => setEditingDesc(true)}
                                  >
                                    ✎
                                  </button>
                                }
                              >
                                <div class="row">
                                  <button
                                    class="icon-btn"
                                    title="Save description"
                                    onClick={() => void saveDetail(task)}
                                  >
                                    ✓
                                  </button>
                                  <button
                                    class="icon-btn"
                                    title="Cancel"
                                    onClick={() => {
                                      setEditingDesc(false);
                                      openDetail(task);
                                      setEditingDesc(false);
                                    }}
                                  >
                                    ✕
                                  </button>
                                </div>
                              </Show>
                            </div>
                            <Show
                              when={editingDesc()}
                              fallback={
                                <div class="muted" style={{ 'white-space': 'pre-wrap' }}>
                                  {task.description || 'No description yet.'}
                                </div>
                              }
                            >
                              <textarea
                                class="textarea"
                                value={detail().description}
                                onInput={(e) =>
                                  setDetail({ ...detail(), description: e.currentTarget.value })
                                }
                              />
                            </Show>
                          </div>

                          <div class="details-grid">
                            <label class="field">
                              <span>Category</span>
                              <select
                                class="select"
                                value={detail().categoryId}
                                onChange={(e) =>
                                  setDetail({ ...detail(), categoryId: e.currentTarget.value })
                                }
                              >
                                <option value="">No category</option>
                                <For each={categories()}>
                                  {(c) => <option value={c.id}>{c.name}</option>}
                                </For>
                              </select>
                            </label>
                            <label class="field">
                              <span>Priority</span>
                              <select
                                class="select"
                                value={detail().priority}
                                onChange={(e) =>
                                  setDetail({ ...detail(), priority: e.currentTarget.value })
                                }
                              >
                                <option value="low">Low</option>
                                <option value="medium">Medium</option>
                                <option value="high">High</option>
                              </select>
                            </label>
                            <label class="field">
                              <span>Due</span>
                              <input
                                class="input"
                                type="datetime-local"
                                value={detail().dueAt}
                                onInput={(e) =>
                                  setDetail({ ...detail(), dueAt: e.currentTarget.value })
                                }
                              />
                            </label>
                            <label class="field">
                              <span>Scheduled start</span>
                              <input
                                class="input"
                                type="datetime-local"
                                value={detail().scheduledStart}
                                onInput={(e) =>
                                  setDetail({ ...detail(), scheduledStart: e.currentTarget.value })
                                }
                              />
                            </label>
                            <label class="field">
                              <span>Recurrence</span>
                              <select
                                class="select"
                                value={detail().recurrenceRule}
                                onChange={(e) =>
                                  setDetail({ ...detail(), recurrenceRule: e.currentTarget.value })
                                }
                              >
                                <option value="">Does not repeat</option>
                                <For each={RECURRENCE_PRESETS}>
                                  {(p) => <option value={p.rule}>{p.label}</option>}
                                </For>
                                <Show
                                  when={
                                    detail().recurrenceRule &&
                                    !RECURRENCE_PRESETS.some(
                                      (p) => p.rule === detail().recurrenceRule,
                                    )
                                  }
                                >
                                  <option value={detail().recurrenceRule}>
                                    Custom ({detail().recurrenceRule})
                                  </option>
                                </Show>
                              </select>
                            </label>
                            <label class="field">
                              <span>Reminder offsets (minutes before, comma separated)</span>
                              <input
                                class="input"
                                placeholder="0, 10, 60, 1440"
                                value={detail().reminderOffsets}
                                onInput={(e) =>
                                  setDetail({ ...detail(), reminderOffsets: e.currentTarget.value })
                                }
                              />
                            </label>
                          </div>
                          <div class="row row--between">
                            <label class="label-inline">
                              <input
                                type="checkbox"
                                checked={detail().highlighted}
                                onChange={(e) =>
                                  setDetail({ ...detail(), highlighted: e.currentTarget.checked })
                                }
                              />
                              Highlight on widget
                            </label>
                            <button
                              class="button button--primary button--small"
                              disabled={savingDetail()}
                              onClick={() => void saveDetail(task)}
                            >
                              {savingDetail() ? 'Saving…' : 'Save changes'}
                            </button>
                          </div>
                          <Show when={task.reminderMessage}>
                            <p class="muted small" style={{ 'margin-top': '0.6rem' }}>
                              Reminder message: “{task.reminderMessage}”
                            </p>
                          </Show>
                        </div>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  );
}

import { createEffect, createSignal, For, Show } from 'solid-js';
import type { CategoryDto, ClarificationDto, TaskDto } from '@nimue/shared';
import { api, errorMessage } from '../lib/api';

interface Props {
  version: number;
  onChanged: () => void;
}

export default function ClarifyPanel(props: Props) {
  const [items, setItems] = createSignal<ClarificationDto[]>([]);
  const [categories, setCategories] = createSignal<CategoryDto[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);
  const [toast, setToast] = createSignal<string | null>(null);
  const [newText, setNewText] = createSignal('');
  const [busyId, setBusyId] = createSignal<string | null>(null);
  const [promoteId, setPromoteId] = createSignal<string | null>(null);
  const [promoteTitle, setPromoteTitle] = createSignal('');
  const [promoteCategory, setPromoteCategory] = createSignal('');

  async function load() {
    try {
      const [c, cats] = await Promise.all([
        api<{ clarifications: ClarificationDto[] }>('/clarifications'),
        api<{ categories: CategoryDto[] }>('/categories'),
      ]);
      setItems(c.clarifications);
      setCategories(cats.categories);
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

  const pending = () => items().filter((i) => i.status === 'pending');
  const resolved = () => items().filter((i) => i.status !== 'pending');

  async function addClarify(e: Event) {
    e.preventDefault();
    const text = newText().trim();
    if (!text) return;
    try {
      await api('/clarifications', { method: 'POST', body: { rawText: text } });
      setNewText('');
      await load();
      props.onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function dismiss(item: ClarificationDto) {
    setBusyId(item.id);
    try {
      await api(`/clarifications/${item.id}`, { method: 'DELETE' });
      await load();
      props.onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  function startPromote(item: ClarificationDto) {
    setPromoteId(item.id);
    setPromoteTitle(item.rawText);
    setPromoteCategory('');
  }

  async function promote(item: ClarificationDto) {
    setBusyId(item.id);
    try {
      const res = await api<{ task: TaskDto; clarification: ClarificationDto }>(
        `/clarifications/${item.id}/promote`,
        {
          method: 'POST',
          body: {
            title: promoteTitle().trim() || undefined,
            categoryId: promoteCategory() || null,
          },
        },
      );
      setPromoteId(null);
      setToast(`Promoted to task "${res.task.title}". You can refine it in Tasks.`);
      await load();
      props.onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div class="panel">
      <div class="panel__header">
        <h2 class="panel__title">Clarify</h2>
        <span class="muted small">
          Short phrases saved for your next conversation. Also called Inbox or Triage.
        </span>
      </div>

      <form class="row" onSubmit={addClarify} style={{ 'margin-bottom': '0.9rem' }}>
        <input
          class="input"
          style={{ flex: '1', 'min-width': '220px' }}
          placeholder="Jot a vague phrase you don't have time to detail…"
          value={newText()}
          onInput={(e) => setNewText(e.currentTarget.value)}
        />
        <button class="button button--primary" type="submit" disabled={!newText().trim()}>
          Add to Clarify
        </button>
      </form>

      <Show when={toast()}>
        <div class="success">{toast()}</div>
      </Show>
      <Show when={error()}>
        <div class="error">{error()}</div>
      </Show>

      <Show when={!loading()} fallback={<div class="empty">Loading Clarify…</div>}>
        <Show
          when={pending().length > 0}
          fallback={
            <div class="empty">
              Nothing to clarify. Capture a vague phrase and Nimue will bring it up later.
            </div>
          }
        >
          <div class="clarify-list">
            <For each={pending()}>
              {(item) => (
                <div class="clarify-row">
                  <div style={{ flex: '1', 'min-width': '0' }}>
                    <div class="clarify-row__text">{item.rawText}</div>
                    <Show when={item.aiNotes}>
                      <div class="clarify-row__notes">Nimue's note: {item.aiNotes}</div>
                    </Show>
                    <div class="muted small" style={{ 'margin-top': '0.25rem' }}>
                      Saved {new Date(item.createdAt).toLocaleString()}
                    </div>
                    <Show when={promoteId() === item.id}>
                      <div class="row" style={{ 'margin-top': '0.55rem' }}>
                        <input
                          class="input"
                          style={{ flex: '1', 'min-width': '180px' }}
                          value={promoteTitle()}
                          onInput={(e) => setPromoteTitle(e.currentTarget.value)}
                          placeholder="Task title"
                        />
                        <select
                          class="select"
                          style={{ width: 'auto' }}
                          value={promoteCategory()}
                          onChange={(e) => setPromoteCategory(e.currentTarget.value)}
                        >
                          <option value="">No category</option>
                          <For each={categories()}>
                            {(c) => <option value={c.id}>{c.name}</option>}
                          </For>
                        </select>
                        <button
                          class="button button--primary button--small"
                          disabled={busyId() === item.id || !promoteTitle().trim()}
                          onClick={() => void promote(item)}
                        >
                          Confirm
                        </button>
                        <button class="button button--small" onClick={() => setPromoteId(null)}>
                          Cancel
                        </button>
                      </div>
                    </Show>
                  </div>
                  <div class="clarify-row__actions">
                    <Show when={promoteId() !== item.id} fallback={null}>
                      <button
                        class="button button--small button--primary"
                        onClick={() => startPromote(item)}
                      >
                        Promote to task
                      </button>
                    </Show>
                    <button
                      class="button button--small"
                      disabled={busyId() === item.id}
                      onClick={() => void dismiss(item)}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>

        <Show when={resolved().length > 0}>
          <h3 style={{ 'margin-top': '1.2rem', 'font-size': '0.95rem' }}>Resolved</h3>
          <div class="clarify-list">
            <For each={resolved()}>
              {(item) => (
                <div class="clarify-row clarify-row--resolved">
                  <div style={{ flex: '1', 'min-width': '0' }}>
                    <div class="clarify-row__text">{item.rawText}</div>
                    <div class="clarify-row__notes">
                      {item.status === 'promoted' ? 'Promoted to a task' : 'Dismissed'}
                      {item.resolvedAt ? ` · ${new Date(item.resolvedAt).toLocaleString()}` : ''}
                    </div>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}

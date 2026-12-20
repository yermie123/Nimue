import { createSignal, For, onMount, Show } from 'solid-js';
import { api, errorMessage } from '../lib/api';
import TasksPanel from './TasksPanel';
import ClarifyPanel from './ClarifyPanel';
import CalendarPanel from './CalendarPanel';
import AssistantPanel from './AssistantPanel';
import SettingsPanel from './SettingsPanel';

export interface PublicUser {
  id: string;
  email: string;
  hasOpenRouterKey: boolean;
  openRouterKeyHint: string | null;
  settings: {
    chatModel: string;
    ttsModel: string;
    ttsVoice: string;
    ttsInstructions: string;
    sttModel: string;
    timezone: string;
  };
}

type Tab = 'tasks' | 'clarify' | 'calendar' | 'assistant' | 'settings';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'tasks', label: 'Tasks' },
  { id: 'clarify', label: 'Clarify' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'assistant', label: 'Assistant' },
  { id: 'settings', label: 'Settings' },
];

export default function AppShell() {
  const [user, setUser] = createSignal<PublicUser | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [fatal, setFatal] = createSignal<string | null>(null);
  const [tab, setTab] = createSignal<Tab>('tasks');
  const [version, setVersion] = createSignal(0);
  const [counts, setCounts] = createSignal({ tasks: 0, clarify: 0 });
  const [toast, setToast] = createSignal<string | null>(null);

  async function loadCounts() {
    try {
      const [t, c] = await Promise.all([
        api<{ tasks: Array<{ status: string }> }>('/tasks'),
        api<{ clarifications: Array<{ status: string }> }>('/clarifications'),
      ]);
      setCounts({
        tasks: t.tasks.filter((x) => x.status === 'todo').length,
        clarify: c.clarifications.filter((x) => x.status === 'pending').length,
      });
    } catch {
      // ignore count errors
    }
  }

  async function refresh() {
    setVersion((v) => v + 1);
    await loadCounts();
  }

  onMount(async () => {
    try {
      const res = await api<{ user: PublicUser }>('/auth/me');
      setUser(res.user);
      await loadCounts();
      if (!res.user.hasOpenRouterKey) {
        setToast('Add your OpenRouter key in Settings to enable the assistant.');
      }
    } catch (err) {
      window.location.href = '/login';
      setFatal(errorMessage(err));
    } finally {
      setLoading(false);
    }
  });

  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    window.location.href = '/login';
  }

  function selectTab(next: Tab) {
    setTab(next);
    void loadCounts();
  }

  return (
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar__left">
          <div class="brand">
            <span class="brand__mark">N</span>
            <span class="brand__name">Nimue</span>
          </div>
        </div>
        <div class="topbar__right">
          <span class="topbar__user">{user()?.email}</span>
          <button class="button button--small" onClick={() => void refresh()} title="Reload data">
            Reload
          </button>
          <button class="button button--small button--ghost" onClick={() => void logout()}>
            Sign out
          </button>
        </div>
      </header>

      <nav class="tabs">
        <For each={TABS}>
          {(t) => (
            <button
              class={`tab ${tab() === t.id ? 'tab--active' : ''}`}
              onClick={() => selectTab(t.id)}
            >
              {t.label}
              <Show when={t.id === 'tasks' && counts().tasks > 0}>
                <span class="tab__count">{counts().tasks}</span>
              </Show>
              <Show when={t.id === 'clarify' && counts().clarify > 0}>
                <span class="tab__count">{counts().clarify}</span>
              </Show>
            </button>
          )}
        </For>
      </nav>

      <main class="content">
        <Show when={!loading()} fallback={<div class="empty">Loading Nimue…</div>}>
          <Show when={!fatal()} fallback={<div class="error">{fatal()}</div>}>
            <Show when={tab() === 'tasks'}>
              <TasksPanel version={version()} onChanged={() => void loadCounts()} />
            </Show>
            <Show when={tab() === 'clarify'}>
              <ClarifyPanel version={version()} onChanged={() => void loadCounts()} />
            </Show>
            <Show when={tab() === 'calendar'}>
              <CalendarPanel version={version()} categories={[]} />
            </Show>
            <Show when={tab() === 'assistant'}>
              <AssistantPanel version={version()} user={user()} />
            </Show>
            <Show when={tab() === 'settings'}>
              <SettingsPanel version={version()} user={user()} onUserUpdated={(u) => setUser(u)} />
            </Show>
          </Show>
        </Show>
      </main>

      <Show when={toast()}>
        <div class="toast" onClick={() => setToast(null)}>
          {toast()}
        </div>
      </Show>
    </div>
  );
}

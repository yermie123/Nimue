import { createEffect, createSignal, For, onMount, Show } from 'solid-js';
import { SUGGESTED_CHAT_MODELS, SUGGESTED_TTS_VOICES, type CategoryDto } from '@nimue/shared';
import { api, errorMessage } from '../lib/api';
import type { PublicUser } from './AppShell';

interface Props {
  version: number;
  user: PublicUser | null;
  onUserUpdated: (user: PublicUser) => void;
}

interface SettingsDto {
  chatModel: string;
  voiceModel: string;
  ttsModel: string;
  ttsVoice: string;
  ttsInstructions: string;
  sttModel: string;
  timezone: string;
  conversationStyle: string;
  customInstructions: string;
  defaultReminderOffsets: number[];
  quietHours: { enabled: boolean; start: string; end: string };
  reviewSchedule: { enabled: boolean; morningTime: string; eveningTime: string };
  periodicNotifications: { enabled: boolean; times: string[] };
}

interface CatalogModel {
  id: string;
  name: string;
}

interface UsageSummary {
  totals: {
    calls: number;
    promptTokens: number;
    completionTokens: number;
    characters: number;
    costUsd: number | null;
  };
  byKind: Array<{
    kind: string;
    calls: number;
    promptTokens: number;
    completionTokens: number;
    characters: number;
    costUsd: number | null;
  }>;
}

interface UsageRow {
  id: string;
  kind: string;
  model: string | null;
  promptTokens: number;
  completionTokens: number;
  characters: number;
  costUsd: number | null;
  createdAt: string;
}

interface MemoryRow {
  id: string;
  kind: string;
  content: string;
  createdAt: string;
  conversationId: string | null;
}

export default function SettingsPanel(props: Props) {
  const [settings, setSettings] = createSignal<SettingsDto | null>(null);
  const [hasKey, setHasKey] = createSignal(false);
  const [keyHint, setKeyHint] = createSignal<string | null>(null);
  const [keyUpdatedAt, setKeyUpdatedAt] = createSignal<string | null>(null);
  const [keyInput, setKeyInput] = createSignal('');
  const [busyKey, setBusyKey] = createSignal(false);
  const [verifyMsg, setVerifyMsg] = createSignal<string | null>(null);

  const [chatModels, setChatModels] = createSignal<CatalogModel[]>([]);
  const [ttsModels, setTtsModels] = createSignal<CatalogModel[]>([]);
  const [sttModels, setSttModels] = createSignal<CatalogModel[]>([]);
  const [catalogError, setCatalogError] = createSignal<string | null>(null);

  const [reminderText, setReminderText] = createSignal('0, 10, 60, 1440');
  const [periodicTimesText, setPeriodicTimesText] = createSignal('08:30, 18:30');
  const [savingSettings, setSavingSettings] = createSignal(false);
  const [settingsMsg, setSettingsMsg] = createSignal<string | null>(null);

  const [error, setError] = createSignal<string | null>(null);

  const [usageDays, setUsageDays] = createSignal(30);
  const [usage, setUsage] = createSignal<UsageSummary | null>(null);
  const [usageRows, setUsageRows] = createSignal<UsageRow[]>([]);
  const [memories, setMemories] = createSignal<MemoryRow[]>([]);
  const [systemEvents, setSystemEvents] = createSignal<
    Array<{ id: string; kind: string; detail: Record<string, unknown>; createdAt: string }>
  >([]);

  const [password, setPassword] = createSignal('');
  const [dangerBusy, setDangerBusy] = createSignal(false);
  const [dangerMsg, setDangerMsg] = createSignal<string | null>(null);

  const [categories, setCategories] = createSignal<CategoryDto[]>([]);
  const [newCatName, setNewCatName] = createSignal('');
  const [newCatColor, setNewCatColor] = createSignal('#8b9dff');
  const [catBusy, setCatBusy] = createSignal(false);

  function applySettings(s: SettingsDto) {
    setSettings(s);
    setReminderText((s.defaultReminderOffsets ?? []).join(', '));
    setPeriodicTimesText((s.periodicNotifications?.times ?? ['08:30', '18:30']).join(', '));
  }

  async function loadSettings() {
    try {
      const res = await api<{
        settings: SettingsDto;
        hasOpenRouterKey: boolean;
        openRouterKeyHint: string | null;
        openRouterKeyUpdatedAt: string | null;
      }>('/settings');
      applySettings(res.settings);
      setHasKey(res.hasOpenRouterKey);
      setKeyHint(res.openRouterKeyHint);
      setKeyUpdatedAt(res.openRouterKeyUpdatedAt);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function loadCatalogs() {
    setCatalogError(null);
    try {
      const [chat, tts, stt] = await Promise.all([
        api<{ models: CatalogModel[] }>('/models?kind=chat'),
        api<{ models: CatalogModel[] }>('/models?kind=tts'),
        api<{ models: CatalogModel[] }>('/models?kind=stt'),
      ]);
      setChatModels(chat.models);
      setTtsModels(tts.models);
      setSttModels(stt.models);
    } catch (err) {
      setCatalogError(errorMessage(err));
    }
  }

  async function loadUsageMemory() {
    try {
      const [u, m, se, cats] = await Promise.all([
        api<{ summary: UsageSummary; recent: UsageRow[] }>(`/usage?days=${usageDays()}`),
        api<{ memories: MemoryRow[] }>('/memories'),
        api<{
          events: Array<{
            id: string;
            kind: string;
            detail: Record<string, unknown>;
            createdAt: string;
          }>;
        }>('/system-events'),
        api<{ categories: CategoryDto[] }>('/categories'),
      ]);
      setUsage(u.summary);
      setUsageRows(u.recent);
      setMemories(m.memories);
      setSystemEvents(se.events);
      setCategories(cats.categories);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function addCategory(e: Event) {
    e.preventDefault();
    const name = newCatName().trim();
    if (!name || catBusy()) return;
    setCatBusy(true);
    setError(null);
    try {
      await api('/categories', {
        method: 'POST',
        body: { name, color: newCatColor() },
      });
      setNewCatName('');
      await loadUsageMemory();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCatBusy(false);
    }
  }

  async function deleteCategory(cat: CategoryDto) {
    if (!window.confirm(`Delete category "${cat.name}"? Tasks in it become uncategorized.`)) return;
    try {
      await api(`/categories/${cat.id}`, { method: 'DELETE' });
      await loadUsageMemory();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function refreshMe() {
    try {
      const res = await api<{ user: PublicUser }>('/auth/me');
      props.onUserUpdated(res.user);
    } catch {
      // ignore
    }
  }

  onMount(() => {
    void loadSettings();
    void loadUsageMemory();
    void loadCatalogs();
  });

  createEffect(() => {
    void props.version;
    void loadSettings();
    void loadUsageMemory();
  });

  async function saveKey(e: Event) {
    e.preventDefault();
    const key = keyInput().trim();
    if (!key) return;
    setBusyKey(true);
    setError(null);
    setVerifyMsg(null);
    try {
      await api('/settings/openrouter-key', { method: 'PUT', body: { key } });
      setKeyInput('');
      await Promise.all([loadSettings(), refreshMe(), loadCatalogs()]);
      setVerifyMsg('Key saved.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(false);
    }
  }

  async function removeKey() {
    if (!window.confirm('Remove the stored OpenRouter API key?')) return;
    setBusyKey(true);
    try {
      await api('/settings/openrouter-key', { method: 'DELETE' });
      setVerifyMsg(null);
      await Promise.all([loadSettings(), refreshMe()]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(false);
    }
  }

  async function verifyKey() {
    setBusyKey(true);
    setVerifyMsg(null);
    try {
      const res = await api<{
        valid: boolean;
        label?: string;
        usage?: number;
        limit?: number | null;
      }>('/settings/verify-key', { method: 'POST', body: {} });
      if (res.valid) {
        setVerifyMsg(
          `Key is valid${res.label ? ` (${res.label})` : ''}. Usage: $${(res.usage ?? 0).toFixed(4)}${
            res.limit != null ? ` / limit $${res.limit}` : ''
          }.`,
        );
      } else {
        setVerifyMsg('OpenRouter rejected this key.');
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(false);
    }
  }

  async function saveAllSettings() {
    const s = settings();
    if (!s) return;
    setSavingSettings(true);
    setSettingsMsg(null);
    setError(null);
    try {
      const offsets = reminderText()
        .split(',')
        .map((x) => Number(x.trim()))
        .filter((n) => Number.isFinite(n) && n >= 0);
      const periodicTimes = periodicTimesText()
        .split(',')
        .map((x) => x.trim())
        .filter((x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x));
      if (periodicTimes.length === 0 && periodicTimesText().trim() !== '') {
        setError('Use 24h HH:mm times separated by commas, e.g. 08:30, 18:30.');
        setSavingSettings(false);
        return;
      }
      const res = await api<{ settings: SettingsDto; user: PublicUser | null }>('/settings', {
        method: 'PATCH',
        body: {
          chatModel: s.chatModel,
          voiceModel: s.voiceModel,
          ttsModel: s.ttsModel,
          ttsVoice: s.ttsVoice,
          ttsInstructions: s.ttsInstructions,
          sttModel: s.sttModel,
          timezone: s.timezone,
          conversationStyle: s.conversationStyle,
          customInstructions: s.customInstructions,
          defaultReminderOffsets: offsets,
          quietHours: s.quietHours,
          reviewSchedule: s.reviewSchedule,
          periodicNotifications: {
            enabled: s.periodicNotifications?.enabled ?? false,
            times: periodicTimes,
          },
        },
      });
      applySettings(res.settings);
      if (res.user) props.onUserUpdated(res.user);
      setSettingsMsg('Settings saved.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingSettings(false);
    }
  }

  async function saveSettings(e: Event) {
    e.preventDefault();
    await saveAllSettings();
  }

  async function deleteMemory(id: string) {
    try {
      await api(`/memories/${id}`, { method: 'DELETE' });
      await loadUsageMemory();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function dangerCondense() {
    if (!password()) {
      setDangerMsg('Enter your password to confirm.');
      return;
    }
    setDangerBusy(true);
    setDangerMsg(null);
    setError(null);
    try {
      const res = await api<{
        results: Array<{ condensed: boolean; summarizedMessages?: number; conversationId: string }>;
      }>('/danger/condense', { method: 'POST', body: { password: password() } });
      const condensed = res.results.filter((r) => r.condensed).length;
      setDangerMsg(
        `Condensed ${condensed} conversation${condensed === 1 ? '' : 's'}${
          res.results.length ? ` (checked ${res.results.length})` : ''
        }.`,
      );
      setPassword('');
      await loadUsageMemory();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDangerBusy(false);
    }
  }

  async function dangerClearHistory() {
    if (!password()) {
      setDangerMsg('Enter your password to confirm.');
      return;
    }
    if (
      !window.confirm(
        'Permanently delete ALL conversations, messages and condensed memories? This cannot be undone.',
      )
    ) {
      return;
    }
    setDangerBusy(true);
    setDangerMsg(null);
    setError(null);
    try {
      const res = await api<{
        deletedConversations: number;
        deletedMessages: number;
        deletedMemories: number;
      }>('/danger/clear-history', { method: 'POST', body: { password: password() } });
      setDangerMsg(
        `Deleted ${res.deletedConversations} conversations, ${res.deletedMessages} messages and ${res.deletedMemories} memories.`,
      );
      setPassword('');
      await Promise.all([loadUsageMemory(), refreshMe()]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDangerBusy(false);
    }
  }

  const update = (patch: Partial<SettingsDto>) => {
    const cur = settings();
    if (cur) setSettings({ ...cur, ...patch });
  };

  return (
    <div>
      <Show when={error()}>
        <div class="error">{error()}</div>
      </Show>

      <div class="panel">
        <div class="panel__header">
          <h2 class="panel__title">OpenRouter</h2>
          <span class={`badge ${hasKey() ? '' : 'badge--danger'}`}>
            {hasKey() ? `Key configured ${keyHint() ?? ''}` : 'No key configured'}
          </span>
        </div>
        <p class="muted small">
          Every user brings their own OpenRouter key. It is stored encrypted on the server and used
          for chat, capture, review, TTS and transcription. Nothing AI-related works until a key is
          saved.
        </p>
        <Show when={keyUpdatedAt()}>
          <p class="muted small">Last updated {new Date(keyUpdatedAt()!).toLocaleString()}</p>
        </Show>
        <form onSubmit={saveKey}>
          <label class="field">
            <span>OpenRouter API key</span>
            <input
              class="input"
              type="password"
              autocomplete="off"
              placeholder="sk-or-v1-…"
              value={keyInput()}
              onInput={(e) => setKeyInput(e.currentTarget.value)}
            />
          </label>
          <div class="row">
            <button
              class="button button--primary"
              type="submit"
              disabled={busyKey() || !keyInput().trim()}
            >
              Save key
            </button>
            <button
              class="button"
              type="button"
              disabled={busyKey() || !hasKey()}
              onClick={() => void verifyKey()}
            >
              Verify key
            </button>
            <button
              class="button button--danger"
              type="button"
              disabled={busyKey() || !hasKey()}
              onClick={() => void removeKey()}
            >
              Remove key
            </button>
          </div>
        </form>
        <Show when={verifyMsg()}>
          <div class="success">{verifyMsg()}</div>
        </Show>
      </div>

      <div class="panel">
        <div class="panel__header">
          <h2 class="panel__title">Models &amp; voice</h2>
        </div>
        <Show when={catalogError()}>
          <p class="muted small">Could not load OpenRouter catalog: {catalogError()}</p>
        </Show>
        <Show when={settings()} fallback={<div class="empty">Loading settings…</div>}>
          {(s) => (
            <form onSubmit={saveSettings}>
              <div class="settings-grid">
                <label class="field">
                  <span>Chat / capture / review model</span>
                  <select
                    class="select"
                    value={s().chatModel}
                    onChange={(e) => update({ chatModel: e.currentTarget.value })}
                  >
                    <Show when={!chatModels().some((m) => m.id === s().chatModel)}>
                      <option value={s().chatModel}>{s().chatModel}</option>
                    </Show>
                    <For
                      each={SUGGESTED_CHAT_MODELS.filter(
                        (id) => chatModels().some((m) => m.id === id) || id === s().chatModel,
                      )}
                    >
                      {(id) => <option value={id}>{id} (suggested)</option>}
                    </For>
                    <For each={chatModels()}>
                      {(m) => (
                        <option value={m.id}>
                          {m.name} — {m.id}
                        </option>
                      )}
                    </For>
                  </select>
                </label>
                <label class="field">
                  <span>Voice conversation model (fast model recommended)</span>
                  <select
                    class="select"
                    value={s().voiceModel}
                    onChange={(e) => update({ voiceModel: e.currentTarget.value })}
                  >
                    <Show when={!chatModels().some((m) => m.id === s().voiceModel)}>
                      <option value={s().voiceModel}>{s().voiceModel}</option>
                    </Show>
                    <For
                      each={SUGGESTED_CHAT_MODELS.filter(
                        (id) => chatModels().some((m) => m.id === id) || id === s().voiceModel,
                      )}
                    >
                      {(id) => <option value={id}>{id} (suggested)</option>}
                    </For>
                    <For each={chatModels()}>
                      {(m) => (
                        <option value={m.id}>
                          {m.name} — {m.id}
                        </option>
                      )}
                    </For>
                  </select>
                </label>
                <label class="field">
                  <span>TTS model</span>
                  <select
                    class="select"
                    value={s().ttsModel}
                    onChange={(e) => update({ ttsModel: e.currentTarget.value })}
                  >
                    <Show when={!ttsModels().some((m) => m.id === s().ttsModel)}>
                      <option value={s().ttsModel}>{s().ttsModel}</option>
                    </Show>
                    <For each={ttsModels()}>{(m) => <option value={m.id}>{m.name}</option>}</For>
                  </select>
                </label>
                <label class="field">
                  <span>TTS voice</span>
                  <select
                    class="select"
                    value={s().ttsVoice}
                    onChange={(e) => update({ ttsVoice: e.currentTarget.value })}
                  >
                    <For each={SUGGESTED_TTS_VOICES}>{(v) => <option value={v}>{v}</option>}</For>
                    <Show when={!SUGGESTED_TTS_VOICES.some((v) => v === s().ttsVoice)}>
                      <option value={s().ttsVoice}>{s().ttsVoice}</option>
                    </Show>
                  </select>
                </label>
                <label class="field">
                  <span>Speech-to-text model (server fallback)</span>
                  <select
                    class="select"
                    value={s().sttModel}
                    onChange={(e) => update({ sttModel: e.currentTarget.value })}
                  >
                    <Show when={!sttModels().some((m) => m.id === s().sttModel)}>
                      <option value={s().sttModel}>{s().sttModel}</option>
                    </Show>
                    <For each={sttModels()}>{(m) => <option value={m.id}>{m.name}</option>}</For>
                  </select>
                </label>
                <label class="field">
                  <span>Voice delivery instructions</span>
                  <input
                    class="input"
                    value={s().ttsInstructions}
                    onInput={(e) => update({ ttsInstructions: e.currentTarget.value })}
                    placeholder="Speak with a natural British accent."
                  />
                </label>
                <label class="field">
                  <span>Timezone (IANA)</span>
                  <input
                    class="input"
                    value={s().timezone}
                    onInput={(e) => update({ timezone: e.currentTarget.value })}
                    placeholder="Europe/London"
                  />
                </label>
                <label class="field">
                  <span>Default reminder offsets (minutes before)</span>
                  <input
                    class="input"
                    value={reminderText()}
                    onInput={(e) => setReminderText(e.currentTarget.value)}
                    placeholder="0, 10, 60, 1440"
                  />
                </label>
              </div>

              <div
                class="details-grid"
                style={{
                  display: 'grid',
                  'grid-template-columns': 'repeat(auto-fit, minmax(190px, 1fr))',
                  gap: '0.65rem',
                }}
              >
                <label class="field">
                  <span>Quiet hours</span>
                  <span class="label-inline">
                    <input
                      type="checkbox"
                      checked={s().quietHours.enabled}
                      onChange={(e) =>
                        update({
                          quietHours: { ...s().quietHours, enabled: e.currentTarget.checked },
                        })
                      }
                    />
                    Enabled
                  </span>
                  <div class="row">
                    <input
                      class="input"
                      type="time"
                      value={s().quietHours.start}
                      onInput={(e) =>
                        update({ quietHours: { ...s().quietHours, start: e.currentTarget.value } })
                      }
                    />
                    <span class="muted">to</span>
                    <input
                      class="input"
                      type="time"
                      value={s().quietHours.end}
                      onInput={(e) =>
                        update({ quietHours: { ...s().quietHours, end: e.currentTarget.value } })
                      }
                    />
                  </div>
                </label>
                <label class="field">
                  <span>Review schedule</span>
                  <span class="label-inline">
                    <input
                      type="checkbox"
                      checked={s().reviewSchedule.enabled}
                      onChange={(e) =>
                        update({
                          reviewSchedule: {
                            ...s().reviewSchedule,
                            enabled: e.currentTarget.checked,
                          },
                        })
                      }
                    />
                    Enabled
                  </span>
                  <div class="row">
                    <input
                      class="input"
                      type="time"
                      value={s().reviewSchedule.morningTime}
                      onInput={(e) =>
                        update({
                          reviewSchedule: {
                            ...s().reviewSchedule,
                            morningTime: e.currentTarget.value,
                          },
                        })
                      }
                    />
                    <span class="muted">and</span>
                    <input
                      class="input"
                      type="time"
                      value={s().reviewSchedule.eveningTime}
                      onInput={(e) =>
                        update({
                          reviewSchedule: {
                            ...s().reviewSchedule,
                            eveningTime: e.currentTarget.value,
                          },
                        })
                      }
                    />
                  </div>
                </label>
              </div>

              <div class="row" style={{ 'margin-top': '0.4rem' }}>
                <button class="button button--primary" type="submit" disabled={savingSettings()}>
                  {savingSettings() ? 'Saving…' : 'Save settings'}
                </button>
                <Show when={settingsMsg()}>
                  <span class="muted small">{settingsMsg()}</span>
                </Show>
              </div>
            </form>
          )}
        </Show>
      </div>

      <div class="panel">
        <div class="panel__header">
          <h2 class="panel__title">Conversation style</h2>
        </div>
        <p class="muted small">
          Nimue is concise and direct by default. These settings tune her style for your account
          across chat, voice and reviews.
        </p>
        <Show when={settings()} fallback={<div class="empty">Loading settings…</div>}>
          {(s) => (
            <div class="settings-grid">
              <label class="field">
                <span>Style</span>
                <select
                  class="select"
                  value={s().conversationStyle ?? 'concise'}
                  onChange={(e) => update({ conversationStyle: e.currentTarget.value })}
                >
                  <option value="ultra_concise">Ultra concise — shortest possible answers</option>
                  <option value="concise">Concise &amp; direct (default)</option>
                  <option value="balanced">Balanced — a bit more detail</option>
                  <option value="warm">Warm — friendly, still brief</option>
                </select>
              </label>
              <label class="field">
                <span>Additional style instructions</span>
                <input
                  class="input"
                  value={s().customInstructions ?? ''}
                  onInput={(e) => update({ customInstructions: e.currentTarget.value })}
                  placeholder="e.g. Keep answers to one sentence; call me Sam; avoid slang."
                />
              </label>
            </div>
          )}
        </Show>
        <div class="row">
          <button
            class="button button--primary"
            type="button"
            disabled={savingSettings()}
            onClick={() => void saveAllSettings()}
          >
            {savingSettings() ? 'Saving…' : 'Save settings'}
          </button>
          <Show when={settingsMsg()}>
            <span class="muted small">{settingsMsg()}</span>
          </Show>
        </div>
      </div>

      <div class="panel">
        <div class="panel__header">
          <h2 class="panel__title">Occasional notifications</h2>
        </div>
        <p class="muted small">
          Let Nimue send a few optional caring check-ins at your preferred times, briefly mentioning
          your most pertinent tasks and events. Quiet hours are respected. (Delivered by the Android
          app.)
        </p>
        <Show when={settings()} fallback={<div class="empty">Loading settings…</div>}>
          {(s) => (
            <div class="settings-grid">
              <label class="label-inline">
                <input
                  type="checkbox"
                  checked={s().periodicNotifications?.enabled ?? false}
                  onChange={(e) =>
                    update({
                      periodicNotifications: {
                        enabled: e.currentTarget.checked,
                        times: s().periodicNotifications?.times ?? ['08:30', '18:30'],
                      },
                    })
                  }
                />
                Allow occasional notifications
              </label>
              <label class="field">
                <span>Preferred times (24h HH:mm, comma separated, max 8)</span>
                <input
                  class="input"
                  value={periodicTimesText()}
                  onInput={(e) => setPeriodicTimesText(e.currentTarget.value)}
                  placeholder="08:30, 18:30"
                />
              </label>
            </div>
          )}
        </Show>
        <div class="row">
          <button
            class="button button--primary"
            type="button"
            disabled={savingSettings()}
            onClick={() => void saveAllSettings()}
          >
            {savingSettings() ? 'Saving…' : 'Save notifications'}
          </button>
        </div>
      </div>

      <div class="panel">
        <div class="panel__header">
          <h2 class="panel__title">Categories</h2>
        </div>
        <p class="muted small">
          Nimue files captured tasks into these categories (or leaves them uncategorized). Default
          categories can be renamed in the app; deleted categories release their tasks.
        </p>
        <div class="row" style={{ 'margin-bottom': '0.8rem' }}>
          <For each={categories()}>
            {(cat) => (
              <span class="badge">
                <span class="dot" style={{ background: cat.color }} />
                {cat.name}
                <button
                  class="icon-btn icon-btn--danger"
                  title="Delete category"
                  style={{ width: '20px', height: '20px', 'font-size': '0.7rem' }}
                  onClick={() => void deleteCategory(cat)}
                >
                  ✕
                </button>
              </span>
            )}
          </For>
        </div>
        <form class="row" onSubmit={addCategory}>
          <input
            class="input"
            style={{ flex: '1', 'min-width': '180px' }}
            placeholder="New category name"
            value={newCatName()}
            onInput={(e) => setNewCatName(e.currentTarget.value)}
          />
          <input
            type="color"
            value={newCatColor()}
            onInput={(e) => setNewCatColor(e.currentTarget.value)}
            style={{
              width: '44px',
              height: '38px',
              padding: '2px',
              'border-radius': '9px',
              border: '1px solid var(--border)',
              background: 'transparent',
            }}
            title="Category colour"
          />
          <button
            class="button button--primary"
            type="submit"
            disabled={catBusy() || !newCatName().trim()}
          >
            Add category
          </button>
        </form>
      </div>

      <div class="panel">
        <div class="panel__header">
          <h2 class="panel__title">Usage &amp; memory</h2>
          <div class="row">
            <select
              class="select"
              style={{ width: 'auto' }}
              value={usageDays()}
              onChange={(e) => {
                setUsageDays(Number(e.currentTarget.value));
                void loadUsageMemory();
              }}
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <button class="button button--small" onClick={() => void loadUsageMemory()}>
              Reload
            </button>
          </div>
        </div>

        <Show when={usage()}>
          {(u) => (
            <>
              <div class="usage-cards">
                <div class="stat-card">
                  <div class="stat-card__label">AI calls</div>
                  <div class="stat-card__value">{u().totals.calls}</div>
                </div>
                <div class="stat-card">
                  <div class="stat-card__label">Prompt tokens</div>
                  <div class="stat-card__value">{u().totals.promptTokens.toLocaleString()}</div>
                </div>
                <div class="stat-card">
                  <div class="stat-card__label">Completion tokens</div>
                  <div class="stat-card__value">{u().totals.completionTokens.toLocaleString()}</div>
                </div>
                <div class="stat-card">
                  <div class="stat-card__label">TTS characters</div>
                  <div class="stat-card__value">{u().totals.characters.toLocaleString()}</div>
                </div>
                <div class="stat-card">
                  <div class="stat-card__label">Known cost</div>
                  <div class="stat-card__value">
                    {u().totals.costUsd != null ? `$${u().totals.costUsd!.toFixed(4)}` : '—'}
                  </div>
                </div>
              </div>
              <div class="data-table__wrap" style={{ 'margin-bottom': '1rem' }}>
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Kind</th>
                      <th class="num">Calls</th>
                      <th class="num">Prompt</th>
                      <th class="num">Completion</th>
                      <th class="num">Chars</th>
                      <th class="num">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={u().byKind}>
                      {(row) => (
                        <tr>
                          <td>{row.kind}</td>
                          <td class="num">{row.calls}</td>
                          <td class="num">{row.promptTokens}</td>
                          <td class="num">{row.completionTokens}</td>
                          <td class="num">{row.characters}</td>
                          <td class="num">
                            {row.costUsd != null ? `$${row.costUsd.toFixed(5)}` : '—'}
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Show>

        <h3 style={{ 'font-size': '0.95rem' }}>Recent AI calls</h3>
        <div class="data-table__wrap" style={{ 'margin-bottom': '1rem' }}>
          <table class="data-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Kind</th>
                <th>Model</th>
                <th class="num">Tokens (in/out)</th>
                <th class="num">Chars</th>
              </tr>
            </thead>
            <tbody>
              <For each={usageRows()}>
                {(r) => (
                  <tr>
                    <td>{new Date(r.createdAt).toLocaleString()}</td>
                    <td>{r.kind}</td>
                    <td>{r.model ?? '—'}</td>
                    <td class="num">
                      {r.promptTokens}/{r.completionTokens}
                    </td>
                    <td class="num">{r.characters}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>

        <h3 style={{ 'font-size': '0.95rem' }}>Condensed memories</h3>
        <p class="muted small">
          Context condensation happens under the hood when conversations get long. Nothing is
          hidden: these are the saved summaries and tone notes, and you can delete individual ones.
        </p>
        <Show
          when={memories().length > 0}
          fallback={<div class="empty">No condensed memories yet.</div>}
        >
          <div class="memory-list" style={{ 'margin-bottom': '1rem' }}>
            <For each={memories()}>
              {(m) => (
                <div class="memory-card">
                  <div class="memory-card__head">
                    <span>
                      <span class="badge">{m.kind}</span>{' '}
                      <span class="muted small">{new Date(m.createdAt).toLocaleString()}</span>
                    </span>
                    <button
                      class="icon-btn icon-btn--danger"
                      title="Delete memory"
                      onClick={() => void deleteMemory(m.id)}
                    >
                      🗑
                    </button>
                  </div>
                  <div class="memory-card__content">{m.content}</div>
                </div>
              )}
            </For>
          </div>
        </Show>

        <h3 style={{ 'font-size': '0.95rem' }}>System events</h3>
        <Show
          when={systemEvents().length > 0}
          fallback={<div class="empty">No system events yet.</div>}
        >
          <div class="data-table__wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Event</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                <For each={systemEvents()}>
                  {(e) => (
                    <tr>
                      <td>{new Date(e.createdAt).toLocaleString()}</td>
                      <td>{e.kind}</td>
                      <td>{JSON.stringify(e.detail)}</td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
      </div>

      <div class="panel danger-zone">
        <div class="panel__header">
          <h2 class="panel__title">Danger zone</h2>
        </div>
        <p class="muted small">
          Conversations are kept permanently unless you delete or condense them here. Both actions
          require re-entering your account password.
        </p>
        <label class="field" style={{ 'max-width': '320px' }}>
          <span>Confirm your password</span>
          <input
            class="input"
            type="password"
            autocomplete="current-password"
            value={password()}
            onInput={(e) => setPassword(e.currentTarget.value)}
          />
        </label>
        <div class="row">
          <button
            class="button"
            disabled={dangerBusy() || !password()}
            onClick={() => void dangerCondense()}
          >
            Condense conversations now
          </button>
          <button
            class="button button--danger"
            disabled={dangerBusy() || !password()}
            onClick={() => void dangerClearHistory()}
          >
            Delete all conversation history
          </button>
        </div>
        <Show when={dangerMsg()}>
          <div class="success">{dangerMsg()}</div>
        </Show>
      </div>
    </div>
  );
}

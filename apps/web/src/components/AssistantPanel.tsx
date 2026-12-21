import { createEffect, createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { api, apiBlob, errorMessage } from '../lib/api';
import type { PublicUser } from './AppShell';

interface Props {
  version: number;
  user: PublicUser | null;
  conversationId: string | null;
  onConversationChange: (id: string | null) => void;
}

interface MemoryDto {
  id: string;
  kind: string;
  content: string;
  createdAt: string;
}

interface MessageDto {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  model?: string | null;
  createdAt: string;
}

interface PendingActionDto {
  id: string;
  toolName: string;
  summary: string;
  status: string;
  createdAt: string;
}

interface ConversationSummary {
  id: string;
  title: string | null;
  lastMessageAt: string;
}

export default function AssistantPanel(props: Props) {
  const [conversations, setConversations] = createSignal<ConversationSummary[]>([]);
  const [messages, setMessages] = createSignal<MessageDto[]>([]);
  const [memories, setMemories] = createSignal<MemoryDto[]>([]);
  const activeId = () => props.conversationId;
  const setActiveId = (id: string | null) => props.onConversationChange(id);
  const [pending, setPending] = createSignal<PendingActionDto[]>([]);
  const [input, setInput] = createSignal('');
  const [sending, setSending] = createSignal(false);
  const [reviewing, setReviewing] = createSignal(false);
  const [scope, setScope] = createSignal<'today' | 'all_open'>('today');
  const [error, setError] = createSignal<string | null>(null);
  const [playingId, setPlayingId] = createSignal<string | null>(null);
  const [audioBusy, setAudioBusy] = createSignal<string | null>(null);
  const [loadingMsgs, setLoadingMsgs] = createSignal(false);

  let audio: HTMLAudioElement | null = null;
  let audioUrl: string | null = null;

  function stopAudio() {
    if (audio) {
      audio.pause();
      audio = null;
    }
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      audioUrl = null;
    }
    setPlayingId(null);
  }

  onCleanup(stopAudio);

  async function loadConversations() {
    try {
      const res = await api<{ conversations: ConversationSummary[] }>('/conversations');
      setConversations(res.conversations);
      if (!activeId() && res.conversations.length > 0) {
        setActiveId(res.conversations[0].id);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function loadPending() {
    try {
      const res = await api<{ actions: PendingActionDto[] }>('/actions/pending');
      setPending(res.actions);
    } catch {
      // ignore
    }
  }

  async function loadMessages(id: string | null) {
    if (!id) {
      setMessages([]);
      setMemories([]);
      return;
    }
    setLoadingMsgs(true);
    try {
      const res = await api<{ messages: MessageDto[]; memories?: MemoryDto[] }>(
        `/conversations/${id}`,
      );
      setMessages(res.messages.filter((m) => m.role === 'user' || m.role === 'assistant'));
      setMemories(res.memories ?? []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoadingMsgs(false);
    }
  }

  async function selectConversation(id: string | null) {
    stopAudio();
    setActiveId(id);
    await loadMessages(id);
  }

  onMount(async () => {
    await Promise.all([loadConversations(), loadPending()]);
    await loadMessages(activeId());
  });

  createEffect(() => {
    void props.version;
    void loadConversations();
    void loadPending();
    void loadMessages(activeId());
  });

  async function send() {
    const text = input().trim();
    if (!text || sending()) return;
    setSending(true);
    setError(null);
    setInput('');
    try {
      const res = await api<{
        conversationId: string;
        pendingActions: PendingActionDto[];
      }>('/chat', { method: 'POST', body: { conversationId: activeId(), message: text } });
      setActiveId(res.conversationId);
      await Promise.all([loadMessages(res.conversationId), loadConversations(), loadPending()]);
    } catch (err) {
      setError(errorMessage(err));
      setInput(text);
    } finally {
      setSending(false);
    }
  }

  async function generateReview() {
    if (reviewing()) return;
    setReviewing(true);
    setError(null);
    try {
      const res = await api<{ conversationId: string; script: string; message: MessageDto | null }>(
        '/review',
        { method: 'POST', body: { conversationId: activeId(), scope: scope() } },
      );
      setActiveId(res.conversationId);
      await Promise.all([loadMessages(res.conversationId), loadConversations()]);
      if (res.message) void speak(res.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setReviewing(false);
    }
  }

  async function speak(message: MessageDto) {
    if (audioBusy()) return;
    if (playingId() === message.id) {
      stopAudio();
      return;
    }
    stopAudio();
    setAudioBusy(message.id);
    setError(null);
    try {
      const blob = await apiBlob('/review/tts', {
        method: 'POST',
        body: { text: message.content },
      });
      audioUrl = URL.createObjectURL(blob);
      audio = new Audio(audioUrl);
      audio.onended = () => stopAudio();
      audio.onerror = () => stopAudio();
      setPlayingId(message.id);
      await audio.play();
    } catch (err) {
      setError(errorMessage(err));
      stopAudio();
    } finally {
      setAudioBusy(null);
    }
  }

  async function resolveAction(action: PendingActionDto, confirm: boolean) {
    try {
      await api(`/actions/${action.id}/${confirm ? 'confirm' : 'reject'}`, {
        method: 'POST',
        body: {},
      });
      await loadPending();
      await loadMessages(activeId());
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const activeTitle = () =>
    conversations().find((c) => c.id === activeId())?.title ?? 'New conversation';

  return (
    <div class="assistant-layout">
      <aside class="panel">
        <div class="panel__header">
          <h2 class="panel__title">Conversations</h2>
        </div>
        <button
          class="button button--block button--small"
          style={{ 'margin-bottom': '0.6rem' }}
          onClick={() => void selectConversation(null)}
        >
          + New conversation
        </button>
        <div class="conv-list">
          <For each={conversations()}>
            {(c) => (
              <button
                class={`conv-item ${activeId() === c.id ? 'conv-item--active' : ''}`}
                onClick={() => void selectConversation(c.id)}
              >
                <span class="conv-item__title">{c.title || 'Untitled conversation'}</span>
                <span class="small">{new Date(c.lastMessageAt).toLocaleDateString()}</span>
              </button>
            )}
          </For>
        </div>
      </aside>

      <section class="panel">
        <div class="panel__header">
          <h2 class="panel__title">{activeTitle()}</h2>
          <Show when={!props.user?.hasOpenRouterKey}>
            <span class="badge badge--danger">OpenRouter key not configured</span>
          </Show>
        </div>

        <div class="review-controls">
          <select
            class="select"
            style={{ width: 'auto' }}
            value={scope()}
            onChange={(e) => setScope(e.currentTarget.value as 'today' | 'all_open')}
          >
            <option value="today">Today's review</option>
            <option value="all_open">All open tasks</option>
          </select>
          <button
            class="button button--primary button--small"
            disabled={reviewing()}
            onClick={() => void generateReview()}
          >
            <Show when={reviewing()}>
              <span class="spinner" />
            </Show>
            Spoken review
          </button>
          <span class="muted small">
            Nimue reads your review aloud with her British voice and takes follow-ups here.
          </span>
        </div>

        <Show when={error()}>
          <div class="error">{error()}</div>
        </Show>

        <div class="chat-scroll">
          <Show when={memories().length > 0}>
            <details class="memory-note">
              <summary>
                Nimue condensed earlier messages in this chat into memory ({memories().length})
              </summary>
              <For each={memories()}>
                {(memory) => (
                  <div class="memory-note__item">
                    <span class="badge">{memory.kind}</span> {memory.content}
                  </div>
                )}
              </For>
            </details>
          </Show>
          <Show when={!loadingMsgs()} fallback={<div class="empty">Loading…</div>}>
            <Show
              when={messages().length > 0}
              fallback={
                <div class="empty">
                  Ask Nimue anything, or start with a spoken review. Try “Add a task to call the
                  dentist tomorrow at 10am” or “What should I focus on today?”
                </div>
              }
            >
              <For each={messages()}>
                {(m) => (
                  <div class={`message message--${m.role === 'user' ? 'user' : 'assistant'}`}>
                    <div>{m.content}</div>
                    <Show when={m.role === 'assistant'}>
                      <div class="message__meta">
                        <Show when={m.model}>
                          <span class="muted small">{m.model}</span>
                        </Show>
                        <button
                          class="button button--small"
                          disabled={audioBusy() === m.id}
                          onClick={() => void speak(m)}
                        >
                          {playingId() === m.id
                            ? '■ Stop'
                            : audioBusy() === m.id
                              ? 'Loading…'
                              : '▶ Speak'}
                        </button>
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </Show>
          </Show>
        </div>

        <For each={pending()}>
          {(action) => (
            <div class="pending-card">
              <div>
                <strong>Awaiting confirmation:</strong> {action.summary}
              </div>
              <div class="row">
                <button
                  class="button button--primary button--small"
                  onClick={() => void resolveAction(action, true)}
                >
                  Confirm
                </button>
                <button
                  class="button button--small"
                  onClick={() => void resolveAction(action, false)}
                >
                  Reject
                </button>
              </div>
            </div>
          )}
        </For>

        <div class="composer">
          <textarea
            class="textarea"
            placeholder="Talk to Nimue… (Enter to send, Shift+Enter for a new line)"
            value={input()}
            onInput={(e) => setInput(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button
            class="button button--primary"
            disabled={sending() || !input().trim()}
            onClick={() => void send()}
          >
            <Show when={sending()}>
              <span class="spinner" />
            </Show>
            Send
          </button>
        </div>
      </section>
    </div>
  );
}

import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { apiStream, errorMessage } from '../lib/api';
import { SentenceChunker, SpeechQueue } from '../lib/speech';

interface Props {
  mode: 'voice' | 'review';
  conversationId: string | null;
  onConversationChange: (id: string | null) => void;
  onClose: () => void;
  onMessage: (message: string) => void;
}

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export default function VoiceModal(props: Props) {
  const [phase, setPhase] = createSignal<Phase>('idle');
  const [status, setStatus] = createSignal(
    props.mode === 'review' ? 'Preparing your quick review…' : 'Starting…',
  );
  const [error, setError] = createSignal<string | null>(null);

  let closed = false;
  let turnId = 0;
  let recognition: SpeechRecognitionLike | null = null;
  let abortController: AbortController | null = null;
  let speech: SpeechQueue | null = null;

  function stopRecognition() {
    if (recognition) {
      const rec = recognition;
      recognition = null;
      try {
        rec.abort();
      } catch {
        // ignore
      }
    }
  }

  function stopAudioAndStream() {
    turnId += 1;
    abortController?.abort();
    abortController = null;
    speech?.stop();
    speech = null;
  }

  function cleanup() {
    closed = true;
    turnId += 1;
    stopRecognition();
    stopAudioAndStream();
  }

  onCleanup(cleanup);

  async function runStream(path: string, body: unknown) {
    stopRecognition();
    stopAudioAndStream();
    const myTurn = turnId;
    setError(null);
    setPhase('thinking');
    setStatus(path.includes('review') ? 'Preparing your quick review…' : 'Thinking…');

    const queue = new SpeechQueue();
    speech = queue;
    const chunker = new SentenceChunker();
    const controller = new AbortController();
    abortController = controller;
    let payload: any = null;

    try {
      await apiStream(
        path,
        body,
        {
          onDelta: (text) => {
            if (closed || myTurn !== turnId) return;
            const chunks = chunker.append(text);
            if (chunks.length > 0) {
              setPhase('speaking');
              setStatus('Speaking…');
              for (const chunk of chunks) queue.enqueue(chunk);
            }
          },
          onDone: (done) => {
            payload = (done ?? null) as Record<string, unknown> | null;
          },
        },
        controller.signal,
      );

      if (closed || myTurn !== turnId) return;

      const rest = chunker.flush();
      if (rest) {
        setPhase('speaking');
        setStatus('Speaking…');
        queue.enqueue(rest);
      }

      if (payload) {
        const id = payload.conversationId;
        if (typeof id === 'string' && id) props.onConversationChange(id);
        const actions = payload.pendingActions;
        if (Array.isArray(actions) && actions.length > 0) {
          const summaries = actions
            .map((a) => (a as { summary?: string })?.summary)
            .filter((s): s is string => Boolean(s));
          if (summaries.length > 0) {
            props.onMessage(`Proposed: ${summaries.join('; ')} — confirm in Assistant.`);
          }
        }
      }

      await queue.waitIdle();
      if (closed || myTurn !== turnId) return;
      startListening();
    } catch (err) {
      if (closed || myTurn !== turnId) return;
      if ((err as Error)?.name === 'AbortError') return;
      setError(errorMessage(err));
      setPhase('idle');
      setStatus('Tap to talk');
    }
  }

  function startListening() {
    if (closed) return;
    stopRecognition();
    const speechCtor =
      (
        window as unknown as {
          SpeechRecognition?: new () => SpeechRecognitionLike;
          webkitSpeechRecognition?: new () => SpeechRecognitionLike;
        }
      ).SpeechRecognition ??
      (
        window as unknown as {
          webkitSpeechRecognition?: new () => SpeechRecognitionLike;
        }
      ).webkitSpeechRecognition;

    if (!speechCtor) {
      setError(
        'Voice input is not available in this browser. Try Chrome or Edge, or use the Assistant page.',
      );
      setPhase('idle');
      setStatus('Voice input unavailable');
      return;
    }

    setError(null);
    setPhase('listening');
    setStatus('Listening…');

    const rec = new speechCtor();
    recognition = rec;
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = false;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    let handled = false;

    rec.onresult = (event: unknown) => {
      const results = (event as { results?: Array<Array<{ transcript?: string }>> })?.results;
      const transcript = String(results?.[0]?.[0]?.transcript ?? '').trim();
      if (!transcript) return;
      handled = true;
      if (recognition === rec) recognition = null;
      void runStream('/chat/stream', {
        conversationId: props.conversationId,
        message: transcript,
        voiceMode: true,
      });
    };

    rec.onerror = (event: unknown) => {
      if (handled) return;
      handled = true;
      if (recognition === rec) recognition = null;
      const code = String((event as { error?: string })?.error ?? 'unknown');
      if (code === 'no-speech' || code === 'aborted') {
        setPhase('idle');
        setStatus('Tap to talk');
        return;
      }
      setError(
        code === 'not-allowed'
          ? 'Microphone permission was denied. Allow microphone access and try again.'
          : `Speech recognition error: ${code}`,
      );
      setPhase('idle');
      setStatus('Tap to talk');
    };

    rec.onend = () => {
      if (recognition === rec) recognition = null;
      if (!handled && !closed) {
        setPhase('idle');
        setStatus('Tap to talk');
      }
    };

    try {
      rec.start();
    } catch (err) {
      if (recognition === rec) recognition = null;
      setError(errorMessage(err));
      setPhase('idle');
      setStatus('Tap to talk');
    }
  }

  function handleMainClick() {
    const current = phase();
    if (current === 'listening') {
      try {
        recognition?.stop();
      } catch {
        stopRecognition();
      }
      return;
    }
    if (current === 'thinking' || current === 'speaking') {
      stopAudioAndStream();
      startListening();
      return;
    }
    startListening();
  }

  function close() {
    cleanup();
    props.onClose();
  }

  onMount(() => {
    if (props.mode === 'review') {
      void runStream('/review/stream', {
        conversationId: props.conversationId,
        scope: 'today',
        mode: 'quick',
      });
    } else {
      startListening();
    }
  });

  const orbLabel = () => {
    switch (phase()) {
      case 'listening':
        return 'Stop listening';
      case 'thinking':
        return 'Interrupt';
      case 'speaking':
        return 'Interrupt and talk';
      default:
        return 'Start talking';
    }
  };

  return (
    <div class="voice-overlay" role="dialog" aria-modal="true">
      <div class="voice-panel">
        <div class="brand voice-brand">
          <img class="brand__logo" src="/nimue-logo.svg" alt="" />
          <span class="brand__name">Nimue</span>
        </div>
        <div class="voice-mode">
          {props.mode === 'review' ? 'Quick review / meeting' : 'Voice conversation'}
        </div>

        <button
          class={`voice-orb voice-orb--${phase()}`}
          type="button"
          aria-label={orbLabel()}
          onClick={handleMainClick}
        >
          <span class="voice-orb__ring" />
          <span class="voice-orb__inner" />
        </button>

        <div class="voice-status">{status()}</div>
        <Show when={error()}>
          <div class="error voice-error">{error()}</div>
        </Show>
        <div class="voice-hint">
          {phase() === 'listening'
            ? 'Speak naturally, then pause. Tap the orb to finish early.'
            : phase() === 'speaking'
              ? 'Tap the orb to interrupt and speak.'
              : 'No text needed — this conversation is saved in your Assistant chat.'}
        </div>

        <button class="button button--ghost" type="button" onClick={close}>
          Close
        </button>
      </div>
    </div>
  );
}

import { apiBlob } from './api';

export class SentenceChunker {
  private buffer = '';
  private emitted = 0;

  append(text: string): string[] {
    this.buffer += text;
    const out: string[] = [];
    while (true) {
      const idx = findBoundary(this.buffer, this.emitted === 0);
      if (idx < 0) break;
      const chunk = this.buffer.slice(0, idx + 1).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (chunk) {
        out.push(chunk);
        this.emitted += 1;
      }
    }
    return out;
  }

  flush(): string | null {
    const rest = this.buffer.trim();
    this.buffer = '';
    return rest || null;
  }
}

function findBoundary(s: string, first: boolean): number {
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === '.' || c === '!' || c === '?' || c === '…') {
      const next = s[i + 1];
      if (next === undefined || /\s/.test(next)) return i;
    }
  }
  // First chunk: start speaking after the first short clause. Later chunks:
  // prefer punctuation and allow slightly longer runs to reduce TTS overhead.
  const minSoft = first ? 18 : 40;
  const minSpace = first ? 28 : 70;
  const limit = Math.min(s.length - 1, first ? 64 : 140);
  if (limit < minSoft) return -1;
  for (let i = minSoft; i <= limit; i += 1) {
    const c = s[i];
    if (
      (c === ',' || c === ';' || c === ':' || c === '—' || c === '–') &&
      (i + 1 >= s.length || /\s/.test(s[i + 1] ?? ''))
    ) {
      return i;
    }
  }
  for (let i = minSpace; i <= limit; i += 1) {
    if (/\s/.test(s[i] ?? '')) return i;
  }
  return -1;
}

interface PendingRequest {
  text: string;
  resolve: (blob: Blob) => void;
  reject: (err: unknown) => void;
}

export class SpeechQueue {
  private items: Array<Promise<Blob>> = [];
  private pendingRequests: PendingRequest[] = [];
  private activeRequests = 0;
  private maxActiveRequests = 2;
  private playing = false;
  private stopped = false;
  private audio: HTMLAudioElement | null = null;
  private currentDone: (() => void) | null = null;
  private idleResolvers: Array<() => void> = [];

  enqueue(text: string): void {
    if (this.stopped) return;
    const promise = new Promise<Blob>((resolve, reject) => {
      this.pendingRequests.push({ text, resolve, reject });
      this.pumpRequests();
    });
    promise.catch(() => undefined);
    this.items.push(promise);
    void this.pump();
  }

  private pumpRequests(): void {
    while (
      !this.stopped &&
      this.activeRequests < this.maxActiveRequests &&
      this.pendingRequests.length > 0
    ) {
      const next = this.pendingRequests.shift()!;
      this.activeRequests += 1;
      apiBlob('/review/tts', { method: 'POST', body: { text: next.text } })
        .then(next.resolve, next.reject)
        .finally(() => {
          this.activeRequests -= 1;
          this.pumpRequests();
        });
    }
  }

  private async pump(): Promise<void> {
    if (this.playing) return;
    this.playing = true;
    try {
      while (this.items.length > 0 && !this.stopped) {
        const promise = this.items.shift()!;
        let blob: Blob;
        try {
          blob = await promise;
        } catch {
          continue;
        }
        if (this.stopped) break;
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        this.audio = audio;
        await new Promise<void>((resolve) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            URL.revokeObjectURL(url);
            if (this.audio === audio) this.audio = null;
            if (this.currentDone === done) this.currentDone = null;
            resolve();
          };
          this.currentDone = done;
          audio.onended = done;
          audio.onerror = done;
          audio.play().catch(done);
        });
      }
    } finally {
      this.playing = false;
      if (this.items.length > 0 && !this.stopped) {
        void this.pump();
      } else if (this.items.length === 0) {
        this.resolveIdle();
      }
    }
  }

  private resolveIdle(): void {
    const resolvers = this.idleResolvers;
    this.idleResolvers = [];
    for (const resolve of resolvers) resolve();
  }

  waitIdle(): Promise<void> {
    if (!this.playing && this.items.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleResolvers.push(resolve));
  }

  stop(): void {
    this.stopped = true;
    for (const pending of this.pendingRequests) {
      pending.reject(new Error('stopped'));
    }
    this.pendingRequests = [];
    this.items = [];
    this.audio?.pause();
    this.audio = null;
    this.currentDone?.();
    this.currentDone = null;
    this.resolveIdle();
  }
}

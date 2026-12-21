import { apiBlob } from './api';

export class SentenceChunker {
  private buffer = '';

  append(text: string): string[] {
    this.buffer += text;
    const out: string[] = [];
    while (true) {
      const idx = findBoundary(this.buffer);
      if (idx < 0) break;
      const chunk = this.buffer.slice(0, idx + 1).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (chunk) out.push(chunk);
    }
    return out;
  }

  flush(): string | null {
    const rest = this.buffer.trim();
    this.buffer = '';
    return rest || null;
  }
}

function findBoundary(s: string): number {
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === '.' || c === '!' || c === '?' || c === '…') {
      const next = s[i + 1];
      if (next === undefined || /\s/.test(next)) return i;
    }
  }
  if (s.length > 140) {
    for (let i = 140; i > 60; i -= 1) {
      const c = s[i];
      if (c === ',' || c === ';' || c === ':' || c === ' ') return i;
    }
  }
  return -1;
}

export class SpeechQueue {
  private items: Array<Promise<Blob>> = [];
  private playing = false;
  private stopped = false;
  private audio: HTMLAudioElement | null = null;
  private currentDone: (() => void) | null = null;
  private idleResolvers: Array<() => void> = [];

  enqueue(text: string): void {
    if (this.stopped) return;
    const promise = apiBlob('/review/tts', { method: 'POST', body: { text } });
    promise.catch(() => undefined);
    this.items.push(promise);
    void this.pump();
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
    this.items = [];
    this.audio?.pause();
    this.audio = null;
    this.currentDone?.();
    this.currentDone = null;
    this.resolveIdle();
  }
}

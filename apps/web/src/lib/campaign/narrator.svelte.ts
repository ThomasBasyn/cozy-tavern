/**
 * Plays DM turns aloud, line by line, with a voice per character.
 * One <audio> element is reused so that, once unlocked by a tap, iOS lets us
 * keep playing new lines without another tap.
 */
import { api } from "#lib/api.ts";

const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

interface Seg { i: number; text: string; speaker: string | null }

class Narrator {
  turnId = $state<string | null>(null);
  speaker = $state<string | null>(null);
  loading = $state(false);
  error = $state("");
  volume = 0.9;

  #audio: HTMLAudioElement | null = null;
  #token = 0;
  #unlocked = false;
  #done: (() => void) | null = null;
  #blobs = new Map<string, Promise<string>>();

  #el(): HTMLAudioElement {
    if (!this.#audio) {
      this.#audio = new Audio();
      this.#audio.preload = "auto";
    }
    return this.#audio;
  }

  /** Call from a tap/click so later automatic playback is allowed (iOS/Safari). */
  unlock() {
    if (this.#unlocked) return;
    this.#unlocked = true;
    const a = this.#el();
    a.src = SILENT;
    a.play().catch(() => { this.#unlocked = false; });
  }

  #fetch(url: string): Promise<string> {
    let p = this.#blobs.get(url);
    if (!p) {
      p = fetch(url, { credentials: "same-origin" }).then(async (r) => {
        if (!r.ok) {
          let msg = `HTTP ${r.status}`;
          try { msg = (await r.json()).error ?? msg; } catch { /* audio or empty */ }
          throw new Error(msg);
        }
        return URL.createObjectURL(await r.blob());
      });
      p.catch(() => this.#blobs.delete(url));
      this.#blobs.set(url, p);
      if (this.#blobs.size > 60) {
        const first = this.#blobs.keys().next().value!;
        this.#blobs.get(first)?.then((u) => URL.revokeObjectURL(u)).catch(() => {});
        this.#blobs.delete(first);
      }
    }
    return p;
  }

  #playUrl(url: string): Promise<void> {
    const a = this.#el();
    return new Promise((resolve) => {
      const end = () => { a.onended = null; a.onerror = null; this.#done = null; resolve(); };
      this.#done = end;
      a.onended = end;
      a.onerror = end;
      a.src = url;
      a.volume = this.volume;
      a.play().catch((e) => {
        this.error = e?.name === "NotAllowedError" ? "Tap play to let the narrator speak." : "Couldn't play audio.";
        end();
      });
    });
  }

  async play(campaignId: string, turnId: string) {
    this.stop();
    const my = ++this.#token;
    this.turnId = turnId;
    this.error = "";
    this.loading = true;
    try {
      const { segments } = await api<{ segments: Seg[] }>(`/api/campaigns/${campaignId}/turns/${turnId}/speech`);
      const url = (i: number) => `/api/campaigns/${campaignId}/turns/${turnId}/speech/${i}`;
      for (const s of segments) {
        if (my !== this.#token) return;
        // generate the next lines while this one plays
        for (const n of [s.i + 1, s.i + 2]) if (n < segments.length) this.#fetch(url(n)).catch(() => {});
        const blob = await this.#fetch(url(s.i));
        if (my !== this.#token) return;
        this.loading = false;
        this.speaker = s.speaker ?? "Narrator";
        await this.#playUrl(blob);
      }
    } catch (e) {
      if (my === this.#token) this.error = (e as Error).message;
    } finally {
      if (my === this.#token) { this.turnId = null; this.speaker = null; this.loading = false; }
    }
  }

  stop() {
    this.#token++;
    if (this.#audio) this.#audio.pause();
    this.#done?.();
    this.turnId = null;
    this.speaker = null;
    this.loading = false;
  }
}

export const narrator = new Narrator();

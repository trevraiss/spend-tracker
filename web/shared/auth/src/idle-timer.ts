// SPDX-License-Identifier: AGPL-3.0-only

/** Something that reports user activity (key presses, clicks, scrolling). */
export interface ActivitySource {
  subscribe(onActivity: () => void): () => void;
}

const activityEvents = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export const browserActivity: ActivitySource = {
  subscribe(onActivity) {
    for (const event of activityEvents) window.addEventListener(event, onActivity, { passive: true });
    return () => {
      for (const event of activityEvents) window.removeEventListener(event, onActivity);
    };
  },
};

interface Clock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

/**
 * Calls `onIdle` once after `timeoutMs` without activity (FR-1.4). Compares wall-clock time when the timer
 * fires, so a laptop that slept past the timeout is treated as idle as soon as it wakes.
 */
export class IdleTimer {
  #lastActivity = 0;
  #handle: unknown;
  #unsubscribe: (() => void) | undefined;

  constructor(
    private readonly timeoutMs: number,
    private readonly onIdle: () => void,
    private readonly activity: ActivitySource = browserActivity,
    private readonly clock: Clock = realClock,
  ) {}

  start(): void {
    this.stop();
    this.#lastActivity = this.clock.now();
    this.#unsubscribe = this.activity.subscribe(() => this.#onActivity());
    this.#schedule(this.timeoutMs);
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    if (this.#handle !== undefined) this.clock.clearTimeout(this.#handle);
    this.#handle = undefined;
  }

  #onActivity(): void {
    if (this.clock.now() - this.#lastActivity >= this.timeoutMs) {
      this.#expire();
      return;
    }
    this.#lastActivity = this.clock.now();
  }

  #schedule(ms: number): void {
    this.#handle = this.clock.setTimeout(() => this.#check(), ms);
  }

  #check(): void {
    const idleFor = this.clock.now() - this.#lastActivity;
    if (idleFor >= this.timeoutMs) {
      this.#expire();
    } else {
      this.#schedule(this.timeoutMs - idleFor);
    }
  }

  #expire(): void {
    this.stop();
    this.onIdle();
  }
}

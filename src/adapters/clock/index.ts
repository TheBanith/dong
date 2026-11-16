/**
 * Clock adapter (plan ADR-010): all time-dependent code goes through this
 * interface so tests can freeze time. Times are stored in UTC; display is
 * Asia/Tehran and the Jalali calendar lives only in the UI layer.
 */

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

/** Deterministic clock for tests. */
export class FixedClock implements Clock {
  private current: Date;

  constructor(initial: Date) {
    this.current = new Date(initial);
  }

  now(): Date {
    return new Date(this.current);
  }

  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }

  set(next: Date): void {
    this.current = new Date(next);
  }
}

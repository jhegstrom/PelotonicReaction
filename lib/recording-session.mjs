// The server owns pause expiry. Heartbeats and repeated timing packets never extend it.
import { randomUUID } from 'node:crypto';
export const PAUSE_KEEP_ALIVE_MS = 20 * 60 * 1000;
export const PAUSE_RESPONSE_MS = 2 * 60 * 1000;
export class RecordingSession {
  constructor({ now = () => performance.now(), wallNow = Date.now } = {}) {
    this.now = now;
    this.wallNow = wallNow;
    this.end();
  }
  begin(rideId, { started = false, pause = null } = {}) {
    this.rideId = rideId;
    this.started = started;
    this.phase = 'prepared';
    this.pause = null;
    if (pause && Number.isFinite(pause.pausedAt) && typeof pause.pauseId === 'string') {
      this.pause = { ...pause };
      this.pauseMono = this.now() - Math.max(0, this.wallNow() - pause.pausedAt);
      this.phase = 'paused';
      this.started = true;
    }
  }
  setRecording(running) {
    if (running) {
      this.started = true;
      this.phase = 'recording';
      this.pause = null;
    } else if (this.started && !this.pause) this.newPause();
    return this.status();
  }
  newPause() {
    this.pause = { pausedAt: this.wallNow(), pauseId: randomUUID() };
    this.pauseMono = this.now();
    this.phase = 'paused';
  }
  extend(pauseId) {
    const state = this.status();
    if (state.phase !== 'prompt' || pauseId !== this.pause?.pauseId) return false;
    this.newPause();
    return true;
  }
  status() {
    let elapsed = 0;
    if (this.pause) {
      // Count an unexpected host sleep even if its monotonic clock was suspended.
      elapsed = Math.max(0, this.now() - this.pauseMono, this.wallNow() - this.pause.pausedAt);
      this.phase =
        elapsed >= PAUSE_KEEP_ALIVE_MS + PAUSE_RESPONSE_MS
          ? 'expired'
          : elapsed >= PAUSE_KEEP_ALIVE_MS
            ? 'prompt'
            : 'paused';
    }
    return {
      rideId: this.rideId ?? null,
      phase: this.phase,
      pauseId: this.pause?.pauseId ?? null,
      promptInSeconds: this.pause ? Math.max(0, (PAUSE_KEEP_ALIVE_MS - elapsed) / 1000) : null,
      responseSecondsLeft:
        this.phase === 'prompt'
          ? Math.max(0, (PAUSE_KEEP_ALIVE_MS + PAUSE_RESPONSE_MS - elapsed) / 1000)
          : null,
    };
  }
  get requiresAwake() {
    return ['recording', 'paused', 'prompt'].includes(this.status().phase);
  }
  end({ expired = false } = {}) {
    if (expired) {
      this.phase = 'expired';
      return;
    }
    this.phase = 'inactive';
    this.started = false;
    this.rideId = null;
    this.pause = null;
  }
}

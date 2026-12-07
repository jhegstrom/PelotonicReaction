// Integrate unsmoothed telemetry over active workout time, never packet counts.
// A source reading is held for at most 5 seconds; unknown intervals add no zeros.
export class RideMetrics {
  constructor(now = 0) {
    this.last = now;
    this.running = false;
    this.latest = null;
    this.activeSeconds = 0;
    this.integral = { Speed: 0, Cadence: 0, Power: 0, Resistance: 0 };
    this.coverage = { Speed: 0, Cadence: 0, Power: 0, Resistance: 0 };
  }
  restore(summary = {}, now = 0) {
    // Reconstruct the integrals, not rounded display values. Never carry a stale
    // sensor reading or integrate time while the server/browser was absent.
    this.last = now;
    this.running = false;
    this.latest = null;
    this.activeSeconds = summary.activeSeconds || 0;
    const coverage = summary.coverageSeconds || {};
    this.coverage = {
      Speed: coverage.speed || 0,
      Cadence: coverage.cadence || 0,
      Power: coverage.power || 0,
      Resistance: coverage.resistance || 0,
    };
    this.integral = {
      Speed: (summary.distanceKm || 0) * 3600,
      Power: (summary.energyKj || 0) * 1000,
      Cadence: (summary.cadenceAverageRpm || 0) * this.coverage.Cadence,
      Resistance: (summary.resistanceAverage || 0) * this.coverage.Resistance,
    };
  }
  advance(now) {
    const elapsed = Math.max(0, now - this.last) / 1000;
    if (this.running) {
      this.activeSeconds += elapsed;
      if (this.latest?.connected)
        for (const key of ['Speed', 'Cadence', 'Power', 'Resistance']) {
          const sample = this.latest.metrics?.[key];
          if (!Number.isFinite(sample?.value) || sample.value < 0 || !Number.isFinite(sample.ageMs))
            continue;
          const remainingMs = Math.max(0, 5000 - sample.ageMs);
          const covered =
            Math.max(
              0,
              Math.min(now, this.latest.receivedAt + remainingMs) -
                Math.max(this.last, this.latest.receivedAt),
            ) / 1000;
          this.integral[key] += sample.value * covered;
          this.coverage[key] += covered;
        }
    }
    this.last = Math.max(now, this.last);
  }
  ingest(snapshot, now) {
    this.advance(now);
    this.latest = { ...snapshot, receivedAt: now };
  }
  // Integrate up to the transition using the old state, then change the pause flag.
  // This keeps pause duration out of both distance and energy integrals.
  setRunning(running, now) {
    this.advance(now);
    this.running = running;
  }
  summary(now) {
    this.advance(now);
    const energyKj = this.coverage.Power > 0 ? this.integral.Power / 1000 : null;
    return {
      activeSeconds: this.activeSeconds,
      speedAverageKmh: this.coverage.Speed > 0 ? this.integral.Speed / this.coverage.Speed : null,
      cadenceAverageRpm:
        this.coverage.Cadence > 0 ? this.integral.Cadence / this.coverage.Cadence : null,
      resistanceAverage:
        this.coverage.Resistance > 0 ? this.integral.Resistance / this.coverage.Resistance : null,
      distanceKm: this.coverage.Speed > 0 ? this.integral.Speed / 3600 : null,
      energyKj,
      // Mechanical work -> metabolic energy, assuming 24% gross efficiency.
      estimatedCaloriesKcal: energyKj == null ? null : energyKj / (4.184 * 0.24),
      coverageSeconds: {
        speed: this.coverage.Speed,
        cadence: this.coverage.Cadence,
        power: this.coverage.Power,
        resistance: this.coverage.Resistance,
      },
    };
  }
}
export function sourceSnapshot(value, wallNow = Date.now()) {
  return {
    ...value,
    metrics: Object.fromEntries(
      Object.entries(value.metrics || {}).map(([name, sample]) => [
        name,
        {
          ...sample,
          ageMs: Number.isFinite(sample.at) ? Math.max(0, wallNow - sample.at) : null,
        },
      ]),
    ),
  };
}

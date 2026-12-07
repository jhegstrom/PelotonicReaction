// Send rider intent to the server and display telemetry without estimating unmeasured ride totals.
import { valueVisual, targetVisual } from './workout-visuals.js';
import { ZoneIndicator } from './zone-indicator.js';
import { ProfileControls } from './profile-controls.js';
import { decimalZoneAt, zoneRangeLabel } from './rider-profile.js';
import {
  TARGET_FIELDS,
  programTarget,
  targetCorrection,
  isPrimaryTarget,
} from './target-guidance.js';
import { liveReading, speedValue, distanceValue } from './live-metrics.js';
const node = (tag, text, className) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (className) n.className = className;
  return n;
};
const number = (value) => (Number.isFinite(value) ? String(Math.round(value)) : '—');
const targetNumber = (value) => String(Math.round(value * 10) / 10);
export class BikePanel {
  constructor() {
    this.snapshot = { metrics: {}, status: 'Bike connects at ride start', connected: false };
    this.receivedAt = performance.now();
    this.recording = false;
    this.step = null;
    this.corrections = new Map();
    this.desired = false;
    this.noBikeOffered = false;
    this.posting = false;
    try {
      this.client =
        sessionStorage.getItem('pr-bike-client') ||
        globalThis.crypto?.randomUUID?.() ||
        `screen-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      sessionStorage.setItem('pr-bike-client', this.client);
    } catch {
      this.client = `screen-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }
    this.profileControls = new ProfileControls((profile) => {
      this.profile = profile;
      this.seconds = profile.preferences.powerAverageSeconds;
      this.unit = profile.preferences.speedUnit;
      if (this.desired) this.command('average', { seconds: this.seconds });
      this.corrections.clear();
      this.render();
    });
    this.profile = this.profileControls.profile;
    this.seconds = this.profile.preferences.powerAverageSeconds;
    this.unit = this.profile.preferences.speedUnit;
    this.status = document.getElementById('bike-status');
    this.cards = [];
    this.connectButton = document.getElementById('bike-connect-now');
    this.connectButton.onclick = () => this.connect();
    fetch('/api/server-addresses')
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then(({ urls }) => {
        document.getElementById('bike-browser-url').textContent = urls.length
          ? urls.join(' · ')
          : 'No LAN address found · connect the Mac to Wi-Fi';
      })
      .catch(() => {
        document.getElementById('bike-browser-url').textContent =
          'Address unavailable · check the desktop app';
      });
    const grid = document.getElementById('ride-metrics');
    const primary = node('div', null, 'primary-metrics'),
      secondary = node('div', null, 'secondary-metrics');
    grid.append(primary, secondary);
    for (const [key, label] of [
      ['cadence', 'CADENCE'],
      ['power', 'OUTPUT'],
      ['resistance', 'RESISTANCE'],
      ['speed', 'SPEED'],
      ['hr', 'HEART RATE'],
      ['distance', 'DISTANCE'],
      ['calories', 'CALORIES'],
    ]) {
      const card = node('article', null, 'ride-metric');
      card.dataset.metric = key;
      const title = node('h3', label),
        value = node('strong', '—', 'ride-metric-value');
      const unit = node('span', '', 'ride-metric-unit'),
        detail = node('p', '', 'ride-metric-detail');
      const actualRow = node('div', null, 'metric-actual-row'),
        arrow = node('span', '', 'metric-correction');
      arrow.setAttribute('role', 'img');
      arrow.hidden = true;
      actualRow.append(value, arrow);
      const targetLabel = node('p', '', 'metric-target');
      targetLabel.hidden = !(key in TARGET_FIELDS);
      card.append(title, actualRow, targetLabel, unit, detail);
      (['cadence', 'power', 'resistance'].includes(key) ? primary : secondary).append(card);
      const indicator = ['power', 'hr'].includes(key) ? new ZoneIndicator(key) : null;
      if (indicator) {
        card.classList.add('has-zone-indicator');
        card.append(indicator.root);
      }
      this.cards.push({ key, card, value, unit, detail, arrow, targetLabel, indicator });
    }
    this.events = new EventSource(`/api/bike/events?client=${encodeURIComponent(this.client)}`);
    this.events.onmessage = (event) => {
      try {
        this.snapshot = JSON.parse(event.data);
        this.receivedAt = performance.now();
        this.checkSession();
      } catch {
        return;
      }
      if (this.desired && this.snapshot.noBike && !this.noBikeOffered) {
        this.noBikeOffered = true;
        document.getElementById('bike-dialog').showModal();
      }
      if (this.snapshot.connected) document.getElementById('bike-dialog').close();
      this.render();
    };
    this.events.onerror = () => {
      this.snapshot = {
        ...this.snapshot,
        connected: false,
        status: 'Reconnecting to workout server…',
      };
      this.render();
    };
    document.getElementById('bike-dialog-close').onclick = () =>
      document.getElementById('bike-dialog').close();
    document.getElementById('bike-address-form').onsubmit = async (event) => {
      event.preventDefault();
      const ok = await this.command('address', {
        host: document.getElementById('bike-host').value.trim(),
        port: document.getElementById('bike-port').value,
      });
      if (ok) document.getElementById('bike-dialog').close();
    };
    setInterval(() => this.render(), 250);
    // Reassert the ride session quietly after server restart or a missed request.
    setInterval(() => {
      if (this.desired) this.ensureSession();
    }, 5000);
    this.render();
  }
  // Serialize commands, but collapse delayed timing work to the rider’s latest intent.
  command(action, fields = {}) {
    const body = { action, client: this.client, rideId: this.rideId, ...fields };
    const revision =
      action === 'timing'
        ? (this.timingRevision = Math.max((this.timingRevision || 0) + 1, Date.now() * 1000))
        : null;
    const job = (this.commandQueue || Promise.resolve()).then(() => {
      if (action === 'timing') {
        // A request may have queued before a pause/resume or network outage.
        // Send the latest state once, rather than replaying obsolete commands.
        if (revision !== this.timingRevision || body.rideId !== this.rideId) return true;
        Object.assign(body, {
          recording: this.recording,
          remainingSeconds: this.remainingSeconds,
          block: this.block,
          timingSequence: revision,
        });
      }
      return this.postCommand(action, body);
    });
    this.commandQueue = job.catch(() => false);
    return job;
  }
  // Bound the entire exchange so a suspended browser/network cannot freeze the queue.
  async postCommand(action, body) {
    const controller = new AbortController();
    let timer,
      timedOut = false;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(Error('Recording server request timed out.'));
      }, this.requestTimeoutMs ?? 5000);
    });
    const current = () => body.rideId === this.rideId;
    try {
      const request = (async () => {
        const response = await fetch('/api/bike/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          // Routine timing must not consume the browser's unload-request quota.
          keepalive: action === 'stop',
          signal: controller.signal,
        });
        // Drain successful responses too, releasing their network resources.
        const text = await response.text();
        return { response, data: !response.ok && text ? JSON.parse(text) : null };
      })();
      const { response, data } = await Promise.race([request, timeout]);
      if (!response.ok) {
        if (current()) {
          this.commandErrorAction = action;
          this.commandError = data?.error || 'Bike connection retrying…';
          if (data?.code === 'pause-expired') this.expirePause();
          if (data?.code === 'recording-ended' && action === 'start') {
            this.desired = false;
            this.recording = false;
            this.snapshot.recording = { ...this.snapshot.recording, error: data.error };
          }
        }
        return false;
      }
      // A successful start/average is not proof that timing reached the recorder.
      if (
        current() &&
        (!this.commandErrorAction ||
          this.commandErrorAction === action ||
          (action === 'timing' && ['start', 'connect'].includes(this.commandErrorAction)))
      ) {
        this.commandError = null;
        this.commandErrorAction = null;
      }
      return true;
    } catch {
      if (current()) {
        this.commandErrorAction = action;
        this.commandError = timedOut
          ? 'Recording server is not responding. Retrying…'
          : 'Recording command failed. Retrying…';
      }
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  async ensureSession() {
    if (this.posting || !this.desired) return;
    this.posting = true;
    const rideId = this.rideId;
    try {
      if (
        (await this.command(this.rideId ? 'start' : 'connect', {
          resumePausedRide: this.resumePausedRide === true,
          summaryProfile: this.profile,
          workoutProgram: this.workoutProgram,
          name: this.workoutName,
          description: this.workoutDescription?.slice(0, 800),
          virtualRoute: this.virtualRoute,
          routeOffsetKm: this.routeOffsetKm,
        })) &&
        this.desired &&
        this.rideId === rideId
      ) {
        await this.command('average', { seconds: this.seconds });
        if (this.desired && this.rideId === rideId)
          await this.command('timing', {
            recording: this.recording,
            remainingSeconds: this.remainingSeconds,
          });
      }
    } finally {
      this.posting = false;
      if (this.desired && this.rideId !== rideId) queueMicrotask(() => this.ensureSession());
    }
  }
  connect() {
    this.desired = true;
    this.noBikeOffered = false;
    this.snapshot.status = 'Looking for bike… Allow Local Network access on the Mac if prompted.';
    this.render();
    this.ensureSession();
  }
  expirePause() {
    this.desired = false;
    this.recording = false;
    this.resumePausedRide = false;
    this.onPauseExpired?.();
  }
  checkSession() {
    const state = this.snapshot.session;
    if (state?.rideId !== this.rideId) return;
    if (state.phase === 'recording') this.resumePausedRide = false;
    if (state.phase === 'expired' && !this.resumePausedRide) this.expirePause();
  }
  begin() {
    this.resumePausedRide = true;
    if (!this.desired || !this.rideId) {
      this.rideId ||=
        globalThis.crypto?.randomUUID?.() ||
        `ride-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      document.getElementById('ride-recording-result').dataset.rideId = this.rideId;
      this.desired = true;
      this.noBikeOffered = false;
      this.ensureSession();
    }
  }
  end(reason = 'ended') {
    this.desired = false;
    this.recording = false;
    document.getElementById('bike-dialog').close();
    const result = this.command('stop', { reason });
    this.rideId = null;
    return result;
  }
  setStep(step, index) {
    if (this.step !== step) {
      this.step = step;
      this.block = step ? { ...step, index, label: step.label.slice(0, 320) } : null;
      this.corrections.clear();
      if (this.desired)
        this.command('timing', {
          recording: this.recording,
          remainingSeconds: this.remainingSeconds,
        });
    }
  }
  setRecording(recording) {
    if (recording === this.recording) return;
    this.recording = recording;
    if (this.desired)
      this.command('timing', { recording, remainingSeconds: this.remainingSeconds }).then((ok) => {
        if (!ok && this.desired) this.ensureSession();
      });
  }
  render() {
    const now = performance.now();
    const raw = (key) => liveReading(this.snapshot, key, this.receivedAt, now);
    const speed = raw('Speed'),
      cadence = raw('Cadence'),
      power = raw('Power'),
      hr = raw('Heart rate'),
      resistance = raw('Resistance');
    const ride = this.snapshot.ride || {};
    const decimal = (value) => (Number.isFinite(value) ? value.toFixed(1) : '—');
    const stale = (reading) =>
      reading.value == null
        ? 'Waiting for bike data'
        : reading.fresh
          ? ''
          : 'Last reading · reconnecting';
    const diagnostics = this.snapshot.notificationCount;
    const synchronizing =
      this.desired && this.recording && this.snapshot.recording?.running === false;
    const syncMessage = synchronizing ? 'Resuming ride recording…' : null;
    this.status.textContent =
      (this.snapshot.recording?.error || this.commandError || syncMessage || this.snapshot.status) +
      (Number.isFinite(diagnostics) ? ` · ${diagnostics} bike updates` : '');
    document.getElementById('timer-bike-status').textContent =
      this.snapshot.hostKeepAlive?.error ||
      this.commandError ||
      syncMessage ||
      (this.snapshot.connected ? 'Bike connected' : this.snapshot.status);
    this.connectButton.disabled =
      (this.snapshot.connected && !synchronizing && !this.commandError) || this.posting;
    this.connectButton.textContent =
      synchronizing || this.commandError
        ? 'Retry recording'
        : this.snapshot.connected
          ? 'Connected'
          : this.desired
            ? 'Retry connection'
            : 'Connect now';
    const avg =
      this.snapshot.averagingSeconds === this.seconds && Number.isFinite(this.snapshot.powerAverage)
        ? this.snapshot.powerAverage
        : power.value;
    for (const { key, card, value, unit, detail, arrow, targetLabel, indicator } of this.cards) {
      const reading = { speed, cadence, power, hr, resistance }[key];
      card.dataset.stale = String(reading ? !reading.fresh : false);
      if (key === 'speed') {
        value.textContent = decimal(speedValue(speed.value, this.unit));
        unit.textContent = this.unit;
        detail.textContent = `Ride avg ${decimal(speedValue(ride.speedAverageKmh, this.unit))} ${this.unit}${stale(speed) ? ' · ' + stale(speed) : ''}`;
      } else if (key === 'cadence') {
        value.textContent = number(cadence.value);
        unit.textContent = 'RPM';
        detail.textContent = `Ride avg ${number(ride.cadenceAverageRpm)} RPM${stale(cadence) ? ' · ' + stale(cadence) : ''}`;
      } else if (key === 'resistance') {
        value.textContent = number(resistance.value);
        unit.textContent = '0–100';
        detail.textContent = stale(resistance) || 'Current';
      } else if (key === 'power') {
        value.textContent = number(avg);
        unit.textContent = this.seconds ? `W · ${this.seconds}s average` : 'W · current';
        detail.textContent = `Current ${number(power.value)} W · ${decimal(ride.energyKj)} kJ${stale(power) ? ' · ' + stale(power) : ''}`;
      } else if (key === 'hr') {
        const zone = decimalZoneAt(hr.value, this.profile);
        const zoneMode = this.profile.preferences.heartRateDisplay === 'zone';
        value.textContent = hr.value == null ? '—' : zoneMode ? zone.label : number(hr.value);
        unit.textContent = zoneMode ? 'ZONE' : 'BPM';
        detail.textContent =
          (hr.value == null ? '' : zoneMode ? `${number(hr.value)} BPM` : zone.label) +
          (stale(hr) ? ' · ' + stale(hr) : '');
      } else if (key === 'distance') {
        value.textContent = decimal(distanceValue(ride.distanceKm, this.unit));
        unit.textContent = this.unit === 'mph' ? 'miles' : 'km';
        detail.textContent = 'Ride total';
      } else if (key === 'calories') {
        value.textContent = number(ride.estimatedCaloriesKcal);
        unit.textContent = 'kcal';
        detail.textContent = 'Ride total';
      }
      if (indicator)
        indicator.render(
          this.profile,
          key === 'power' ? avg : hr.value,
          key === 'power' ? power.fresh : hr.fresh,
          programTarget(this.step, key, this.profile),
        );
      if (key in TARGET_FIELDS) {
        const target = programTarget(this.step, key, this.profile);
        const actual = key === 'power' ? avg : reading.value;
        const primary = isPrimaryTarget(this.step, key);
        const correction = targetCorrection(
          actual,
          target,
          reading.fresh && primary,
          this.corrections.get(key),
        );
        this.corrections.set(key, correction);
        card.dataset.correction = correction.level;
        const numericTarget = target
          ? target.high === Infinity
            ? `${targetNumber(target.low)}+`
            : target.low === target.high
              ? targetNumber(target.low)
              : `${targetNumber(target.low)}–${targetNumber(target.high)}`
          : null;
        const targetText =
          target && key === 'hr' && this.profile.preferences.heartRateDisplay === 'zone'
            ? zoneRangeLabel([target.low, target.high], this.profile)
            : numericTarget;
        targetLabel.textContent = target
          ? `/ ${target?.zone ? `Z${target.zone} · ` : ''}${targetText} ${primary ? 'primary' : 'reference'}`
          : key === 'power' && this.step?.powerZone != null
            ? `/ Z${this.step.powerZone} · ${this.profile.strava?.powerZones?.length ? 'zone unavailable' : 'set FTP'}`
            : key === 'hr' && this.step?.heartRateZone != null
              ? `/ Z${this.step.heartRateZone} · zone unavailable`
              : 'No target';
        card.dataset.primary = String(primary);
        const visual = valueVisual(actual, key, this.profile);
        card.style.setProperty('--metric-zone', reading.fresh ? visual.color : 'var(--muted)');
        targetLabel.style.color = targetVisual(this.step, key, this.profile).color;
        targetLabel.title = target && key === 'hr' ? `${numericTarget} BPM target` : '';
        // HR comparisons always use BPM, even when the displayed number is a zone.
        if (target && key === 'hr' && this.profile.preferences.heartRateDisplay === 'zone')
          detail.textContent += ` · target ${numericTarget} BPM`;
        arrow.hidden = correction.direction == null;
        arrow.textContent =
          correction.direction === 'increase'
            ? '↑'
            : correction.direction === 'decrease'
              ? '↓'
              : '';
        const instruction = correction.direction
          ? `${correction.level === 'large' ? 'Large' : 'Small'} correction: ${correction.direction} ${key === 'hr' ? 'heart rate / effort' : key === 'power' ? 'power' : key}`
          : '';
        arrow.setAttribute('aria-label', instruction);
        arrow.title = instruction;
        if (correction.level === 'on')
          targetLabel.title = targetLabel.title ? `${targetLabel.title} · On target` : 'On target';
      }
    }
  }
}

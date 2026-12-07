import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BikePanel } from '../public/bike-panel.js';

test('starting the timer during connection preflight immediately promotes the session', async () => {
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const actions = [];
  const panel = Object.assign(Object.create(BikePanel.prototype), {
    desired: true,
    posting: false,
    seconds: 3,
    recording: false,
    command: async (action, fields) => {
      actions.push([action, fields]);
      if (action === 'connect') await pending;
      return true;
    },
  });
  const preflight = panel.ensureSession();
  panel.rideId = 'timer-started-001';
  release();
  await preflight;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    actions.map(([action]) => action),
    ['connect', 'start', 'average', 'timing'],
  );
  assert.equal(actions.at(-1)[1].recording, false);
  assert.equal(panel.posting, false);
});

test('a finalized ride response never rotates the recording ID or creates a replacement ride', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: false,
    text: async () =>
      JSON.stringify({ code: 'recording-ended', error: 'Open the saved ride instead.' }),
  }));
  const panel = Object.assign(Object.create(BikePanel.prototype), {
    desired: true,
    recording: true,
    rideId: 'original-ride-001',
    routeOffsetKm: 0,
    routeDistanceKm: 12,
    snapshot: { recording: {} },
  });
  assert.equal(await panel.postCommand('start', { rideId: 'original-ride-001' }), false);
  assert.equal(panel.rideId, 'original-ride-001');
  assert.equal(panel.routeOffsetKm, 0);
  assert.equal(panel.desired, false);
  assert.equal(panel.recording, false);
  assert.match(panel.snapshot.recording.error, /saved ride/);
});

test('a late finalized response for an older ride does not stop a newly selected ride', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: false,
    text: async () => JSON.stringify({ code: 'recording-ended', error: 'Ended' }),
  }));
  const panel = Object.assign(Object.create(BikePanel.prototype), {
    desired: true,
    recording: true,
    rideId: 'new-ride-001',
    snapshot: {},
  });
  await panel.postCommand('start', { rideId: 'old-ride-001' });
  assert.equal(panel.desired, true);
  assert.equal(panel.recording, true);
  assert.equal(panel.rideId, 'new-ride-001');
});

test('an unresponsive request cannot block resume, and obsolete paused commands are coalesced', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', (_url, options) => {
    requests.push({ body: JSON.parse(options.body), signal: options.signal });
    // Simulate a browser request that never settles, even after abort.
    if (requests.length === 1) return new Promise(() => {});
    return Promise.resolve({ ok: true, text: async () => '{}' });
  });
  const panel = Object.assign(Object.create(BikePanel.prototype), {
    client: 'screen-test',
    rideId: 'resume-ride-001',
    desired: true,
    recording: false,
    remainingSeconds: 300,
    block: { index: 1, label: 'HR zone 2' },
    requestTimeoutMs: 10,
    snapshot: {},
  });
  const pending = panel.command('start');
  const paused = panel.command('timing', { recording: false, remainingSeconds: 0 });
  panel.recording = true;
  const resumed = panel.command('timing', { recording: true, remainingSeconds: 0 });
  assert.deepEqual(await Promise.all([pending, paused, resumed]), [false, true, true]);
  assert.deepEqual(
    requests.map((r) => r.body.action),
    ['start', 'timing'],
  );
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(requests[1].body.recording, true);
  assert.equal(requests[1].body.remainingSeconds, 300);
  assert.equal(requests[1].body.block.index, 1);
  assert.ok(Number.isSafeInteger(requests[1].body.timingSequence));
  assert.equal(panel.commandError, null);
});

test('a failed resume requests session repair instead of leaving the recorder paused', async () => {
  let repairs = 0;
  const panel = Object.assign(Object.create(BikePanel.prototype), {
    desired: true,
    recording: false,
    command: async () => false,
    ensureSession: () => repairs++,
  });
  panel.setRecording(true);
  await Promise.resolve();
  assert.equal(panel.recording, true);
  assert.equal(repairs, 1);
});

test('queued timing from an ended ride cannot affect its replacement', async () => {
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const requests = [];
  const panel = Object.assign(Object.create(BikePanel.prototype), {
    client: 'screen-test',
    rideId: 'old-ride-001',
    recording: false,
    commandQueue: pending,
    postCommand: async (action, body) => {
      requests.push(body);
      return true;
    },
  });
  const queued = panel.command('timing', { recording: false });
  panel.rideId = 'new-ride-001';
  panel.recording = true;
  release();
  await queued;
  assert.deepEqual(requests, []);
});

test('expired pause stops automatic retries while preserving the ride ID for explicit resume', () => {
  let paused = 0;
  const panel = Object.assign(Object.create(BikePanel.prototype), {
    desired: true,
    recording: true,
    rideId: 'original',
    snapshot: { session: { rideId: 'original', phase: 'expired' } },
    onPauseExpired: () => paused++,
  });
  panel.checkSession();
  assert.equal(panel.desired, false);
  assert.equal(panel.recording, false);
  assert.equal(panel.rideId, 'original');
  assert.equal(paused, 1);
  panel.resumePausedRide = true;
  panel.desired = true;
  panel.checkSession();
  assert.equal(panel.desired, true);
  panel.snapshot.session.phase = 'recording';
  panel.checkSession();
  assert.equal(panel.resumePausedRide, false);
});

test('timing failure stays visible through preflight and clears when timing recovers', async (t) => {
  let failTiming = true;
  const consumed = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { action } = JSON.parse(options.body);
    if (action === 'timing' && failTiming) throw new TypeError('Failed to fetch');
    return {
      ok: true,
      text: async () => {
        consumed.push(action);
        return '{"ok":true}';
      },
    };
  });
  const panel = Object.assign(Object.create(BikePanel.prototype), {
    client: 'screen-test',
    rideId: 'ride-test',
    recording: true,
    desired: true,
  });
  assert.equal(await panel.command('timing'), false);
  const warning = panel.commandError;
  await panel.command('start');
  await panel.command('average');
  assert.equal(panel.commandError, warning);
  failTiming = false;
  assert.equal(await panel.command('timing'), true);
  assert.equal(panel.commandError, null);
  assert.deepEqual(consumed, ['start', 'average', 'timing']);
});

test('a full low impact ride sends every HR interval without unload-request quota', async (t) => {
  const { readFileSync } = await import('node:fs');
  const { compileWorkout, positionAt } = await import('../public/workout.js');
  const workout = compileWorkout(JSON.parse(readFileSync('workouts/30-minute-low-impact.json')));
  const blocks = new Map();
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.action === 'timing') {
      assert.equal(options.keepalive, false);
      if (body.block) blocks.set(body.block.index, body.block);
    }
    return { ok: true, text: async () => '{"ok":true}' };
  });
  const panel = Object.assign(Object.create(BikePanel.prototype), {
    client: 'screen-test',
    rideId: 'ride-test',
    recording: true,
    desired: true,
    corrections: new Map(),
  });
  for (let seconds = 0; seconds < 1800; seconds += 5) {
    const { index } = positionAt(workout, seconds);
    panel.remainingSeconds = 1800 - seconds;
    panel.setStep(workout.intervals[index], index);
    await panel.ensureSession();
  }
  assert.equal(blocks.size, workout.intervals.length);
  assert.equal([...blocks.values()].filter((b) => b.heartRateZone === 3).length, 4);
  assert.equal(panel.commandError, null);
});

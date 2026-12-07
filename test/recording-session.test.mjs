import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { RecordingSession } from '../lib/recording-session.mjs';
import { HostKeepAlive } from '../lib/host-keep-alive.mjs';
test('pause budget only renews on explicit confirmation; persisted budget survives restart', () => {
  let now = 0;
  const options = { now: () => now, wallNow: () => now };
  const session = new RecordingSession(options);
  session.begin('ride');
  assert.equal(session.requiresAwake, false);
  session.setRecording(true);
  assert.equal(session.requiresAwake, true);
  session.setRecording(false);
  const pause = { ...session.pause };
  now = 20 * 60000;
  session.setRecording(false);
  assert.equal(session.status().phase, 'prompt');
  assert.equal(session.status().responseSecondsLeft, 120);
  assert.equal(session.extend('wrong'), false);
  const recovered = new RecordingSession(options);
  recovered.begin('ride', { pause });
  assert.equal(recovered.status().phase, 'prompt');
  assert.equal(session.extend(pause.pauseId), true);
  assert.equal(session.status().phase, 'paused');
  now += 22 * 60000;
  assert.equal(session.status().phase, 'expired');
  assert.equal(session.requiresAwake, false);
  session.setRecording(true);
  assert.equal(session.status().phase, 'recording');
  assert.equal(session.pause, null);
});
test('Electron assertion is held once, reacquired if lost, and released', () => {
  let active = false,
    starts = 0,
    stops = 0;
  const hold = new HostKeepAlive({
    blocker: {
      start(kind) {
        assert.equal(kind, 'prevent-app-suspension');
        active = true;
        return ++starts;
      },
      isStarted() {
        return active;
      },
      stop() {
        stops++;
        active = false;
      },
    },
  });
  hold.setRequired(true);
  hold.setRequired(true);
  assert.equal(starts, 1);
  assert.equal(hold.status().active, true);
  active = false;
  hold.setRequired(true);
  assert.equal(starts, 2);
  hold.close();
  assert.equal(stops, 1);
  assert.equal(hold.status().active, false);
});
test('Mac helper is bound to server process, retries on failure and stops on release', () => {
  let now = 0,
    launches = 0,
    child;
  const hold = new HostKeepAlive({
    platform: 'darwin',
    now: () => now,
    launch(command, args) {
      assert.equal(command, '/usr/bin/caffeinate');
      assert.deepEqual(args, ['-i', '-w', String(process.pid)]);
      launches++;
      child = new EventEmitter();
      child.kill = () => child.emit('exit', 0);
      return child;
    },
  });
  hold.setRequired(true);
  child.emit('spawn');
  assert.equal(hold.status().active, true);
  child.emit('exit', 1);
  assert.ok(hold.status().error);
  hold.setRequired(true);
  assert.equal(launches, 1);
  now = 10000;
  hold.setRequired(true);
  child.emit('spawn');
  assert.equal(launches, 2);
  hold.setRequired(false);
  assert.equal(hold.status().active, false);
});

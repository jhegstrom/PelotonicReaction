// Hold an OS sleep assertion only while a recording or its pause grace period needs it.
import { spawn } from 'node:child_process';
import { nullLogger } from './event-log.mjs';

export class HostKeepAlive {
  constructor({
    blocker = null,
    platform = process.platform,
    launch = spawn,
    logger = nullLogger,
    now = Date.now,
  } = {}) {
    this.blocker = blocker;
    this.platform = platform;
    this.launch = launch;
    this.logger = logger;
    this.now = now;
    this.required = false;
    this.active = false;
    this.error = null;
    this.retryAt = 0;
    this.token = null;
    this.child = null;
  }
  status() {
    return {
      required: this.required,
      active: this.active,
      supported: !!this.blocker || this.platform === 'darwin',
      backend: this.blocker
        ? 'electron'
        : this.platform === 'darwin'
          ? 'caffeinate'
          : 'unavailable',
      error: this.error,
    };
  }
  setRequired(required, { rideId } = {}) {
    this.required = required;
    if (!required) {
      this.release();
      return;
    }
    try {
      if (this.blocker && this.active && !this.blocker.isStarted(this.token)) this.active = false;
      if (this.active || this.child || this.now() < this.retryAt) return;
      if (this.blocker) {
        this.token = this.blocker.start('prevent-app-suspension');
        if (!this.blocker.isStarted(this.token))
          throw Error('The operating system did not accept the sleep assertion.');
        this.active = true;
        this.error = null;
        this.logger.event('INFO', 'host.keep_alive_started', { rideId, backend: 'electron' });
      } else if (this.platform === 'darwin') {
        const child = this.launch('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], {
          stdio: ['ignore', 'ignore', 'ignore'],
        });
        this.child = child;
        child.once('spawn', () => {
          if (this.child === child && this.required) {
            this.active = true;
            this.error = null;
            this.logger.event('INFO', 'host.keep_alive_started', { rideId, backend: 'caffeinate' });
          }
        });
        const failed = (error) => {
          if (this.child !== child) return;
          this.child = null;
          this.active = false;
          if (this.required)
            this.failure(
              error instanceof Error ? error : Error('Sleep-prevention helper exited.'),
              rideId,
            );
        };
        child.once('error', failed);
        child.once('exit', failed);
      } else
        throw Error(
          'Host sleep prevention requires the desktop app or the Mac command-line server.',
        );
    } catch (error) {
      this.failure(error, rideId);
    }
  }
  failure(error, rideId) {
    this.error = 'Host sleep prevention is unavailable. Keep the server computer awake.';
    this.retryAt = this.now() + 10000;
    this.logger.event('ERROR', 'host.keep_alive_failed', { rideId, error });
  }
  release() {
    const held = this.active || this.child != null || this.token != null;
    if (this.token != null) {
      try {
        this.blocker.stop(this.token);
      } catch (error) {
        this.logger.event('ERROR', 'host.keep_alive_release_failed', { error });
      }
      this.token = null;
    }
    const child = this.child;
    this.child = null;
    if (child) child.kill();
    this.active = false;
    this.error = null;
    if (held) this.logger.event('INFO', 'host.keep_alive_stopped');
  }
  close() {
    this.required = false;
    this.release();
  }
}

// Local HTTP hub for the workout UI, telemetry stream, durable recordings, and Strava uploads.
// Rider data stays outside the public directory; mutating routes validate browser origin.
import { readBuildInfo } from './lib/build-info.mjs';
import { RideSummaries } from './lib/ride-summaries.mjs';
import { EventLogger } from './lib/event-log.mjs';
import http from 'node:http';
import os from 'node:os';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { stravaEnvironment } from './lib/strava-config.mjs';
import { RideStore, validRideId } from './lib/ride-store.mjs';
import { RideUploads } from './lib/ride-uploads.mjs';
import { StravaService } from './lib/strava-service.mjs';
import { BikeService } from './lib/bike-service.mjs';
import { compileWorkout } from './public/workout.js';
import { importFitWorkout } from './lib/fit-route.mjs';
import { importXmlWorkout } from './lib/xml-route.mjs';
import { WorkoutImports } from './lib/workout-imports.mjs';
import { programKey } from './public/tag-profile.js';
const root = path.dirname(fileURLToPath(import.meta.url));
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};
export function createAppServer(
  base = root,
  {
    dataRoot = base,
    helperPath = null,
    keepAlive = null,
    workoutsRoot = path.join(base, 'workouts'),
    bike,
    logger = new EventLogger(dataRoot),
    strava = new StravaService(dataRoot, { logger }),
    rides = new RideStore(dataRoot, { logger }),
  } = {},
) {
  const buildInfo = readBuildInfo(base);
  const imports = new WorkoutImports(dataRoot, { logger });
  async function catalog() {
    const { workouts, errors } = await imports.list();
    const files = (await readdir(workoutsRoot)).filter((f) => f.endsWith('.json')).sort();
    for (const filename of files) {
      try {
        const workout = JSON.parse(await readFile(path.join(workoutsRoot, filename), 'utf8'));
        workout.tags = compileWorkout(workout).tags;
        workouts.push({ filename, workout });
      } catch (e) {
        errors.push({ filename, message: e.message });
      }
    }
    return { workouts, errors };
  }
  async function saveImport(workout) {
    if ((await catalog()).workouts.some((item) => programKey(item.workout) === programKey(workout)))
      throw Object.assign(Error('This workout is already saved in the library.'), { status: 409 });
    return imports.save(workout);
  }
  const uploads = new RideUploads(rides, strava, { logger });
  const summaries = new RideSummaries(rides, {
    assetsRoot: path.join(base, 'public', 'assets'),
    logger,
  });
  const finishRide = (ride) => {
    summaries.complete(ride);
    uploads.complete(ride);
  };
  bike ??= new BikeService(base, {
    keepAlive,
    logger,
    helperPath,
    rides,
    athleteId: () => strava.data?.athleteId || strava.data?.profile?.athleteId || null,
    onFinish: finishRide,
  });
  bike.logger = logger;
  strava.logger = logger;
  if (bike.recorder) bike.recorder.logger = logger;
  rides.logger = logger;
  if (bike.recorder) bike.recorder.onFinish = finishRide;
  const server = http.createServer(async (req, res) => {
    const started = performance.now();
    const route = req.url
      ?.split('?')[0]
      .replace(/[^a-zA-Z0-9/_.-]/g, '')
      .slice(0, 200);
    res.on('finish', () =>
      logger.event(
        res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'FULL',
        'http.request',
        {
          method: req.method,
          path: route,
          status: res.statusCode,
          durationMs: Math.round(performance.now() - started),
        },
      ),
    );
    const send = (status, text, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      res.end(req.method === 'HEAD' ? '' : text);
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      const savedWorkout = url.pathname.match(/^\/api\/workouts\/saved\/([^/]+)$/);
      if (savedWorkout) {
        if (!['PATCH', 'DELETE'].includes(req.method)) return send(405, '{}');
        if (!req.headers.origin || new URL(req.headers.origin).host !== req.headers.host)
          return send(403, '{}');
        try {
          if (req.method === 'DELETE')
            return send(200, JSON.stringify(await imports.mutate(savedWorkout[1])));
          if (!req.headers['content-type']?.startsWith('application/json')) return send(415, '{}');
          let text = '';
          for await (const chunk of req) {
            text += chunk;
            if (text.length > 2048) return send(413, '{}');
          }
          let body;
          try {
            body = JSON.parse(text);
          } catch {
            return send(400, '{}');
          }
          if (typeof body?.name !== 'string')
            return send(400, JSON.stringify({ error: 'Enter a workout name.' }));
          return send(200, JSON.stringify(await imports.mutate(savedWorkout[1], body.name)));
        } catch (error) {
          return send(
            error.status || 500,
            JSON.stringify({
              error: error.status
                ? error.message
                : 'Could not change the saved workout. Check disk permissions.',
            }),
          );
        }
      }
      if (url.pathname === '/api/workouts/import-json') {
        if (req.method !== 'POST') return send(405, '{}');
        if (!req.headers.origin || new URL(req.headers.origin).host !== req.headers.host)
          return send(403, '{}');
        if (req.headers['content-type']?.split(';')[0] !== 'application/json')
          return send(415, '{}');
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 2 * 1024 * 1024)
            return send(413, JSON.stringify({ error: 'Choose a JSON file smaller than 2 MB.' }));
          chunks.push(chunk);
        }
        try {
          const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          compileWorkout(input);
          // User tags stay in the local rider profile; JSON imports cannot create admin tags.
          const workout = { ...input, tags: [] };
          delete workout.userTags;
          return send(201, JSON.stringify(await saveImport(workout)));
        } catch (error) {
          return send(error.status || 400, JSON.stringify({ error: error.message }));
        }
      }
      if (['/api/workouts/import-fit', '/api/workouts/import-route'].includes(url.pathname)) {
        if (req.method !== 'POST') return send(405, '{}');
        if (!req.headers.origin || new URL(req.headers.origin).host !== req.headers.host)
          return send(403, '{}');
        if (req.headers['content-type']?.split(';')[0] !== 'application/octet-stream')
          return send(415, JSON.stringify({ error: 'Choose a FIT, GPX or TCX route file.' }));
        const limit = 10 * 1024 * 1024;
        if (Number(req.headers['content-length']) > limit) {
          req.resume();
          return send(413, JSON.stringify({ error: 'Choose a route file no larger than 10 MB.' }));
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > limit)
            return send(
              413,
              JSON.stringify({ error: 'Choose a route file no larger than 10 MB.' }),
            );
          chunks.push(chunk);
        }
        try {
          // Decode locally, then save only the resulting workout in the user's data directory.
          const filename = url.searchParams.get('name')?.slice(0, 160);
          const importer =
            /\.(gpx|tcx)$/i.test(filename || '') && url.pathname.endsWith('import-route')
              ? importXmlWorkout
              : importFitWorkout;
          const workout = importer(Buffer.concat(chunks), filename);
          return send(200, JSON.stringify(await saveImport(workout)));
        } catch (error) {
          return send(error.status || 400, JSON.stringify({ error: error.message }));
        }
      }
      if (url.pathname === '/api/rides' && req.method === 'GET')
        return send(200, JSON.stringify({ rides: rides.list() }));
      const rideRoute = url.pathname.match(
        /^\/api\/rides\/([a-zA-Z0-9-]{8,80})\/(fit|upload|summary|summary\.png)$/,
      );
      if (rideRoute) {
        const [, id, action] = rideRoute;
        try {
          if (action === 'summary.png' && ['GET', 'HEAD'].includes(req.method)) {
            const image = await summaries.png(id, { power: url.searchParams.get('power') === '1' });
            if (url.searchParams.get('download') === '1')
              res.setHeader(
                'Content-Disposition',
                `attachment; filename="pelotonic-${id}-summary${url.searchParams.get('power') === '1' ? '-power' : ''}.png"`,
              );
            return send(200, image, 'image/png');
          }
          if (action === 'summary' && req.method === 'GET') {
            const ride = rides.get(id);
            if (ride.state === 'recording')
              return send(409, JSON.stringify({ error: 'Finish the ride first.' }));
            return send(200, JSON.stringify({ ride, entries: rides.entries(id) }));
          }
          if (action === 'fit' && ['GET', 'HEAD'].includes(req.method)) {
            res.setHeader('Content-Disposition', `attachment; filename="pelotonic-${id}.fit"`);
            return send(200, rides.fit(id), 'application/octet-stream');
          }
          if (action === 'upload' && req.method === 'POST') {
            if (!req.headers.origin || new URL(req.headers.origin).host !== req.headers.host)
              return send(403, '{}');
            if (!req.headers['content-type']?.startsWith('application/json'))
              return send(415, '{}');
            let body = '';
            for await (const chunk of req) {
              body += chunk;
              if (body.length > 2048) return send(413, '{}');
            }
            let input;
            try {
              input = JSON.parse(body);
            } catch {
              return send(400, '{}');
            }
            const ride = rides.get(id);
            if (ride.upload?.state === 'uncertain' && input?.confirmRetry !== true)
              return send(
                409,
                JSON.stringify({
                  error: 'Check Strava before retrying this upload.',
                  uncertain: true,
                }),
              );
            uploads.queue(ride, true);
            return send(202, JSON.stringify({ ride }));
          }
          return send(405, '{}');
        } catch (error) {
          if (!error.status || error.status >= 500)
            logger.event('ERROR', 'ride.request_failed', { rideId: id, action, error });
          return send(
            error.status || 500,
            JSON.stringify({
              error: error.status ? error.message : 'Unable to load the saved ride.',
            }),
          );
        }
      }
      if (url.pathname.startsWith('/api/strava/')) {
        if (url.pathname === '/api/strava/callback' && req.method === 'GET') {
          const binding = req.headers.cookie
            ?.split(';')
            .map((x) => x.trim())
            .find((x) => x.startsWith('pr-strava='))
            ?.slice(10);
          let result = 'connected';
          try {
            await strava.callback(url.searchParams, binding);
          } catch {
            result = 'failed';
          }
          res.writeHead(303, {
            Location: '/?strava=' + result,
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'Set-Cookie':
              'pr-strava=; HttpOnly; SameSite=Lax; Path=/api/strava/callback; Max-Age=0',
          });
          return res.end();
        }
        if (url.pathname === '/api/strava/profile' && req.method === 'GET')
          return send(200, JSON.stringify(await strava.status()));
        if (req.method !== 'POST') return send(405, '{}');
        if (!req.headers.origin || new URL(req.headers.origin).host !== req.headers.host)
          return send(403, '{}');
        if (!req.headers['content-type']?.startsWith('application/json')) return send(415, '{}');
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 2048) return send(413, '{}');
        }
        let input;
        try {
          input = JSON.parse(body);
        } catch {
          return send(400, '{}');
        }
        try {
          if (url.pathname === '/api/strava/connect') {
            const result = strava.begin(req.headers.origin);
            res.setHeader(
              'Set-Cookie',
              `pr-strava=${result.binding}; HttpOnly; SameSite=Lax; Path=/api/strava/callback; Max-Age=600${req.headers.origin.startsWith('https:') ? '; Secure' : ''}`,
            );
            return send(200, JSON.stringify({ url: result.url }));
          }
          if (url.pathname === '/api/strava/refresh')
            return send(200, JSON.stringify(await strava.refresh(input?.force === true)));
          if (url.pathname === '/api/strava/disconnect')
            return send(200, JSON.stringify(await strava.disconnect()));
          return send(404, '{}');
        } catch (error) {
          return send(400, JSON.stringify({ error: error.message }));
        }
      }
      if (url.pathname === '/api/bike/events' && req.method === 'GET') {
        const client = url.searchParams.get('client');
        if (!client || !/^[a-zA-Z0-9-]{8,80}$/.test(client)) return send(400, '{}');
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'X-Accel-Buffering': 'no',
        });
        const unsubscribe = bike.subscribe((value) =>
          res.write(`data: ${JSON.stringify(value)}\n\n`),
        );
        bike.touch(client);
        logger.event('DEBUG', 'browser.connected', { clientId: client });
        const heartbeat = setInterval(() => {
          bike.touch(client);
          res.write(': heartbeat\n\n');
        }, 15000);
        res.on('close', () => {
          clearInterval(heartbeat);
          unsubscribe();
          logger.event('DEBUG', 'browser.disconnected', { clientId: client });
        });
        return;
      }
      if (url.pathname === '/api/bike/session' && req.method === 'POST') {
        // Browser commands must come from this origin; catalog and files remain read-only.
        if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)
          return send(403, '{}');
        if (!req.headers['content-type']?.startsWith('application/json')) return send(415, '{}');
        let text = '';
        for await (const chunk of req) {
          text += chunk;
          if (text.length > 4 * 1024 * 1024) return send(413, '{}');
        }
        let body;
        try {
          body = JSON.parse(text);
        } catch {
          return send(400, '{}');
        }
        if (!body || typeof body.client !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(body.client))
          return send(400, '{}');
        try {
          if (body.rideId != null && !validRideId(body.rideId)) return send(400, '{}');
          if (body.action === 'connect') await bike.connect(body.client);
          else if (body.action === 'start') await bike.start(body.client, body);
          else if (body.action === 'stop') bike.stop(body.client, body);
          else if (['average', 'address', 'timing', 'extend-pause'].includes(body.action))
            bike.configure(body.client, body);
          else return send(400, '{}');
          return send(200, JSON.stringify({ ok: true }));
        } catch (error) {
          logger.event(
            error.status && error.status < 500 ? 'WARN' : 'ERROR',
            'bike.command_failed',
            { action: body.action, rideId: body.rideId, error },
          );
          return send(
            error.status || 500,
            JSON.stringify({ error: error.message, code: error.code }),
          );
        }
      }
      if (!['GET', 'HEAD'].includes(req.method))
        return send(405, JSON.stringify({ error: 'Read-only server.' }));
      if (url.pathname === '/api/version') return send(200, JSON.stringify(buildInfo));
      if (url.pathname === '/api/server-addresses') {
        const address = server.address();
        const urls =
          typeof address === 'object' && address
            ? [
                ...new Set(
                  Object.values(os.networkInterfaces())
                    .flat()
                    .filter((i) => i?.family === 'IPv4' && !i.internal)
                    .map((i) => `http://${i.address}:${address.port}`),
                ),
              ]
            : [];
        return send(200, JSON.stringify({ urls }));
      }
      if (url.pathname === '/api/workouts') {
        return send(200, JSON.stringify(await catalog()));
      }
      const pathname = decodeURIComponent(url.pathname);
      if (pathname.includes('\0') || pathname.includes('\\')) return send(400, '{}');
      const publicRoot = path.resolve(base, 'public');
      const target = path.resolve(publicRoot, '.' + (pathname === '/' ? '/index.html' : pathname));
      if (!target.startsWith(publicRoot + path.sep)) return send(403, '{}');
      try {
        return send(
          200,
          await readFile(target),
          mime[path.extname(target)] || 'application/octet-stream',
        );
      } catch (e) {
        if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes(e.code))
          return send(404, JSON.stringify({ error: 'Not found.' }));
        throw e;
      }
    } catch (error) {
      logger.event('ERROR', 'server.request_failed', { method: req.method, path: route, error });
      return send(500, JSON.stringify({ error: 'Unable to load this request.' }));
    }
  });
  server.logger = logger;
  server.summaries = summaries;
  summaries.recover();
  server.on('listening', () =>
    logger.event('INFO', 'server.started', {
      address: server.address(),
      logFile: logger.file,
      buildInfo,
    }),
  );
  server.on('error', (error) => logger.event('ERROR', 'server.error', { error }));
  server.on('close', () => {
    bike.close();
    uploads.close();
    logger.event('INFO', 'server.stopped');
  });
  return server;
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const value = (flag, fallback) => {
    const i = process.argv.indexOf(flag);
    return i === -1 ? fallback : process.argv[i + 1];
  };
  const port = Number(value('--port', process.env.PORT || 8080));
  const host = value('--host', '127.0.0.1');
  const logger = new EventLogger(root);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    logger.event('ERROR', 'server.startup_failed', { message: 'Invalid server port.' });
    console.error('Choose a port from 1 to 65535.');
    process.exit(1);
  }
  const strava = new StravaService(root, {
    logger,
    env: { ...(await stravaEnvironment(root)), PORT: String(port) },
  });
  const server = createAppServer(root, { strava, logger });
  void strava.refresh();
  server.on('error', (e) => {
    console.error(`Cannot start server: ${e.message}`);
    process.exitCode = 1;
  });
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => {
      logger.event('INFO', 'server.shutdown_requested', { signal });
      server.closeAllConnections();
      server.close();
    });
  server.listen(port, host, () =>
    console.log(
      `PelotonicReaction: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}\n${host === '0.0.0.0' ? 'LAN sharing enabled. Open this computer’s LAN IP and port on another device.' : 'Local access. Use --host 0.0.0.0 to allow other devices on your network.'}`,
    ),
  );
}

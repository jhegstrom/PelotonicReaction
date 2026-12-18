import test from 'node:test';
import assert from 'node:assert/strict';
import { importXmlWorkout } from '../lib/xml-route.mjs';
import { compileWorkout } from '../public/workout.js';

const positions = Array.from({ length: 21 }, (_, i) => ({
  lat: 40 + i * 0.001,
  lon: -120,
  h: 100 + i * 2,
}));
const gpxPoints = positions
  .map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}"><ele>${p.h}</ele></trkpt>`)
  .join('');
const gpx = `<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Hill &amp; Valley</name><trkseg>${gpxPoints}</trkseg></trk></gpx>`;
const tcxPoints = positions
  .map(
    (p) =>
      `<t:Trackpoint><t:Position><t:LatitudeDegrees>${p.lat}</t:LatitudeDegrees><t:LongitudeDegrees>${p.lon}</t:LongitudeDegrees></t:Position><t:AltitudeMeters>${p.h}</t:AltitudeMeters></t:Trackpoint>`,
  )
  .join('');
const tcx = `<t:TrainingCenterDatabase xmlns:t="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><t:Courses><t:Course><t:Name>Hill</t:Name><t:Track>${tcxPoints}</t:Track></t:Course></t:Courses></t:TrainingCenterDatabase>`;
for (const [format, xml] of [
  ['gpx', gpx],
  ['tcx', tcx],
]) {
  test(`${format} converts GPS and elevation into a persistent distance ride`, () => {
    const bytes = Buffer.from(xml);
    const w = importXmlWorkout(bytes, `test.${format.toUpperCase()}`);
    compileWorkout(w);
    assert.equal(w.completionMetric, 'distance');
    assert.ok(w.tags.includes('Spinulator'));
    assert.equal(w.route.points.length, 21);
    assert.ok(Math.abs(w.route.points[0].lat - 40) < 1e-8);
    assert.equal(w.route.points.at(-1).altitude, 140);
    assert.ok(Math.abs(w.route.points.at(-1).distance - 2223.9) < 1);
    assert.equal(w.id, importXmlWorkout(bytes, `renamed.${format}`).id);
    assert.equal(w.source.type, `local-${format}-terrain`);
  });
}
test('GPX route points and TCX activity laps are accepted', () => {
  const route = gpx
    .replaceAll('trkseg', 'rte')
    .replaceAll('trkpt', 'rtept')
    .replace('<trk><name>Hill &amp; Valley</name>', '')
    .replace('</trk>', '');
  assert.equal(importXmlWorkout(Buffer.from(route), 'route.gpx').route.points.length, 21);
  const activity = tcx
    .replaceAll('Courses', 'Activities')
    .replaceAll('Course', 'Activity')
    .replace('<t:Track>', '<t:Lap><t:Track>')
    .replace('</t:Track>', '</t:Track></t:Lap>');
  assert.equal(importXmlWorkout(Buffer.from(activity), 'ride.tcx').route.points.length, 21);
});
test('rejects malformed XML, entities, missing elevation, invalid coordinates, short and disconnected tracks', () => {
  for (const xml of [
    'broken',
    '<gpx><trk></gpx>',
    '<!DOCTYPE gpx><gpx/>',
    gpx.replace('<ele>100</ele>', ''),
    gpx.replace('lat="40"', 'lat="91"'),
    gpx.replace(gpxPoints, gpxPoints.slice(0, gpxPoints.indexOf('</trkpt>') + 8)),
    gpx.replace('</trk>', `<trkseg>${gpxPoints}</trkseg></trk>`),
  ]) {
    assert.throws(() => importXmlWorkout(Buffer.from(xml), 'bad.gpx'));
  }
  assert.equal(importXmlWorkout(Buffer.from(gpx), 'ride.gpx').name, 'Hill & Valley');
});

test('route endpoint saves XML rides, detects duplicates, and keeps them after restart', async (t) => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { once } = await import('node:events');
  const { createAppServer } = await import('../server.mjs');
  const dataRoot = await mkdtemp(join(tmpdir(), 'pr-xml-import-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const start = async () => {
    const server = createAppServer(undefined, {
      dataRoot,
      bike: { close() {} },
      strava: {},
      rides: { rides: new Map(), list: () => [] },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    return { server, base: `http://127.0.0.1:${server.address().port}` };
  };
  let { server, base } = await start();
  for (const [format, body] of [
    ['gpx', gpx],
    ['tcx', tcx],
  ]) {
    const url = `${base}/api/workouts/import-route?name=ride.${format}`;
    const options = {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/octet-stream' },
      body,
    };
    const response = await fetch(url, options);
    assert.equal(response.status, 200);
    const saved = await response.json();
    assert.ok(saved.filename);
    assert.equal(saved.workout.source.type, `local-${format}-terrain`);
    assert.equal((await fetch(url, options)).status, 409);
    assert.equal((await fetch(url, { ...options, body: 'bad' })).status, 400);
    assert.equal(
      (
        await fetch(url, {
          ...options,
          headers: { ...options.headers, Origin: 'https://other.example' },
        })
      ).status,
      403,
    );
  }
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  ({ base } = await start());
  const catalog = await (await fetch(`${base}/api/workouts`)).json();
  for (const format of ['gpx', 'tcx'])
    assert.ok(
      catalog.workouts.some((item) => item.workout.source?.type === `local-${format}-terrain`),
    );
});

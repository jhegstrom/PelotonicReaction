// Normalize GPX tracks/routes and TCX tracks into the same terrain ride used by FIT.
import { createHash } from 'node:crypto';
import { DOMParser } from '@xmldom/xmldom';
import { terrainWorkout } from './fit-route.mjs';

const children = (node, name) =>
  Array.from(node?.childNodes || []).filter((n) => n.nodeType === 1 && n.localName === name);
const child = (node, name) => children(node, name)[0];
const value = (node, name) => child(node, name)?.textContent.trim();
const number = (text) => (text == null || text.trim() === '' ? NaN : Number(text));
function separation(a, b) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function importXmlWorkout(bytes, filename) {
  const format = filename?.match(/\.(gpx|tcx)$/i)?.[1].toLowerCase();
  if (!format) throw Error('Choose a GPX or TCX route file.');
  const xml = bytes.toString('utf8');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml))
    throw Error('XML document types and entities are not supported.');
  const invalid = () => {
    throw Error('This is not a valid GPX or TCX XML file.');
  };
  const doc = new DOMParser({
    errorHandler: { warning: invalid, error: invalid, fatalError: invalid },
  }).parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  if (root?.localName !== (format === 'gpx' ? 'gpx' : 'TrainingCenterDatabase')) invalid();
  let tracks, name;
  if (format === 'gpx') {
    const routes = children(root, 'rte');
    const groups = children(root, 'trk');
    tracks = groups.flatMap((g) => children(g, 'trkseg').map((s) => children(s, 'trkpt')));
    if (!tracks.length) tracks = routes.map((r) => children(r, 'rtept'));
    name = value(groups[0] || routes[0], 'name');
  } else {
    const courses = children(child(root, 'Courses'), 'Course');
    const activities = children(child(root, 'Activities'), 'Activity');
    tracks = courses.length
      ? courses.flatMap((c) => children(c, 'Track').map((s) => children(s, 'Trackpoint')))
      : activities.flatMap((a) =>
          children(a, 'Lap').flatMap((l) =>
            children(l, 'Track').map((s) => children(s, 'Trackpoint')),
          ),
        );
    name = value(courses[0], 'Name');
  }
  // Disconnected tracks cannot describe one continuous ride without inventing a connector.
  tracks = tracks.filter((t) => t.length);
  if (tracks.length !== 1)
    throw Error(
      'Choose a file with one continuous track or route. Export separate tracks individually.',
    );
  if (tracks[0].length > 20000)
    throw Error('Routes support up to 20000 points. Simplify the route before importing.');
  let previous,
    distance = 0;
  const records = tracks[0].map((point) => {
    const position = child(point, 'Position');
    const lat = number(
      format === 'gpx' ? point.getAttribute('lat') : value(position, 'LatitudeDegrees'),
    );
    const lon = number(
      format === 'gpx' ? point.getAttribute('lon') : value(position, 'LongitudeDegrees'),
    );
    const altitude = number(value(point, format === 'gpx' ? 'ele' : 'AltitudeMeters'));
    if (
      !Number.isFinite(lat) ||
      Math.abs(lat) > 90 ||
      !Number.isFinite(lon) ||
      Math.abs(lon) > 180 ||
      !Number.isFinite(altitude) ||
      Math.abs(altitude) > 12000
    )
      throw Error('Every route point needs valid GPS coordinates and elevation in metres.');
    const current = { lat, lon };
    if (previous) distance += separation(previous, current);
    previous = current;
    return {
      distance,
      altitude,
      positionLat: (lat * 2147483648) / 180,
      positionLong: (lon * 2147483648) / 180,
    };
  });
  const workout = terrainWorkout(records, {
    name: (name || filename.replace(/\.(gpx|tcx)$/i, '').replace(/[_-]+/g, ' ')).slice(0, 150),
  });
  workout.source.type = `local-${format}-terrain`;
  workout.id = `${format}-route-${createHash('sha256').update(bytes).digest('hex').slice(0, 24)}`;
  return workout;
}

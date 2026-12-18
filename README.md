# PelotonicReaction

A local cycling workout player for the view from your bike: large countdown, cadence, resistance and estimated watts; a preview of the next block; and an easy-to-follow workout profile.

## Desktop installers

The desktop packaging branch adds a bundled launcher and native `.pkg` (Mac), `.msi` (Windows), and `.deb`/`.rpm` (Linux) build targets. Mac includes the precompiled Grupetto helper. See [packaging and installation](packaging/README.md) for building, persistent-data migration, signing, and platform limitations.

## Run from source on Windows, macOS or Linux

Install **Node.js 18 or newer** (a current LTS release is recommended). Run `npm install` once to install Garmin’s official FIT SDK for activity files. Live Grupetto telemetry currently requires a Mac host with Xcode or Swift command-line tools installed; the Peloton browser only needs access to that Mac on the LAN.

From the repository folder:

```sh
npm install
npm start
```

Open **http://localhost:8080** in a modern browser. Keep that terminal open while using the app. Stop it with Ctrl+C.

To use another port:

```sh
npm start -- --port 8090
```

To serve a tablet or another computer on the same private network:

```sh
npm start -- --host 0.0.0.0
```

On the other device, open `http://YOUR-COMPUTER-LAN-IP:8080`. Allow the server through your firewall on your private network if prompted. The workout catalog is read-only. The server also exposes live bike session controls and telemetry without a login; only share it on a trusted network. Do not expose it to the public internet. LAN clients share the catalog, while each browser runs its own timer. One browser screen at a time owns the shared live bike connection.

## Ride

1. Open a workout to inspect the targets and schedule.
2. Try **One-minute sound check** first; enable **Sound cues** and optionally **Spoken cues**.
3. Press **Start workout**. A 10-second countdown gives you time to get ready before the first block begins. You can pause and resume the countdown; it does not count toward ride time. A short tone sounds at 3, 2 and 1 seconds remaining and a longer tone marks each new block.
4. Pause/resume any time. Previous, next and schedule/profile clicks let you move between blocks. A running ride pauses for confirmation before jumping.
5. On landscape screens at least 1100 × 560 browser pixels, timers, live metrics and program blocks sit side by side. Narrower landscape tablets keep timers and live metrics side by side with program blocks below. The timer dashboard reserves the bottom 10% of the viewport for the Grupetto overlay. The block list follows the current interval automatically; you can also scroll that list independently to inspect other blocks. Smaller screens retain the stacked layout. Fullscreen enlarges the display. `Space` starts/pauses when the page has focus; arrow keys change blocks; `F` toggles fullscreen. Focused buttons keep their normal Space behavior.

The clock uses elapsed wall time, so delayed browser callbacks don't stretch an interval. If a tab was suspended, it catches up to the current block without replaying all missed cues. Keep the browser visible for dependable audio; browsers and operating systems can silence background tabs or sleeping devices. Speech depends on browser/device voice availability. The app requests a screen wake lock where supported (usually localhost or HTTPS); for plain HTTP over a LAN, disable automatic device sleep manually if needed.

## Portable rider profile and heart-rate zones

**Rider · Profile** opens the profile editor only from the workout-selection home screen, outside the timer. The initial profile uses age 64 and the requested estimate `220 − 64 = 156 BPM`. Five zones use 50–60%, 60–70%, 70–80%, 80–90% and 90–100% of that estimate. Integer lower boundaries are rounded up; each upper boundary is one BPM below the next zone, so zones do not overlap:

| Zone           | Initial range |
| -------------- | ------------- |
| 1 · Very light | 78–93 BPM     |
| 2 · Light      | 94–109 BPM    |
| 3 · Moderate   | 110–124 BPM   |
| 4 · Hard       | 125–140 BPM   |
| 5 · Maximum    | 141–156 BPM   |

The HR card displays both BPM and profile zone together, without a selector. The saved profile preference determines which reading is larger. Readings outside the configured range show **Below Z1** or **Above Z5**, rather than being clamped to a zone. Missing telemetry displays a dash; stale readings remain visible, marked as last readings.

The versioned JSON profile is saved under `pelotonic-reaction-rider-profile-v1` in this browser’s localStorage. It includes a stable profile ID, name, age, max-HR method/value, explicit zone boundaries, and preferences for HR display, speed units and power averaging. Initial data is also available in `public/rider-profile.default.json`. **Export saved profile** downloads a portable JSON copy; **Import JSON** loads a draft for review, and Save applies it. Cancel discards drafts. Local fallbacks and app preferences remain browser-specific. Connected Strava fields are shared by the Mac server across browsers. Exports include the imported athlete snapshot, never OAuth credentials; importing a snapshot does not authorize Strava and the current server connection remains authoritative. Export before clearing browser storage or moving devices.

To change age, use **Recalculate from 220 − age** before saving. Entering a different maximum regenerates the five percentage zones and marks the maximum as manual. Custom contiguous boundaries can be edited in exported JSON and imported; malformed or incompatible profiles are rejected. The file format can support a richer profile editor without changing workout files.

These are initial age-based estimates, not measured physiological thresholds. References: [American Heart Association maximum-HR estimate](https://www.heart.org/en/healthy-living/exercise-and-physical-activity/fitness-basics/target-heart-rates/), [Polar five-zone percentage model](https://www.polar.com/en/guide/heart-rate-zones/).

## Strava rider profile

1. Register an application at [Strava API settings](https://www.strava.com/settings/api). Set **Authorization Callback Domain** to `localhost`.
2. Copy `.env.example` to `.env` in this repository. Set `STRAVA_CLIENT_ID` and `STRAVA_CLIENT_SECRET` from that application. Values are literal; optional surrounding quotes are supported. Environment variables override the file. Keep this file private.
3. Restart with `npm start` (or your normal LAN command). On the **Mac**, open `http://localhost:8080`, then **Rider · Profile → Connect with Strava**. Allow the requested profile access. If you use `--port`, the default callback automatically uses that port.
4. The bike browser uses the same server connection. It does not need a separate Strava login. **Refresh from Strava** is available on the home profile screen; the app also refreshes on server startup and when a browser starts. Refresh requests within one minute are coalesced unless explicitly requested. There are no Strava prompts during riding.

The read-only import includes name, FTP when supplied, measurement units, HR zones, power zones, weight, sex and bike names/IDs. Strava zones take precedence over estimated HR and FTP-derived power zones, including custom boundaries and open-ended top zones. Shared Strava boundaries are displayed as contiguous integer ranges. No FTP is inferred from zones. Missing FTP/name/units retain editable local fallbacks; missing HR zones retain the local age/max-HR setup. Age and an explicit maximum HR are not exposed by these endpoints. Local smoothing remains editable. Edit imported values in Strava, then refresh here. [Strava API reference](https://developers.strava.com/docs/reference/).

The app requests `read,profile:read_all,activity:write`. Existing connections must use **Reconnect with Strava** once and allow activity uploads. Declining upload access still permits profile synchronization, but saved rides remain queued. Profiles are never edited through the API. Access tokens refresh automatically and rotated refresh tokens are saved on the Mac in `.data/strava.json` (directory mode 0700, file mode 0600). `.env` and `.data/` are Git-ignored and cannot be served by the web server. The portable profile export never includes tokens. These are protected local files, not encrypted Keychain storage. The server is a **single-rider, trusted-LAN app**; connected athlete details are visible to devices using that server.

Cached profile data remains available if Strava or the network is unavailable. A failed zones fetch retains the same athlete's previous zones with a separate timestamp. Revoked authorization requires reconnecting from the home profile screen. **Disconnect** revokes access when possible and clears the server connection/cache; if offline, also revoke the app at [Strava My Apps](https://www.strava.com/settings/apps). Each browser gets server-side changes when next refreshed or reopened.

For a deliberate LAN callback, set `STRAVA_REDIRECT_URI=http://MAC-LAN-HOST:8080/api/strava/callback` and register that hostname/IP as Strava's callback domain. Initiate OAuth from that exact origin so the browser cookie and callback match. With the default localhost callback, connect on the Mac; `localhost` on the bike refers to the bike itself. [Strava OAuth documentation](https://developers.strava.com/docs/authentication/).

## Live Grupetto metrics (Mac host)

Enable Grupetto’s Wi-Fi/DirCon broadcast on the bike. Start the server on the Mac with `npm start -- --host 0.0.0.0`, then open its LAN address on the Peloton browser. The browser does not pair over Bluetooth or require HTTPS for telemetry; the Mac performs Bonjour discovery and DirCon communication.

For the first run, prepare the native helper before riding:

```sh
npm run prepare:bike
```

The server also builds the helper automatically on the first ride. The helper uses the standalone harness’s tested native connection code in headless mode, including discovery, automatic re-subscription, silent retries, and idle-metric tolerance. macOS may request initial Local Network access. Stop the standalone harness while testing the main app so there is only one intended recorder/client.

Pressing Start initiates the bike connection during the 10-second preparation countdown. Pausing keeps it connected. Completion, returning to Workouts, or confirming Restart disconnects it; the next Start connects again. The workout timer continues if telemetry is unavailable, and last readings become muted and labeled as stale after five seconds without data. A connection sheet appears only if initial discovery finds no bike; recovery never displays it. The server silently retries a failed native helper as well as relying on its internal network recovery. The session remains reserved through browser/network interruptions; active recordings survive missing browser heartbeats. Unused preflight connections expire after 90 seconds.

**Ride data** places **Cadence → Output → Resistance** across the main row, with speed, HR, distance and calories below:

- Speed, with the average over the active workout; speed units come from Rider Profile.
- Current cadence, with the active-workout average, and current resistance on the 0–100 scale.
- Display watts (3-second average by default), current raw watts, and accumulated mechanical work in kJ.
- HR in BPM or profile zone, with the alternate reading underneath.
- Distance, calculated by integrating raw bike speed; it uses km or miles to match speed units.
- Estimated calories, calculated as mechanical work in kJ / (4.184 × 0.24), assuming 24% gross efficiency. These are estimates, not a separate measured calorie stream. [Power-to-calorie method](https://www.trainerroad.com/blog/calories-and-power/).

The server accumulates averages and totals from unsmoothed measurements and elapsed time, not packet counts. The preparation countdown and timer pauses are excluded. Cadence/speed zeros count when measured. Data gaps longer than five seconds are excluded, rather than silently filled with zeros or stale values. Whole-workout averages therefore cover available active-time data; they may have incomplete coverage after a long outage. Totals survive browser refreshes and native helper reconnections, remain visible at completion, and reset on a new ride. Restarting the Node server resets live totals; the recording journal recovers the prior ride as an interrupted FIT file. See recording below.

Metric freshness is evaluated on the Mac and advanced on the browser’s monotonic clock. A different clock setting on the Peloton cannot hide fresh readings. Received update counts appear beside connection status when supplied by the helper. A lost signal leaves last readings visible in muted text while automatic recovery continues. The timer cards still show planned program targets; the live panel does not display target gauges.

HR, cadence, resistance and watts show actual/target readings for the current program block. The arrows indicate a requested correction: ↑ increase, ↓ decrease. Green means on target (within ±5% of a scalar target), amber means a small correction (5–10%), and coral means a large correction (over 10%). Large arrows are physically bigger. A one-percentage-point hysteresis margin on entering a new correction level reduces boundary flicker; arrows always clear within ±5%. Changing blocks resets this display state immediately.

Explicit `targetRanges` override scalar targets: the supplied range itself is on target, with deviation measured from its nearest boundary. Zero targets are handled without division by zero. Missing targets show **No target**; missing or stale readings never generate arrows. Correction colors and arrows only apply to explicitly primary targets (see below). Power comparisons use the displayed rolling average; other comparisons use current readings. HR comparisons always use BPM, even if the main reading is a profile zone. Speed, distance and calorie fields have no instantaneous targets in the current program schema.

Existing workout files are unchanged. Optional `heartRate` and `targetRanges` JSON fields can supply HR and explicit range targets for future programs.

At 1100px and wider, the landscape dashboard shows timers, live metrics and route in three columns. Narrower landscape tablets keep timers and live data side by side, with the route below. Phone-sized layouts stack. The bottom overlay space remains reserved.

For a clearly labeled synthetic layout preview without bike hardware, run `node scripts/preview-bike.mjs` and open `http://localhost:8094`. Its data is test-only and never connects to the native helper. Start a sample workout to display simulated readings.

Progress is saved in the current browser. Reopening offers to restore it **paused**, at the last saved position. No server account or cloud service is involved. Your bike's resistance remains manually controlled. The timer cards show planned targets; **Ride data** shows live telemetry when connected. Power targets from the spreadsheet remain estimates.

## Recording, FIT files and Strava uploads

Recording starts automatically **after the preparation countdown**. The Mac samples current unsmoothed bike metrics once per second, independently of browser rendering. Display power averaging never changes the recording. FIT files contain timestamped raw watts, cadence, HR, resistance and speed in SI units, integrated distance/work/calories, timer pause/resume events, and lap/session/activity summaries. Ordinary workouts are indoor cycling activities without GPS. Spinulator workouts with GPS geometry include a virtual track and route elevation interpolated from actual active bike distance, with current recording timestamps. Only the traveled portion is recorded; preview and flyover camera movement never enter the track. The FIT session is marked virtualActivity and the description identifies the simulated route. Strava may not display every recorded FIT field (notably resistance), and may calculate its own statistics.

Pauses are excluded from timer time and distance/energy integration; elapsed time retains pauses. Unknown or stale sensor readings are omitted rather than turned into zeros. Reconnection resumes the same recording. The server also uses the last known remaining workout time to end a recording if the browser misses the finish transition. Selecting **← Workouts** or confirming **Restart** saves an early-ended recording. A countdown cancelled before actual ride time creates no file.

At completion the FIT file is saved in `.data/rides/` and appears in the completion view and **Recorded rides** on the home screen. **Download FIT** downloads a copy from any device using this Mac. Local journals (`.ndjson`), metadata (`.json`) and FIT files remain available after upload; back up `.data/rides/` to retain them when moving the app. Files are private to the Mac user (0600; recordings directory 0700) and excluded from Git. As with live metrics, the app is intended for a single rider on a trusted LAN.

Completed rides associated with the connected athlete upload automatically. Early-ended and recovered/interrupted rides stay local until you select **Upload to Strava**. Rides recorded before an athlete is known also require a manual upload. Uploads require reconnecting Strava once to grant `activity:write`; your client ID and secret are unchanged. The activity uses the workout name and is marked as a trainer ride for ordinary workouts; Spinulator GPS recordings use the FIT virtual-activity classification without forcing the trainer flag, so Strava can retain their map; its description includes the program description and actual block averages for watts, cadence and resistance, with active duration for each performed block. Averages use time-weighted raw readings, exclude pauses and stale data, and mark partial coverage. Skipped blocks are omitted; revisited blocks appear as separate rows. Expand **Strava description** under Recorded rides to read the generated text. Older recordings without block boundaries cannot provide block averages. Visibility follows your Strava account defaults. The UI links to the activity after Strava finishes processing it. [Strava upload documentation](https://developers.strava.com/docs/uploads/).

The queue persists upload IDs and resumes polling after a server restart. Rate limits and processing-status network failures retry quietly. If the initial upload response is lost, the app cannot know whether Strava received the file: it preserves the FIT and asks you to check Strava before a manual retry. It does not blindly resubmit. Stable external IDs and duplicate responses provide additional duplicate protection. A recording associated with one Strava athlete cannot be uploaded to a different connected account.

A process interruption recovers the journal up to its last complete entry, normally within one second. It is saved as **Interrupted** and is never automatically uploaded. If you resume the workout after restarting the Mac server, it starts a separate continuation recording rather than fabricating the missing time or silently merging files. Reopening the browser against the same running server can retain the existing recording ID. Only run one production server against the same `.data` directory at a time.

For an isolated end-to-end preview, run `node scripts/preview-recording.mjs` and open `http://localhost:8098`. It uses a temporary recording directory, simulated telemetry and simulated upload responses. It never reads credentials or contacts Strava. The one-minute sound check exercises countdown, recording, completion, FIT download and upload status.

## Sample workouts

The `workouts/` folder contains the planned intervals from `Grupetto Workouts.xlsx`:

| Workout                         | Duration |  Intervals |
| ------------------------------- | -------: | ---------: |
| 5 Minute HR and Power Zone Test |    5 min |          5 |
| 45 Minute HR Zone 3             |   45 min |         23 |
| 45-minute Tabata                |   45 min |         97 |
| 90-minute fat burn              |   90 min |         17 |
| Mt Peloton 90 minute climb      |   90 min |         23 |
| 3 by 20-5 at 130                |   85 min |          7 |
| One-minute sound check          |    1 min | 8 expanded |

Conversion preserves the workbook's planned durations and targets, rather than copying recorded average watts into the targets. The three-climb sheet originally contained timing only; its three work blocks now have authored 130 W primary targets, Zone 3 cues (FTP 150 W), cadence 90/85/80 RPM, and suggested resistance 40/41/43. Workbook notes, heart-rate data, and personal ride records are not bundled. Source sheet and row references are retained in JSON.

## Edit or add workouts

### Program tags

Admin tags are fixed by code and the deployed Program catalog. The standard tags are Climb, Intervals, Tabata, Endurance, Heart Rate Zone, Power Zone, Beginner and Low Impact. Catalog-specific labels such as Demo are also admin-owned. Edit `public/tags.js` and Program JSON `tags` as the system administrator, then redeploy. The browser cannot create, rename, delete or change Program assignments of admin tags; the server is read-only.

Use **Manage my tags** to create, rename or delete user tags. **Edit my tags** on each Program adds/removes existing tags or creates a new tag and assigns it in one dialog. Cancel discards that dialog’s changes. Deleting a user tag asks for confirmation and removes it from every assigned Program, including those not loaded. Admin and user tags both support any/all filtering.

User taxonomy and assignments are saved separately in this browser’s localStorage, under `pelotonic-reaction-tag-profile-v1:local`. Clearing browser data loses these user tags. They are not yet synchronized across browsers or users. Stable tag IDs preserve assignments through renaming; stable Program IDs preserve them across catalog reloads. Keep deployed Program IDs unique and unchanged.

`public/tag-profile.js` separates the profile model from its asynchronous load/save repository. When authentication is added, replace `BrowserTagProfileRepository` with an authenticated user-profile database API and enforce ownership on the server. No login or database is implemented here. Timer and History storage are unchanged.

Portable Program JSON supports admin `tags` and portable `userTags` names. Browser imports create/reuse custom user tags and ignore reserved admin labels; they cannot modify the admin catalog. UI imports are saved under `.data/imported-workouts/` in the server’s user-data directory and included in the shared local catalog after refreshes and restarts. An already-loaded Program ID cannot be imported twice.

**Import workout** accepts workout `.json` files (2 MB limit) and `.fit`, `.gpx`, and `.tcx` route files (10 MB limit). Unzip Garmin exports first. GPX tracks/routes and TCX courses/activities must contain one continuous track with GPS coordinates and elevation at every point (maximum 20,000 points). Distance is calculated from GPS coordinates. These imports work with the existing 3D map ride view; missing elevation is rejected rather than invented. FIT files are converted by the local server using the installed Garmin SDK, without AI or external service calls, into distance-based Spinulator workouts with terrain-derived targets and written cues. GPS/elevation data are retained when available; distance/elevation samples covering at least 1 km are required. Review targets and set FTP/power zones before riding. Imports are saved automatically into the local library and survive refreshes and app restarts. Reimporting the same saved workout is rejected as a duplicate. The source FIT file is not stored by the server. Online map imagery and place names load separately when the map is opened. Restart the server after upgrading to enable the new FIT conversion endpoint.

Edit a JSON file in `workouts/`, or create a new `.json` file there. Refresh the page to reload the catalog. Malformed workouts are reported by filename; valid workouts still load. There is no build step and no manifest to maintain.

All durations are **whole seconds**; cadence is RPM; resistance is the Peloton 0–100 scale; watts are the intended/estimated target. Omit a target or set it to `null` to leave it unspecified. Use standard JSON (no comments or trailing commas).

```json
{
  "schemaVersion": 1,
  "name": "My cadence intervals",
  "description": "Three rounds with a clear recovery cue.",
  "tags": ["Endurance"],
  "steps": [
    { "label": "Warm up", "kind": "warmup", "durationSeconds": 300, "cadence": 80, "resistance": 35, "watts": 78 },
    {
      "label": "Round",
      "repeat": 3,
      "steps": [
        { "label": "Steady", "kind": "work", "durationSeconds": 300, "cadence": 90, "resistance": 40, "watts": 134 },
        { "label": "Easy", "kind": "recovery", "durationSeconds": 300, "cadence": 80, "resistance": 35, "watts": 78 }
      ]
    },
    { "label": "Cool down", "kind": "cooldown", "durationSeconds": 300 }
  ]
}
```

`workout.schema.json` describes the format for editors supporting JSON Schema. Runtime validation also limits expanded workouts to 5,000 intervals, five levels of nested repeats, and 24 hours. **Import workout** loads a JSON file into the current browser for the current page session. To share it permanently, save that file in the server's `workouts/` directory.

## Refresh workouts from Excel

Python 3 is optional and needed only for conversion. It reads the workbook without modifying it and requires no third-party libraries:

```sh
python3 scripts/import_workbook.py "/path/to/Grupetto Workouts.xlsx"
```

On Windows, use `py` instead of `python3` if needed. Close/save Excel first so cached formula results are current. The converter updates the four named sample files from their source sheets; it does not remove custom JSON files. Review and commit updated files normally.

## Check

```sh
npm test
```

Tests cover interval/repeat validation, exact transitions, missed timer callbacks, pause/resume/seek, converted workout totals, catalog loading, and HTTP file-access boundaries.

## Posture, power zones and primary targets

Segments accept `posture: "seated" | "standing" | null` and `powerZone: 1..7 | null`. Omitted/null posture leaves the rider's position unspecified. A standing icon and label appear on the active/ready timer card, upcoming card and workout table for standing segments. Seated or unspecified posture shows no icon or label. Zone cues appear on the active and upcoming timer cards.

`primaryTargets` explicitly lists the metrics that generate correction arrows and deviation colors: `cadence`, `resistance`, `watts`, `heartRate`. Use `watts` for either a numerical watts target or a power-zone target. More than one primary is supported. Omitted, `null` or `[]` means no correction guidance; numerical targets remain visible as references. Null/absent target values remain untargeted. Only primary metrics receive correction colors/arrows, so estimated reference watts cannot conflict with cadence/resistance coaching.

```json
{
  "label": "Seated climb",
  "durationSeconds": 1200,
  "posture": "seated",
  "cadence": 80,
  "resistance": 42,
  "watts": 180,
  "primaryTargets": ["cadence", "resistance"]
}
```

For a power-zone segment, use `"powerZone": 3` and `"primaryTargets": ["watts"]`, omitting `watts` and `targetRanges.watts`. A scalar `watts` target may accompany a power-zone cue; in that case arrows compare against the precise watts target and the zone remains a reference cue. Zone plus an explicit watts range is rejected. Connect Strava to use its power zones directly, or set a local fallback FTP in Rider Profile to resolve zones into watts; FTP is optional and initially unset. Without FTP, the zone remains visible with a **set FTP** hint and no power correction. FTP is included in profile JSON exports and older profiles load with an unset FTP.

The seven zones use boundaries at 55%, 75%, 90%, 105%, 120% and 150% of FTP, with contiguous whole-watt ranges and Zone 7 open above 150%. For FTP 200 W: Z1 0–110, Z2 111–150, Z3 151–180, Z4 181–210, Z5 211–240, Z6 241–300, Z7 301+. Reference: [Peloton power-zone training](https://www.onepeloton.com/en-GB/blog/power-zone-training?locale=en-US&path=%2Fpower-zone-training).

The bundled workbook-derived workouts now explicitly guide cadence/resistance where available, keeping their existing estimated watts as reference. The 3×20 workout instead guides watts as primary, with cadence and resistance as references. The workbook importer preserves authored posture, power-zone, primary-target and HR metadata by source row when refreshing a converted program.

An importable example is provided in `examples/primary-targets-and-power-zones.json`. Reopen bundled programs from the library to load their new primary-target metadata; an already-saved ride snapshot retains its original definition.

HR-zone programs can specify `heartRateZone: 1..5` with `primaryTargets: ["heartRate"]`. Zones resolve from the active rider profile, preferring imported Strava zones and otherwise using local HR zones. Do not combine a zone with a BPM scalar/range. **45 Minute HR Zone 3** has a five-minute warm-up (two minutes easy, then three 30-second spin-ups at 120 RPM with 30-second easy spins), a separate one-minute build to Zone 2, seven 4-minute Zone 3 / 1-minute Zone 2 rounds, and a final four minutes in Zone 3. It finishes exactly at 45:00, without a cooldown.

The workout table displays only target metric columns used somewhere in the selected program: cadence, resistance, power and HR. Zone cues stay as zone numbers; combined watts/zone cues show both. Primary target cells are highlighted per block; reference targets remain unhighlighted. Blocks without a target in an otherwise-used column show a dash. Standing cues remain beside block names.

Live HR zone readings include one decimal place within the current zone (for example Z3.2 means roughly 20% of the way from Zone 3’s lower boundary to its upper boundary). Readings stay below the next zone until its boundary is crossed. Target zones remain whole zone numbers. Open-ended imported zones stay as whole zone labels because they have no upper boundary for interpolation. Raw BPM recordings are unchanged.

Ride-data cards use fixed responsive dimensions and reserved number/arrow slots so digit-count changes and correction arrows do not resize the dashboard. Correction colors/arrows remain; the explanatory legend has been removed. For a synthetic 99/100 W boundary check, use `node scripts/preview-recording.mjs --digit-test`.

HR and output cards include fixed vertical zone indicators. Colored, equal-height zone bands use imported profile boundaries first, with local HR/FTP zones as fallbacks. A white outline highlights the current zone, and a white horizontal line marks the current position within it. Power follows displayed smoothed watts; HR uses current BPM. Missing or stale readings hide the marker/highlight. Open-ended top zones show `+`; their visual extent uses the preceding zone width, with an upward arrow beyond that displayed extent. The real zone remains open-ended. Profile FTP/zones are required for the power scale.

Zone indicators mark active target zones with gold outlines and diagonal hatching. The current zone retains its white outline and live position line. Numeric targets select their containing profile zone; target ranges can highlight multiple zones. Target highlighting clears when a block has no target or the workout completes.

Imported workouts have **Rename** and **Delete** controls on their library cards. Changes are saved on the host and survive refresh/restart. System workouts are read-only. Renaming preserves workout identity and user tags; deleting a workout keeps completed ride recordings.

### Workout colors and display ranges

Edit `public/workout-palette.js` to change the shared workout palette. Its seven
`levels` run from silver through blue, cyan, green, yellow, orange, and red.
`hrLevels` selects the five HR colors from that palette; seven-zone power uses
all seven. Imported zone sets with other counts select evenly spaced colors.
`ranges` defines the linear cadence (50–120 rpm) and resistance (25–80) display
ranges. Values outside these ranges cap visually without changing workout data.
`traces` defines the fixed HR and power line colors, separate from intensity colors.
Changes apply after reloading the app and regenerating summary images.

`public/workout-visuals.js` shares target scaling and color selection across the
library previews, timeline, schedule, live metrics, and post-ride summaries.
Cadence/resistance colors indicate position in their display range, not measured
physiological effort. Paired cadence/resistance summary bars share their segment's
width and retain independent heights and labels. Unknown targets use a neutral
color. Segment roles remain text labels; they do not override intensity colors.

### Recording continuity

A ride keeps one recording ID, journal, and server-side `.fit` path across pauses,
bike disconnects, browser-session timeouts, and server restarts. An interrupted
local ride can resume by its original ID; the recorder appends to its journal and
rebuilds the same FIT file, restoring cumulative distance, energy, coverage, and
segment history. Missing sensor intervals contribute no estimated distance or
calories, and paused time contributes no active time.

The server atomically replaces a complete FIT checkpoint after the first sample,
every 15 seconds while recording, on pause, and when the bike disconnects. Browser
timeouts and server shutdown finalize interrupted rides; startup recovery rebuilds
the FIT from the journal after an unclean shutdown. Checkpoints close the exported
FIT timer without stopping the live recording journal. A ride that never resumes
therefore still has a valid partial FIT. Valid file structure does not guarantee
Strava will accept a ride with insufficient sensor data.

Completed/explicitly ended rides and rides already queued or submitted to Strava
cannot be automatically reopened. Reconnect errors never create a new recording
ID. Cancellation with save/post/discard choices is not implemented yet.

### Server event logs

The server uses Node's built-in filesystem APIs (no logging service or extra
package) to write structured **JSON Lines**: one complete JSON object per line,
with UTC `timestamp`, `level`, `event`, `service`, `pid`, `schemaVersion`, and
relevant fields such as `rideId`, retry attempt, or OS error code.

Configuration is `event-log.config.json` in the server's data root. For a checkout
started with `npm start`, that is the repository root. The installed desktop app
seeds an editable copy in its user-data folder (on macOS, normally
`~/Library/Application Support/PelotonicReaction`); use the desktop app's data-folder
button to locate it. Logs are in `.data/logs/events.jsonl` under that same root.

```json
{
  "level": "INFO",
  "maxFileBytes": 5242880,
  "retainedFiles": 5,
  "console": false,
  "disabledEvents": []
}
```

| Level   | Included events                                                                                                                        |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `OFF`   | No event-file output                                                                                                                   |
| `ERROR` | File-write failures, recovery failures, server/recording/queue errors                                                                  |
| `WARN`  | ERROR plus unexpected disconnections, stale telemetry, session timeouts, upload failures and conflicts                                 |
| `INFO`  | WARN plus connection/reconnection, actual transport attempts, ride start/pause/resume/finalization, upload progress, server start/stop |
| `DEBUG` | INFO plus FIT checkpoints, segment changes, bridge status/diagnostics, browser connections, upload polling                             |
| `FULL`  | DEBUG plus successful HTTP request traces and bridge command names; **no raw sensor streams or request bodies**                        |

Configuration is checked on the next event, at most once every five seconds; no
restart is needed to change verbosity. Invalid edits retain the last valid settings
(or safe INFO defaults on startup) and report a throttled error to stderr.
`disabledEvents` suppresses exact event names. `console: true` also sends emitted
JSON Lines to stderr. Rotation keeps the active file plus up to four older files
by default: `events.1.jsonl` is the newest archive. Each file rolls over at roughly
5 MiB (an individual event remains intact). If logging itself fails, the server
reports to stderr at most once per minute and continues recording.

Recorded events include:

- `bike.connected`, `bike.connection_lost`, `bike.reconnected`,
  `bike.reconnect_attempt`, bridge build/exit failures, discovery failures, and
  blocked Local Network permission. Actual transport attempts are supplied by the
  updated native bridge; bridge launches and command retries have separate `source`
  fields.
- `ride.started`, `ride.paused`, `ride.resumed`, `ride.finalized`,
  `ride.recording_restored`, `ride.recovered`, `ride.fit_checkpoint`, and failures.
- `browser.session_timeout`, DEBUG browser connections/disconnections,
  `telemetry.stale` and `telemetry.restored` (metric names, not sensor values).
- `fs.write_failed` for ride metadata/journals/FIT exports, workout imports/edits,
  temporary-file cleanup, and Strava credential persistence.
- Strava upload queue/start/result/failure, retry scheduling, account mismatch,
  missing authorization, network errors and HTTP errors.
- Server lifecycle/errors and HTTP failures; successful requests appear at FULL.

Credentials and sensitive keyed fields are redacted; HTTP query strings, cookies,
headers, bodies, rider profiles, and raw telemetry are not captured. Logs still
contain local file paths and ride IDs, so review them before sharing.

Inspect the file in a text editor or, from the data-root directory:

```sh
tail -f .data/logs/events.jsonl
# With jq installed, inspect errors or filter for a particular ride:
jq 'select(.level == "ERROR" or .level == "WARN")' .data/logs/events.jsonl
jq 'select(.rideId == "YOUR-RIDE-ID")' .data/logs/events*.jsonl
```

Any log manager accepting JSON Lines can ingest these files. Files are local to
the Mac/server and are not exposed through the bike's web server. Restart the
server/app once after installing this change to activate event logging.

### Server-side post-ride summaries

The Mac/server now renders and saves summaries automatically when a recording
finishes, including interrupted and early-ended rides. It uses `@napi-rs/canvas`
without launching a browser. The files live beside the FIT and journal:

- `<ride-id>.summary.png`: HR and power traces, always included.
- `<ride-id>.summary-power.png`: identical compatibility alias for older links.
- `<ride-id>.summary-cache.json`: cache signature and renderer version.

Recovered recordings are processed on startup. Older rides generate their PNGs
when first requested. The server invalidates cached images when ride data or the
shared palette changes. The PNG and its compatibility alias are written atomically; failed image generation
is logged and does not prevent the separate server-side FIT upload queue from
running. Images from a resumed ride cannot be published over its newer recording.

`GET /api/rides/<ride-id>/summary.png` displays the server-saved image;
`?download=1` downloads it. Older `?power=1` links remain supported; both traces are always included. The post-ride
preview and download links use this endpoint, so the bike does not process the
recording, render a canvas, or create a local temporary image. The original
summary JSON endpoint remains available for compatibility.

The FIT upload to Strava remains fully server-side. Attaching the PNG to Strava
still requires the rider's manual Add Photos step; the app does not have partner
media-upload access. The saved PNG can be viewed/downloaded from another device
connected to the same server if tablet file permissions prevent downloads.

### Bike screen activity reminder

Once a ride starts, the timer screen shows a reminder after 15 minutes of wall
time, including time paused. It does not pause or resume the workout. A physical
tap, touch, wheel/scroll gesture, or key press acknowledges the visible reminder
and schedules the next reminder 15 minutes later. Programmatic scrolling cannot
dismiss it. The schedule is saved with the existing browser session and checked
immediately when returning to the page; overdue reminders appear once instead of
stacking multiple alerts. Finishing or leaving a ride clears it. This requests
rider input; it does not simulate input or disable the bike's inactivity policy.

### Pause/resume accumulator synchronization

Distance and calories continue from the existing server totals when a ride resumes;
paused time and intervals without fresh telemetry add no estimated work. Browser
session commands have a five-second timeout so an unresponsive request cannot
indefinitely block the command queue. Queued timing updates coalesce to the latest
pause/resume state and use the current remaining time and segment at dispatch.

Timing updates include increasing sequence numbers. The server ignores older or
duplicate sequenced updates, so a delayed pause cannot stop a resumed recording or
replace its completion deadline. A failed timing update triggers session repair;
the existing periodic session refresh continues retrying the current state. These
changes preserve the ride ID, recorded samples, and accumulated totals.

The timer screen reports synchronization errors or “Resuming ride recording…”
when the timer is running but the server recorder is paused, and offers Retry
recording. Refresh the browser after updating the server to load the new request
handling. This does not prevent the Mac from sleeping; host sleep prevention is a
separate concern.

### Source formatting and comments

The repository uses Prettier for JavaScript, HTML, CSS, JSON/YAML, Markdown,
XML/plist/SVG, and shell sources; `swift-format` for Swift; and Black for the
Python importer. Configuration lives in `.prettierrc.json`, `.swift-format`,
`.editorconfig`, and `pyproject.toml`. Formatter packages are development-only.

For the full formatter on a Mac with Xcode command-line tools:

```sh
npm ci
python3 -m venv .venv-format
.venv-format/bin/python -m pip install -r requirements-dev.txt
npm run format
npm run format:check
```

For web/configuration files without the Swift or Python toolchains:

```sh
npm run format:web
npm run format:web:check
```

The formatter reads Git-visible files and excludes dependencies, local rider data,
Python environments, generated installers, and native build directories. The
Python environment can be overridden with `PELOTONIC_FORMAT_PYTHON`. A missing
native/Python formatter produces a setup error instead of silently skipping files.
HTML formatting preserves whitespace-sensitive content; XML preserves existing
text content. Swift's `ReplaceForEachWithForLoop` style lint is disabled because
this workflow is for formatting rather than rewriting loop constructs.

Comments describe module responsibilities, data units/contracts, timing and
recording invariants, retry behavior, and persistence boundaries. Keep them close
to the decisions they explain and update them when behavior changes; avoid
restating individual assignments or self-explanatory test assertions.

During recording the desktop app holds an operating-system sleep assertion. The Mac command-line server uses `caffeinate -i -w` tied to its process. Display sleep remains allowed. Pausing retains protection for 20 minutes; the browser then offers Resume or Continue pause (another 20 minutes), with two minutes to respond. Without a response the server saves the same FIT as interrupted and releases sleep protection. Automatic browser retries cannot reopen an expired pause; pressing Resume can. Pause deadlines persist across server restarts. Closing a laptop lid, explicit system sleep, power loss, or quitting the app can still interrupt recording; journal recovery preserves measurements already received. Unknown telemetry is never estimated.

Sleep protection and pause events are written to the existing JSONL event log: `host.keep_alive_started`, `host.keep_alive_stopped`, `host.keep_alive_failed`, `host.keep_alive_release_failed`, `host.suspend`, `host.resume`, `ride.pause_confirmation_required`, `ride.pause_extended`, and `ride.pause_timeout`. Sleep-prevention failures also appear on the timer screen. CLI shutdown signals save an interrupted recording before exit.

Summary PNGs use a 1600 × 1200 (4:3) photo layout. To display one prominently in
Strava's feed, select it as the activity's highlighted photo and set Strava's
Default Highlight Image preference to Photo. Image dimensions cannot override
Strava's feed layout. Routine recording timing commands use ordinary fetch;
only the final stop request uses unload keepalive. A failed command remains
visible until that command succeeds, so start/average retries cannot briefly hide
a timing failure while segment updates are still missing.

New rides save the complete validated workout program at recording start. Summary
bars show this saved program on its planned timeline, including targets after an
early finish and when no sensor data exists. Recorded HR/power samples form a
separate overlay at recorded active time; missing samples never remove or stretch
planned targets. Older rides without a program snapshot retain their journal-based
summary. Their missing planned targets require the original workout to reconstruct.

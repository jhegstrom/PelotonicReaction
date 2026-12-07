// Render server state supplied by the main process; this window does not own the workout timer.
const $ = (id) => document.getElementById(id);
function render(state) {
  if (!state) return;
  const build = state.buildInfo;
  $('version').textContent = build
    ? `Version ${build.version} · Build ${build.buildNumber || 'development'} · ${build.commit?.slice(0, 8) || 'commit unavailable'}${build.dirty ? ' · modified' : ''}`
    : '';
  if (build?.builtAt) $('version').title = `Built ${build.builtAt}`;
  $('status').textContent = state.message;
  $('open').disabled = !state.ready;
  $('addresses').replaceChildren();
  for (const url of state.urls.slice(1)) {
    const item = document.createElement('li');
    item.textContent = url;
    $('addresses').append(item);
  }
  if (state.ready && state.urls.length === 1)
    $('addresses').textContent = 'No network address found. Check your network connection.';
  $('platform').textContent =
    state.platform === 'darwin'
      ? 'Closing this window keeps the bike server running. Use Quit to stop it.'
      : 'Live Grupetto telemetry currently requires the Mac app. This version supports the workout player, profiles and saved rides.';
}
$('open').onclick = () => window.pelotonic.openWorkouts();
$('data').onclick = () => window.pelotonic.openData();
window.pelotonic.onState(render);
window.pelotonic.state().then(render);

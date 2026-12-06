const { invoke } = window.__TAURI__.core;
const $ = (id) => document.getElementById(id);

let cfg = JSON.parse(localStorage.getItem('cfg') || 'null'); // shortcut: token sits in webview storage; move to the OS keychain if the machine is shared
let queue = [];         // tracks handed to the engine, in order
let current = null;     // index in `queue` the engine is playing
let paused = false;
let scrobbled = false;
let dragging = false;

const base = () => cfg.url.replace(/\/+$/, '');
const api = (path) => invoke('plex', { url: base() + path, token: cfg.token });
const items = (r) => r?.MediaContainer?.Metadata ?? [];
const urlOf = (t) => `${base()}${t.Media[0].Part[0].key}?X-Plex-Token=${encodeURIComponent(cfg.token)}`;
const time = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const page = '&X-Plex-Container-Start=0&X-Plex-Container-Size=200';

const views = {
  async playlists() {
    const lists = items(await api('/playlists?playlistType=audio'));
    show(lists.map((p) => row(p.title, `${p.leafCount} tracks`, async () => tracks(items(await api(`/playlists/${p.ratingKey}/items`))))), 'No playlists.');
  },
  async recent() {
    const sections = (await api('/library/sections')).MediaContainer.Directory.filter((d) => d.type === 'artist');
    const all = (await Promise.all(sections.map((s) => api(`/library/sections/${s.key}/all?type=10&sort=addedAt:desc${page}`)))).flatMap(items);
    tracks(all.sort((a, b) => b.addedAt - a.addedAt).slice(0, 200));
  },
  async history() {
    const plays = items(await api(`/status/sessions/history/all?sort=viewedAt:desc${page}`)).filter((e) => e.type === 'track');
    if (!plays.length) return tracks([]);
    // history entries have no media parts, so fetch the full tracks in one call
    const keys = [...new Set(plays.map((e) => e.ratingKey))];
    const full = new Map(items(await api(`/library/metadata/${keys.join(',')}`)).map((t) => [t.ratingKey, t]));
    tracks(plays.map((e) => full.get(e.ratingKey)).filter(Boolean));
  },
};

function row(title, sub, onclick) {
  const li = document.createElement('li');
  const b = document.createElement('button');
  const t = document.createElement('span');
  const s = document.createElement('small');
  t.textContent = title; // metadata is never parsed as HTML
  s.textContent = sub;
  b.append(t, s);
  b.onclick = onclick;
  li.append(b);
  return li;
}

function show(rows, empty) {
  $('list').replaceChildren(...rows);
  $('msg').textContent = rows.length ? '' : empty;
}

function tracks(list) {
  list = list.filter((t) => t.Media?.[0]?.Part?.[0]?.key);
  show(list.map((t, i) => {
    const r = row(t.title, `${t.grandparentTitle ?? ''} · ${t.parentTitle ?? ''} · ${time((t.duration ?? 0) / 1000)}`, () => play(list, i));
    r.dataset.key = t.ratingKey;
    return r;
  }), 'No tracks.');
  highlight();
}

function highlight() {
  const key = queue[current]?.ratingKey;
  for (const li of $('list').children) li.setAttribute('aria-current', String(li.dataset.key === key));
}

async function open(view) {
  for (const b of document.querySelectorAll('nav [data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  show([], 'Loading…');
  try { await views[view](); } catch (e) { show([], `Could not reach the server: ${e}`); }
}

async function play(list, index, at = 0) {
  queue = list;
  await invoke('play', { urls: list.map(urlOf), index, at });
  setPaused(false);
}

function setPaused(p) {
  paused = p;
  invoke('pause', { paused: p });
  $('toggle').textContent = p ? '▶' : '⏸';
}

async function poll() {
  const s = await invoke('status');
  if (s.index !== current) {
    current = s.index;
    scrobbled = false;
    const t = queue[current];
    $('title').textContent = t ? t.title : s.error ?? 'Nothing playing';
    $('artist').textContent = t ? `${t.grandparentTitle ?? ''} · ${t.parentTitle ?? ''}` : '';
    $('seek').max = t ? Math.floor(t.duration / 1000) : 0;
    $('dur').textContent = time(t ? t.duration / 1000 : 0);
    if (!t) $('toggle').textContent = '▶';
    highlight();
  }
  const t = queue[current];
  if (s.error && !t) $('title').textContent = s.error;
  if (!t) return;
  if (!dragging) $('seek').value = s.position;
  $('pos').textContent = time(s.position);
  $('fmt').textContent = `${(t.Media[0].audioCodec ?? '').toUpperCase()} · ${s.rate / 1000} kHz`;
  // Plex counts a play at 90%, which also puts it in History
  if (!scrobbled && s.position > t.duration / 1000 * 0.9) {
    scrobbled = true;
    api(`/:/scrobble?key=${t.ratingKey}&identifier=com.plexapp.plugins.library`).catch(() => {});
  }
}

$('toggle').onclick = () => { if (current != null) setPaused(!paused); };
$('next').onclick = () => { if (current != null && current + 1 < queue.length) play(queue, current + 1); };
$('prev').onclick = () => {
  if (current == null) return;
  play(queue, Number($('seek').value) > 3 || current === 0 ? current : current - 1);
};
$('seek').oninput = () => { dragging = true; $('pos').textContent = time($('seek').value); };
$('seek').onchange = () => { dragging = false; if (current != null) play(queue, current, Number($('seek').value)); };
$('vol').oninput = () => invoke('volume', { volume: $('vol').value / 100 });
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && e.target === document.body) { e.preventDefault(); $('toggle').click(); }
});
for (const b of document.querySelectorAll('nav [data-view]')) b.onclick = () => open(b.dataset.view);

const dialog = $('settings');
$('open-settings').onclick = () => {
  dialog.querySelector('[name=url]').value = cfg?.url ?? '';
  dialog.querySelector('[name=token]').value = cfg?.token ?? '';
  dialog.showModal();
};
dialog.querySelector('form').onsubmit = () => {
  const f = new FormData(dialog.querySelector('form'));
  cfg = { url: f.get('url').trim(), token: f.get('token').trim() };
  localStorage.setItem('cfg', JSON.stringify(cfg));
  open('playlists');
};

setInterval(() => poll().catch(() => {}), 500);
if (cfg) open('playlists'); else $('open-settings').click();

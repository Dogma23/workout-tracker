/* =========================================================================
   app.js — Lift Tracker
   Vanilla JS, no build step, no backend. All data lives in localStorage on
   your phone. Three concerns: (1) state + storage, (2) rendering the two
   screens (home dashboard / active workout), (3) the rest timer.
   ========================================================================= */

'use strict';

/* ------------------------------------------------------------------ *
 * Storage helpers
 * ------------------------------------------------------------------ */
const load = (k, fallback) => {
  try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; }
  catch { return fallback; }
};
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

const DEFAULT_SETTINGS = { rest: 90, sound: true, vibrate: true, unit: 'kg', hydration: true, hydrationMin: 15, theme: 'system', recordPain: true };

// Apply the chosen theme by stamping the root element. 'system' removes the
// stamp so the OS preference (prefers-color-scheme) decides.
function applyTheme() {
  const t = (settings && settings.theme) || 'system';
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}

/* ------------------------------------------------------------------ *
 * Profiles — each person's data lives under keys namespaced by profile id
 * (wt_<id>_history, …). A registry (wt_profiles) tracks the list + current.
 * ------------------------------------------------------------------ */
const PROFILES_KEY = 'wt_profiles';
// Profile fields that are no longer collected (purged on load).
const RETIRED_PROFILE_FIELDS = ['experience', 'days', 'equipment'];
// Allowed values for the optional goal ('' = not set).
const GOALS = ['fat loss', 'build muscle', 'get stronger', 'general fitness'];
const newProfileId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const keysFor = (pid) => ({
  settings: `wt_${pid}_settings`, history: `wt_${pid}_history`, active: `wt_${pid}_active`,
  last: `wt_${pid}_last`, plan: `wt_${pid}_plan`, warmup: `wt_${pid}_warmup`,
});

// Load the registry, or create it — migrating any legacy (un-namespaced v1) data
// into a first profile named "Me" so nothing is lost on upgrade.
function loadProfiles() {
  const reg = load(PROFILES_KEY, null);
  if (reg && Array.isArray(reg.list) && reg.list.length) {
    // Data minimisation (v32): experience, days/week and equipment were asked
    // for but never used. Delete them from devices that already stored them.
    let changed = false;
    reg.list.forEach((p) => RETIRED_PROFILE_FIELDS.forEach((f) => {
      if (p && f in p) { delete p[f]; changed = true; }
    }));
    if (changed) save(PROFILES_KEY, reg);
    return reg;
  }

  const id = newProfileId();
  const legacy = { settings: 'wt_settings_v1', history: 'wt_history_v1', active: 'wt_active_v1',
    last: 'wt_last_v1', plan: 'wt_plan_v1', warmup: 'wt_warmup_v1' };
  const k = keysFor(id);
  let migrated = false;
  Object.keys(legacy).forEach((base) => {
    const raw = localStorage.getItem(legacy[base]);
    if (raw != null) { localStorage.setItem(k[base], raw); localStorage.removeItem(legacy[base]); migrated = true; }
  });
  const fresh = {
    currentId: id,
    list: [{
      id, name: 'Me',
      // Keep the existing user's known knee/shoulder cautions working after upgrade.
      protect: migrated ? ['knees', 'shoulders'] : [],
      onboarded: migrated, createdAt: Date.now(),
    }],
  };
  save(PROFILES_KEY, fresh);
  return fresh;
}

let profiles = loadProfiles();
const saveProfiles = () => save(PROFILES_KEY, profiles);
const currentProfile = () => profiles.list.find((p) => p.id === profiles.currentId) || profiles.list[0];

// Avatar: the profile photo if one was added, otherwise the first initial.
const initialOf = (p) => escapeHtml(((p && p.name) || '?').trim().charAt(0).toUpperCase() || '?');
// Built-in avatar library — emoji on a tinted circle. Stored as "emoji:<e>|<hex>"
// (a few bytes), so it works offline with no image files.
const AVATAR_LIBRARY = [
  ['🏋️', '#3f86d6'], ['💪', '#e8720c'], ['🦁', '#d4a017'], ['🐺', '#6b7c93'],
  ['🦅', '#8a5a2b'], ['🐻', '#7b4f2c'], ['🔥', '#e5484d'], ['⚡', '#f5b700'],
  ['🥊', '#c0392b'], ['🏃', '#1f9d57'], ['🧘', '#8e6cef'], ['🚴', '#0ea5a4'],
  ['🦍', '#4b5563'], ['🐯', '#f08c00'], ['🦊', '#e8590c'], ['🐼', '#374151'],
];
const emojiAvatar = (e, c) => `emoji:${e}|${c}`;
// Rendered defensively: the stored value is checked against our own two
// formats and escaped, so a tampered profile can't inject markup or a
// non-image URL. Anything unexpected falls back to the initial.
const avatarInner = (p) => {
  const a = p && typeof p.avatar === 'string' ? p.avatar : '';
  if (!a) return initialOf(p);
  if (a.startsWith('emoji:')) {
    const [e, c] = a.slice(6).split('|');
    const color = /^#[0-9a-fA-F]{3,8}$/.test(c || '') ? c : '#6b7c93';
    return `<span class="av-emoji" style="background:${color}33">${escapeHtml(e || '')}</span>`;
  }
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(a)) return `<img class="av-img" src="${a}" alt="">`;
  return initialOf(p);
};

// Shrink a chosen photo to a small centre-cropped square JPEG so it fits
// comfortably in localStorage (~15–30 KB).
function resizeAvatar(file, size = 192) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2, sy = (img.naturalHeight - side) / 2;
      const c = document.createElement('canvas'); c.width = size; c.height = size;
      c.getContext('2d').drawImage(img, sx, sy, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable image')); };
    img.src = url;
  });
}

/* ------------------------------------------------------------------ *
 * Per-profile app state (repointed by loadProfileState on switch)
 * ------------------------------------------------------------------ */
const seedPlan = () => ({ order: PLAN_ORDER.slice(), days: JSON.parse(JSON.stringify(PLAN)) });

let KEY, settings, history, last, active, userPlan;
let chartEx = null;                    // exercise selected in the progress line chart
const savePlan = () => save(KEY.plan, userPlan);

function loadProfileState() {
  KEY = keysFor(profiles.currentId);
  settings = Object.assign({}, DEFAULT_SETTINGS, load(KEY.settings, {}));
  history = load(KEY.history, []);
  last = load(KEY.last, {});
  active = load(KEY.active, null);
  userPlan = load(KEY.plan, null);
  if (!userPlan) { userPlan = seedPlan(); save(KEY.plan, userPlan); }
  if (ensureRoutines()) savePlan();   // seed warm-up / stretch onto older plans
  chartEx = null;
  applyTheme();   // per-profile theme choice
}

// Segment types the PT can choose for the pre- and post-workout slots.
const SEGMENT_META = {
  warmup:  { label: 'Warm-up', icon: '🔥' },
  stretch: { label: 'Stretch', icon: '🧘' },
  cardio:  { label: 'Cardio', icon: '🏃' },
  off:     { label: 'None', icon: '⊘' },
};
const SEGMENT_ORDER = ['warmup', 'stretch', 'cardio', 'off'];
const segDefaults = (type) => JSON.parse(JSON.stringify(
  type === 'stretch' ? DEFAULT_STRETCH : type === 'cardio' ? DEFAULT_CARDIO : DEFAULT_WARMUP));

// Give every day its pre-workout (`warmup` list + `preType`) and post-workout
// (`stretch` list + `postType`) segments if missing. Migrates plans saved before
// these existed. The array keys stay `warmup`/`stretch` (the pre/post move lists);
// `preType`/`postType` say what kind of segment each one is. Returns true if
// anything changed, so the caller can persist.
function ensureRoutines() {
  let changed = false;
  Object.values(userPlan.days).forEach((d) => {
    if (!Array.isArray(d.warmup)) { d.warmup = JSON.parse(JSON.stringify(DEFAULT_WARMUP)); changed = true; }
    if (!Array.isArray(d.stretch)) { d.stretch = JSON.parse(JSON.stringify(DEFAULT_STRETCH)); changed = true; }
    if (!d.preType) { d.preType = 'warmup'; changed = true; }
    if (!d.postType) { d.postType = 'stretch'; changed = true; }
  });
  return changed;
}
loadProfileState();

const REST_PRESETS = [30, 45, 60, 90, 120, 180];
const TRACK_LABELS = { weight: 'Weighted', bodyweight: 'Bodyweight', time: 'Time / hold' };

/* ------------------------------------------------------------------ *
 * Small utilities
 * ------------------------------------------------------------------ */
const $ = (sel, root = document) => root.querySelector(sel);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const num = (v) => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };

function fmtClock(sec) {
  sec = Math.max(0, Math.round(sec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtDate(ts) {
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const yest = new Date(now); yest.setDate(now.getDate() - 1);
  if (sameDay) return 'Today, ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

function sessionVolume(session) {
  let vol = 0;
  session.exercises.forEach((ex) => ex.sets.forEach((s) => {
    if (s.done) vol += num(s.weight) * num(s.reps);
  }));
  return vol;
}

function fmtVol(v) {
  if (v >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(Math.round(v));
}

// Live elapsed time (mm:ss, or h:mm:ss past an hour) for the active workout.
function fmtElapsed(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Coarse duration for totals (e.g. "3h 42m", "45m").
function fmtDuration(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

let toastTimer;
function toast(msg, ms = 1800) {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/* ------------------------------------------------------------------ *
 * Dashboard stat calculations
 * ------------------------------------------------------------------ */
function stats() {
  const total = history.length;

  const weekAgo = Date.now() - 7 * 864e5;
  const thisWeek = history.filter((h) => h.date >= weekAgo).length;

  let totalVol = 0;
  history.forEach((h) => { totalVol += (h.volume != null ? h.volume : sessionVolume(h)); });

  let totalTime = 0;
  history.forEach((h) => { totalTime += (h.durationSec || 0); });

  // Streak = consecutive calendar days (counting back from today/yesterday) with a workout.
  const days = new Set(history.map((h) => new Date(h.date).toDateString()));
  let streak = 0;
  const cur = new Date();
  // allow today OR yesterday to seed the streak
  if (!days.has(cur.toDateString())) cur.setDate(cur.getDate() - 1);
  while (days.has(cur.toDateString())) { streak++; cur.setDate(cur.getDate() - 1); }

  return { total, thisWeek, totalVol, streak, totalTime };
}

// The day to suggest on the dashboard hero = least-recently trained (history
// is newest-first, so a day never done sorts oldest and wins).
function suggestedDayId() {
  let best = userPlan.order[0], bestTime = Infinity;
  userPlan.order.forEach((id) => {
    const lastSession = history.find((h) => h.dayId === id);
    const t = lastSession ? lastSession.date : 0;
    if (t < bestTime) { bestTime = t; best = id; }
  });
  return best;
}

// Best (heaviest single logged set) per exercise across all history.
function personalBests() {
  const best = {};
  history.forEach((h) => h.exercises.forEach((ex) => {
    ex.sets.forEach((s) => {
      if (!s.done) return;
      const w = num(s.weight);
      if (w <= 0) return;
      if (!best[ex.name] || w > best[ex.name].weight) {
        best[ex.name] = { weight: w, reps: s.reps };
      }
    });
  }));
  return best;
}

/* ------------------------------------------------------------------ *
 * Progression — the plan's rule: every ~2 weeks, if a movement is
 * pain-free and you're hitting the top of the rep range, nudge it up
 * (a small weight bump, or +1 rep / +5s for bodyweight moves & holds).
 * ------------------------------------------------------------------ */

// Look up an exercise's current definition by name (searches the user's plan).
function exDef(name) {
  for (const id of userPlan.order) {
    const d = userPlan.days[id];
    const e = d && d.exercises.find((x) => x.name === name);
    if (e) return e;
  }
  return null;
}
// All unique exercise names across the plan, in order.
function allExNames() {
  const names = [];
  userPlan.order.forEach((id) => userPlan.days[id].exercises.forEach((e) => {
    if (!names.includes(e.name)) names.push(e.name);
  }));
  return names;
}

/* ------------------------------------------------------------------ *
 * Smart injury cautions — flag an exercise only when a joint it loads is
 * one the CURRENT profile chose to protect. Healthy profile => no flags.
 * ------------------------------------------------------------------ */
function loadsForName(name) {
  const e = EXERCISE_LIBRARY.find((x) => x.name === name);
  return (e && e.loads) || [];
}
function joinAreas(a) {
  if (a.length <= 1) return a[0] || '';
  if (a.length === 2) return `${a[0]} and ${a[1]}`;
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}
// Returns a caution string for `def`, or null. `def` may carry `loads`
// (library entry) or just a name (plan exercise — looked up in the library).
function cautionFor(def) {
  const protect = currentProfile().protect || [];
  if (!def || !protect.length) return null;
  const loads = def.loads || loadsForName(def.name);
  const hit = loads.filter((a) => protect.includes(a));
  return hit.length ? `Loads your ${joinAreas(hit)} — ease in / get sign-off` : null;
}

// A "how to perform" link — opens a YouTube form/technique search for the move.
function howToUrl(name) {
  return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(name + ' proper form technique');
}

// Top of a target range, e.g. "10–12" -> 12, "20 sec each side" -> 20.
function targetTop(repsStr) {
  const nums = String(repsStr).match(/\d+/g);
  return nums ? Math.max(...nums.map(Number)) : 0;
}

// Progression metric for one session's exercise entry:
//  weight-tracked  -> heaviest completed set's weight
//  bodyweight/time -> best completed reps / seconds
function exLoad(exEntry, track) {
  const vals = exEntry.sets.filter((s) => s.done)
    .map((s) => (track === 'weight' ? num(s.weight) : num(s.reps)));
  return vals.length ? Math.max(...vals) : 0;
}
function exBestReps(exEntry) {
  const vals = exEntry.sets.filter((s) => s.done).map((s) => num(s.reps));
  return vals.length ? Math.max(...vals) : 0;
}

// Smallest sensible jump for the current unit.
const weightStep = () => (settings.unit === 'kg' ? 2.5 : 5);

// Is this exercise ready to progress? Returns a suggestion object, or null.
function progressionFor(name) {
  const plan = exDef(name);
  if (!plan) return null;
  const track = plan.tracks;
  if (/min/i.test(plan.reps)) return null;   // skip steady cardio (e.g. "10 min")

  // Sessions containing this exercise, newest first.
  const sessions = history
    .map((h) => ({ date: h.date, ex: h.exercises.find((e) => e.name === name) }))
    .filter((r) => r.ex);
  if (sessions.length < 2) return null;

  const top = targetTop(plan.reps);
  const metTarget = (r) => (track === 'weight'
    ? exBestReps(r.ex) >= top && exLoad(r.ex, 'weight') > 0
    : exLoad(r.ex, track) >= top);

  // Felt-effort signal for a session's exercise entry (from the per-set tags):
  //  pain  -> any completed set flagged discomfort
  //  easy  -> a completed set flagged easy (and none flagged pain)
  const feelOf = (r) => {
    const done = r.ex.sets.filter((s) => s.done);
    // pain flag (or legacy feel==='pain') holds progression; 'hard' is the good
    // training zone (treated as normal); 'easy' accelerates.
    if (done.some((s) => s.pain || s.feel === 'pain')) return 'pain';
    if (done.some((s) => s.feel === 'easy')) return 'easy';
    return '';
  };

  const newest = sessions[0];

  // Pain last time holds progression back — never nudge heavier onto a joint
  // the lifter just flagged. Surfaced as a caution, not a progress prompt.
  if (feelOf(newest) === 'pain') {
    return { name, track, hold: true,
      label: 'Hold — you flagged discomfort',
      detail: `You marked pain on this last session. Keep the load the same (or ease off) until it feels clean — don't add weight yet.` };
  }

  if (!metTarget(newest)) return null;
  const current = exLoad(newest.ex, track);
  if (current <= 0) return null;

  // Count consecutive recent sessions at >= current load that hit target.
  let streak = 0, oldestDate = newest.date;
  for (const r of sessions) {
    if (exLoad(r.ex, track) >= current - 1e-9 && metTarget(r)) { streak++; oldestDate = r.date; }
    else break;
  }
  const daysHeld = Math.round((Date.now() - oldestDate) / 864e5);

  // Ready when it's been ~2 weeks, or 2+ solid sessions at this load —
  // OR just one session that hit the top of the range AND felt easy.
  const easyNow = feelOf(newest) === 'easy';
  if (!(streak >= 2 || daysHeld >= 14 || easyNow)) return null;
  const easyNote = easyNow && streak < 2 && daysHeld < 14;

  if (track === 'weight') {
    const next = +(current + weightStep()).toFixed(2);
    return { name, track, current, next,
      label: `Try ${next} ${settings.unit}`,
      detail: easyNote
        ? `Felt easy at ${current} ${settings.unit} and you hit the top of the range — ready to add ${weightStep()} ${settings.unit}.`
        : `Held ${current} ${settings.unit} for ${streak} session${streak > 1 ? 's' : ''} — add ${weightStep()} ${settings.unit} or a rep.` };
  }
  const isTime = track === 'time';
  const next = current + (isTime ? 5 : 1);
  return { name, track, current, next,
    label: `Try ${next}${isTime ? 's' : ' reps'}`,
    detail: easyNote
      ? `Felt easy at ${current}${isTime ? 's' : ' reps'} — ready to add ${isTime ? '5 seconds' : 'a rep'}.`
      : `Hit ${current}${isTime ? 's' : ' reps'} for ${streak} session${streak > 1 ? 's' : ''} — add ${isTime ? '5 seconds' : 'a rep'}.` };
}

function allProgressions() {
  return allExNames().map(progressionFor).filter((p) => p && !p.hold);
}

/* ------------------------------------------------------------------ *
 * Tiny inline-SVG charts (no libraries — keeps the app offline).
 * ------------------------------------------------------------------ */
const shortDate = (ts) => new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'numeric' });

function volumeSeries(limit = 10) {
  return history.slice(0, limit).reverse().map((h) => ({
    label: shortDate(h.date),
    value: h.volume != null ? h.volume : sessionVolume(h),
  }));
}

function exerciseSeries(name) {
  const plan = exDef(name);
  const track = plan ? plan.tracks : 'weight';
  return history.slice().reverse()
    .map((h) => ({ date: h.date, ex: h.exercises.find((e) => e.name === name) }))
    .filter((r) => r.ex)
    .map((r) => ({ label: shortDate(r.date), value: exLoad(r.ex, track) }))
    .filter((p) => p.value > 0);
}

function chartableExercises() {
  return allExNames().filter((n) => exerciseSeries(n).length >= 2);
}

function metricLabel(name) {
  const d = exDef(name);
  const t = d && d.tracks;
  return t === 'time' ? 'Hold time (s)' : t === 'bodyweight' ? 'Best reps' : `Weight (${settings.unit})`;
}

function svgBarChart(data) {
  if (!data.length) return '';
  const W = 320, H = 150, padL = 8, padR = 8, padT = 12, padB = 22;
  const max = Math.max(...data.map((d) => d.value), 1);
  const n = data.length, gap = 6;
  const bw = (W - padL - padR - gap * (n - 1)) / n;
  let out = '';
  data.forEach((d, i) => {
    const h = Math.max(2, (d.value / max) * (H - padT - padB));
    const x = padL + i * (bw + gap), y = H - padB - h;
    out += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="var(--accent)" opacity="${(0.5 + 0.5 * (d.value / max)).toFixed(2)}"/>`;
    out += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - padB + 14}" text-anchor="middle" font-size="9" fill="var(--text-faint)">${escapeHtml(d.label)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Volume per session">${out}</svg>`;
}

function svgLineChart(points) {
  if (points.length < 2) return '<div class="empty">Log this exercise twice to see a trend.</div>';
  const W = 320, H = 160, padL = 30, padR = 12, padT = 14, padB = 22;
  const vals = points.map((p) => p.value);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (min === max) { min -= 1; max += 1; }
  const pad = (max - min) * 0.15; min -= pad; max += pad;
  const n = points.length;
  const px = (i) => padL + (i / (n - 1)) * (W - padL - padR);
  const py = (v) => padT + (1 - (v - min) / (max - min)) * (H - padT - padB);

  let grid = '';
  [max - pad, (min + max) / 2, min + pad].forEach((v) => {
    const y = py(v);
    grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--line)"/>`;
    grid += `<text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="var(--text-faint)">${Math.round(v)}</text>`;
  });

  const line = points.map((p, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)} ${py(p.value).toFixed(1)}`).join(' ');
  const area = `${line} L${px(n - 1).toFixed(1)} ${H - padB} L${px(0).toFixed(1)} ${H - padB} Z`;
  let dots = '';
  points.forEach((p, i) => {
    dots += `<circle cx="${px(i).toFixed(1)}" cy="${py(p.value).toFixed(1)}" r="3" fill="var(--accent)"/>`;
    // label every point when few, else every other to avoid crowding
    if (n <= 7 || i % 2 === 0) dots += `<text x="${px(i).toFixed(1)}" y="${H - padB + 14}" text-anchor="middle" font-size="9" fill="var(--text-faint)">${escapeHtml(p.label)}</text>`;
  });

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Progress over time">
    ${grid}
    <path d="${area}" fill="var(--accent)" opacity="0.1"/>
    <path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${dots}
  </svg>`;
}

/* ================================================================== *
 * VIEW: Home / Dashboard
 * ================================================================== */
/* ------------------------------------------------------------------ *
 * Bottom tab navigation shell (Home / Workout / History / You)
 * ------------------------------------------------------------------ */
const TAB_ICONS = {
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg>',
  progress: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V10M12 20V4M19 20v-7"/></svg>',
  history: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  you: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6"/></svg>',
};
const TAB_LIST = [['home', 'Home'], ['progress', 'Progress'], ['history', 'History'], ['you', 'You']];
function tabBar(active) {
  return `<nav class="tabbar">${TAB_LIST.map(([id, label]) =>
    `<button class="tab ${id === active ? 'on' : ''}" data-tab="${id}" aria-label="${label}">${TAB_ICONS[id]}<span>${label}</span></button>`).join('')}</nav>`;
}
function wireTabs() {
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => goTab(b.dataset.tab)));
}
function goTab(tab) {
  if (tab === 'progress') return renderProgress();
  if (tab === 'history') return renderHistory();
  if (tab === 'you') return renderYou();
  return renderHome();
}

// Day cards — every workout in the plan, so the user always chooses what to
// start. The suggested (least recently trained) day is tagged, not forced.
// Read-only preview of a day's contents (shown when a card is expanded).
function dayPreviewHtml(d) {
  const seg = (type, moves, when) => (type && type !== 'off' && moves && moves.length)
    ? `<div class="dcl-seg">${SEGMENT_META[type].icon} ${SEGMENT_META[type].label} ${when} · ${moves.length} move${moves.length === 1 ? '' : 's'}</div>` : '';
  const rows = d.exercises.map((ex, i) => {
    const linked = ex.group && ((d.exercises[i - 1] || {}).group === ex.group || (d.exercises[i + 1] || {}).group === ex.group);
    return `<li class="${linked ? 'ss' : ''}"><span class="dcl-name">${escapeHtml(ex.name)}${cautionFor(ex) ? ' <span class="lib-warn">⚠</span>' : ''}</span><span class="dcl-meta">${ex.sets} × ${escapeHtml(ex.reps)}</span></li>`;
  }).join('');
  return `${seg(d.preType, d.warmup, 'before')}
    ${rows ? `<ol class="dcl-ex">${rows}</ol>` : '<div class="dcl-seg">No exercises yet — tap ✎ to add some.</div>'}
    ${seg(d.postType, d.stretch, 'after')}
    ${d.exercises.length ? dayBalanceHtml(d) : ''}`;
}
function dayBalanceHtml(d) {
  const note = dayBalanceNote(d);
  return `<div class="bal-mini">
      <div class="dcl-seg" style="margin-top:16px">⚖ Balance · sets per area</div>
      ${balanceBarHtml(balanceOf(d.exercises))}
      ${note && note.text ? `<div class="bal-note ${note.ok ? 'ok' : 'warn'}">${note.ok ? '✓' : '⚠'} ${escapeHtml(note.text)}</div>` : ''}
    </div>`;
}

/* ------------------------------------------------------------------ *
 * Workout types + balance. Every exercise is mapped to a body part
 * (library group, or a keyword guess for custom moves), then to a
 * region: push · pull · legs · core · cardio. Sets are the unit.
 * ------------------------------------------------------------------ */
const REGIONS = [
  { key: 'push', label: 'Push' },
  { key: 'pull', label: 'Pull' },
  { key: 'legs', label: 'Legs' },
  { key: 'core', label: 'Core' },
  { key: 'cardio', label: 'Cardio' },
];
const GROUP_REGION = {
  Chest: 'push', Shoulders: 'push', Triceps: 'push',
  Back: 'pull', Biceps: 'pull', Forearms: 'pull',
  Quads: 'legs', Hamstrings: 'legs', Glutes: 'legs', Calves: 'legs',
  Core: 'core', 'Cardio & Conditioning': 'cardio',
};
const DAY_TYPES = [
  { key: 'push', label: 'Push' },
  { key: 'pull', label: 'Pull' },
  { key: 'upper', label: 'Upper' },
  { key: 'lower', label: 'Lower' },
  { key: 'legs', label: 'Legs' },
  { key: 'fullbody', label: 'Full body' },
  { key: 'core', label: 'Core & cardio' },
];
const DAY_TYPE_LABEL = Object.fromEntries(DAY_TYPES.map((t) => [t.key, t.label]));
// A filter chip shows its own type plus the types it contains.
const TYPE_FILTER = {
  push: ['push'], pull: ['pull'], upper: ['upper', 'push', 'pull'],
  lower: ['lower', 'legs'], legs: ['legs', 'lower'], fullbody: ['fullbody'], core: ['core'],
};

let LIB_BY_NAME = null;
// Best guess at a custom exercise's body part from its name. Order matters
// ("leg curl" is legs, not biceps; "rower" is cardio, not a row).
const NAME_RULES = [
  [/rower|bike|treadmill|walk|run|jog|ski ?erg|elliptical|cardio|skipping|jump rope|sled|burpee|swim/i, 'Cardio & Conditioning'],
  [/plank|dead ?bug|bird ?dog|crunch|sit-?up|core|\babs?\b|pallof|chop|twist|hollow|leg raise|rollout|carry/i, 'Core'],
  [/hamstring|leg curl|nordic|rdl|romanian|good ?morning/i, 'Hamstrings'],
  [/glute|hip thrust|bridge|kickback|abduct/i, 'Glutes'],
  [/calf|calves/i, 'Calves'],
  [/squat|lunge|leg press|leg extension|step-?up|split|quad|wall sit|deadlift|leg/i, 'Quads'],
  [/tricep|pushdown|skull|dip/i, 'Triceps'],
  [/bicep|curl/i, 'Biceps'],
  [/row|pull-?down|pull-?up|chin|lat\b|face pull|pullover|back|shrug/i, 'Back'],
  [/shoulder|lateral raise|overhead|military|delt|arnold|upright/i, 'Shoulders'],
  [/chest|bench|press|fly|push-?up|pec/i, 'Chest'],
];
function bodyPartFor(name) {
  if (!LIB_BY_NAME) LIB_BY_NAME = new Map(EXERCISE_LIBRARY.map((e) => [e.name.toLowerCase(), e.group]));
  const n = String(name || '').trim();
  const hit = LIB_BY_NAME.get(n.toLowerCase());
  if (hit) return hit;
  const rule = NAME_RULES.find(([re]) => re.test(n));
  return rule ? rule[1] : null;
}

// Sets per region and per body part for a list of exercises.
function balanceOf(exercises) {
  const r = { push: 0, pull: 0, legs: 0, core: 0, cardio: 0 };
  const groups = {};
  (exercises || []).forEach((ex) => {
    const sets = Math.max(1, Number(ex.sets) || 1);
    const g = bodyPartFor(ex.name);
    if (!g) return;
    groups[g] = (groups[g] || 0) + sets;
    if (g === 'Full Body') { r.legs += sets * 0.5; r.pull += sets * 0.25; r.push += sets * 0.25; return; }
    r[GROUP_REGION[g]] += sets;
  });
  const total = r.push + r.pull + r.legs + r.core + r.cardio;
  return { ...r, total, upper: r.push + r.pull, strength: r.push + r.pull + r.legs, groups };
}

// If the day's name says what it is ("Push", "Upper body", "Leg day"), trust it.
const NAME_TYPE_RULES = [
  [/full[\s-]?body|total body/i, 'fullbody'], [/upper/i, 'upper'], [/lower/i, 'lower'],
  [/\blegs?\b/i, 'legs'], [/push/i, 'push'], [/pull/i, 'pull'],
  [/core|conditioning|cardio|hiit|metcon/i, 'core'],
];
function autoDayType(d) {
  const named = NAME_TYPE_RULES.find(([re]) => re.test(d.name || ''));
  if (named) return named[1];
  const b = balanceOf(d.exercises);
  if (!b.total) return null;
  if (b.strength < b.total * 0.25) return 'core';
  if (b.upper >= b.strength * 0.7) {
    if (b.push >= b.upper * 0.7) return 'push';
    if (b.pull >= b.upper * 0.7) return 'pull';
    return 'upper';
  }
  if (b.legs >= b.strength * 0.7) return 'legs';
  return 'fullbody';
}
function dayType(d) { return (d.type && DAY_TYPE_LABEL[d.type]) ? d.type : autoDayType(d); }

const fmtSets = (n) => (Math.round(n * 10) / 10).toString();

// Stacked bar + legend of sets per region.
function balanceBarHtml(b) {
  if (!b.total) return '<div class="bal-empty">Add exercises to see the balance.</div>';
  const used = REGIONS.filter((x) => b[x.key] > 0);
  return `
    <div class="bal-bar" role="img" aria-label="${used.map((x) => `${x.label} ${fmtSets(b[x.key])} sets`).join(', ')}">
      ${used.map((x) => `<span class="bal-seg bal-${x.key}" style="flex:${b[x.key]}"></span>`).join('')}
    </div>
    <div class="bal-legend">${used.map((x) => `<span><i class="bal-dot bal-${x.key}"></i>${x.label} <b>${fmtSets(b[x.key])}</b></span>`).join('')}</div>`;
}

// One-line verdict for a single day, judged against what kind of day it is.
function dayBalanceNote(d) {
  const b = balanceOf(d.exercises);
  const t = dayType(d);
  if (!b.total) return null;
  const types = userPlan.order.map((id) => dayType(userPlan.days[id]));
  const pp = (b.push && b.pull) ? Math.max(b.push, b.pull) / Math.min(b.push, b.pull) : Infinity;
  const posterior = (b.groups.Hamstrings || 0) + (b.groups.Glutes || 0);
  const quads = b.groups.Quads || 0;
  if (t === 'push') return types.some((x) => x === 'pull' || x === 'upper')
    ? { ok: true, text: 'Push day — your pull day balances it out.' }
    : { ok: false, text: 'Push day with no pull day in your plan — add one to protect your shoulders.' };
  if (t === 'pull') return types.some((x) => x === 'push' || x === 'upper')
    ? { ok: true, text: 'Pull day — your push day balances it out.' }
    : { ok: true, text: 'Pull day. Pulling more than pushing is kind to shoulders.' };
  if (t === 'upper' || t === 'fullbody') {
    if (b.upper >= 4 && pp > 1.5) return { ok: false, text: `${b.push > b.pull ? 'Push' : 'Pull'}-heavy: ${fmtSets(Math.max(b.push, b.pull))} vs ${fmtSets(Math.min(b.push, b.pull))} sets. Even them up for a balanced session.` };
    if (t === 'fullbody' && b.legs < b.strength * 0.2) return { ok: false, text: 'Light on legs for a full-body day.' };
    if (t === 'fullbody' && b.upper < b.strength * 0.2) return { ok: false, text: 'Light on upper body for a full-body day.' };
    return { ok: true, text: 'Well balanced across the body.' };
  }
  if (t === 'legs' || t === 'lower') {
    if (quads && posterior && (quads / posterior > 2)) return { ok: false, text: 'Quad-heavy — add a hamstring or glute move (bridge, curl, hinge).' };
    if (quads && !posterior) return { ok: false, text: 'No hamstring or glute work — add a bridge, curl or hinge.' };
    if (posterior && !quads) return { ok: false, text: 'No quad work — add a press, squat or step-up.' };
    return { ok: true, text: 'Front and back of the legs evenly worked.' };
  }
  return { ok: true, text: 'Core & conditioning day.' };
}

// Whole-plan (weekly) checks.
function planBalance() {
  const all = userPlan.order.flatMap((id) => userPlan.days[id].exercises || []);
  const b = balanceOf(all);
  const protect = currentProfile().protect || [];
  const checks = [];
  if (b.push || b.pull) {
    const ratio = b.push ? b.pull / b.push : Infinity;
    if (!b.pull) checks.push({ ok: false, title: 'Push vs pull', text: `${fmtSets(b.push)} push sets and no pulling. Add rows or pulldowns — they protect your shoulders.` });
    else if (!b.push) checks.push({ ok: false, title: 'Push vs pull', text: `${fmtSets(b.pull)} pull sets and no pushing. Add a press for chest and triceps.` });
    else if (ratio < 0.8) checks.push({ ok: false, title: 'Push vs pull', text: `Push-heavy: ${fmtSets(b.push)} push vs ${fmtSets(b.pull)} pull sets. Add about ${Math.ceil(b.push - b.pull)} pull sets.` });
    else if (ratio > 1.6) checks.push({ ok: false, title: 'Push vs pull', text: `Pull-heavy: ${fmtSets(b.pull)} pull vs ${fmtSets(b.push)} push sets. Fine for shoulders; add pushing if you want more chest.` });
    else checks.push({ ok: true, title: 'Push vs pull', text: `Even: ${fmtSets(b.push)} push and ${fmtSets(b.pull)} pull sets.` });
  }
  if (b.strength) {
    const lr = b.upper ? b.legs / b.upper : Infinity;
    if (!b.legs) checks.push({ ok: false, title: 'Upper vs lower', text: 'No leg work in your plan.' });
    else if (!b.upper) checks.push({ ok: false, title: 'Upper vs lower', text: 'No upper-body work in your plan.' });
    else if (lr < 0.5) checks.push({ ok: false, title: 'Upper vs lower', text: `Upper-heavy: ${fmtSets(b.upper)} upper vs ${fmtSets(b.legs)} leg sets.` });
    else if (lr > 2) checks.push({ ok: false, title: 'Upper vs lower', text: `Leg-heavy: ${fmtSets(b.legs)} leg vs ${fmtSets(b.upper)} upper sets.` });
    else checks.push({ ok: true, title: 'Upper vs lower', text: `${fmtSets(b.upper)} upper and ${fmtSets(b.legs)} leg sets.` });
  }
  const quads = b.groups.Quads || 0, post = (b.groups.Hamstrings || 0) + (b.groups.Glutes || 0);
  if (quads || post) {
    const qr = post ? quads / post : Infinity;
    if (!post) checks.push({ ok: false, title: 'Front vs back of legs', text: 'No hamstring or glute work. Add bridges, curls or hinges — good for knees.' });
    else if (!quads) checks.push({ ok: false, title: 'Front vs back of legs', text: 'No quad work. Add a leg press, squat or step-up.' });
    else if (qr > 1.8) checks.push({ ok: false, title: 'Front vs back of legs', text: `Quad-heavy: ${fmtSets(quads)} quad vs ${fmtSets(post)} hamstring/glute sets.` });
    else if (qr < 0.5) checks.push({ ok: false, title: 'Front vs back of legs', text: `Posterior-heavy: ${fmtSets(post)} hamstring/glute vs ${fmtSets(quads)} quad sets.` });
    else checks.push({ ok: true, title: 'Front vs back of legs', text: `${fmtSets(quads)} quad and ${fmtSets(post)} hamstring/glute sets.` });
  }
  checks.push(b.core >= 3
    ? { ok: true, title: 'Core', text: `${fmtSets(b.core)} core sets a week.` }
    : { ok: false, title: 'Core', text: b.core ? `Only ${fmtSets(b.core)} core sets — aim for 3 or more.` : 'No core work — add planks, dead bugs or Pallof presses.' });
  const major = ['Chest', 'Back', 'Shoulders', 'Quads', 'Hamstrings', 'Glutes'];
  const missing = major.filter((g) => !b.groups[g] && !(g === 'Shoulders' && protect.includes('shoulders')));
  if (missing.length) checks.push({ ok: false, title: 'Gaps', text: `Not trained: ${joinAreas(missing)}.` });
  const bad = checks.filter((c) => !c.ok).length;
  const verdict = !b.total ? null : bad === 0 ? 'Balanced' : bad === 1 ? 'Mostly balanced' : 'Needs attention';
  return { b, checks, bad, verdict };
}

function renderBalance() {
  const pb = planBalance();
  const dayRows = userPlan.order.map((id) => {
    const d = userPlan.days[id];
    const t = dayType(d);
    const note = dayBalanceNote(d);
    return `
      <div class="stat bal-day">
        <div class="bal-day-head"><b>${escapeHtml(d.name)}</b>${t ? `<span class="dc-type">${DAY_TYPE_LABEL[t]}</span>` : ''}</div>
        ${balanceBarHtml(balanceOf(d.exercises))}
        ${note && note.text ? `<div class="bal-note ${note.ok ? 'ok' : 'warn'}">${note.ok ? '✓' : '⚠'} ${escapeHtml(note.text)}</div>` : ''}
      </div>`;
  }).join('');
  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1;flex-direction:column;align-items:flex-start;gap:0">
        <div class="wk-title">Plan balance</div>
        <div class="wk-sub">Sets per week across all your days</div>
      </div>
    </header>
    ${pb.verdict ? `<div class="bal-verdict ${pb.bad ? (pb.bad === 1 ? 'mid' : 'warn') : 'ok'}">${pb.bad ? '⚖' : '✓'} ${pb.verdict}</div>` : ''}
    <div class="stat" style="padding:16px">${balanceBarHtml(pb.b)}</div>
    <div class="section-title">Checks</div>
    <div class="stat" style="padding:4px 16px">
      ${pb.checks.map((c) => `<div class="bal-check"><span class="bal-ic ${c.ok ? 'ok' : 'warn'}">${c.ok ? '✓' : '!'}</span><div><b>${c.title}</b><div class="bal-ct">${escapeHtml(c.text)}</div></div></div>`).join('')}
    </div>
    <div class="section-title">By day</div>
    ${dayRows}
    <p class="center muted mt16" style="font-size:12px">Counted from the sets in your plan. A push or pull day is meant to be one-sided — what matters is the week as a whole.</p>
    ${tabBar('home')}
  `;
  $('[data-back]').addEventListener('click', renderHome);
  wireTabs();
}

let homeFilter = 'all';
// Filter chips: only types present in the plan (Upper/Lower also appear as
// umbrellas when they'd group more than one kind of day).
function typeChipsHtml() {
  const types = userPlan.order.map((id) => dayType(userPlan.days[id])).filter(Boolean);
  if (userPlan.order.length < 2) return '';
  const present = new Set(types);
  const count = (k) => types.filter((t) => TYPE_FILTER[k].includes(t)).length;
  const keys = DAY_TYPES.map((t) => t.key).filter((k) => {
    if (present.has(k)) return true;
    if (k === 'upper') return ['push', 'pull'].filter((x) => present.has(x)).length > 1;
    return false;
  });
  if (!keys.includes(homeFilter) && homeFilter !== 'all') homeFilter = 'all';
  if (keys.length < 2) return '';
  return `<div class="lib-chips" role="group" aria-label="Filter by workout type">
      <button class="lib-chip ${homeFilter === 'all' ? 'on' : ''}" data-typef="all">All <span>${types.length}</span></button>
      ${keys.map((k) => `<button class="lib-chip ${homeFilter === k ? 'on' : ''}" data-typef="${k}">${DAY_TYPE_LABEL[k]} <span>${count(k)}</span></button>`).join('')}
    </div>`;
}
function planBalanceCardHtml() {
  const pb = planBalance();
  if (!pb.verdict) return '';
  const first = pb.checks.find((c) => !c.ok);
  return `<button class="stat bal-card" data-balance>
      <div class="bal-card-head"><span>⚖ Plan balance</span><span class="bal-pill ${pb.bad ? (pb.bad === 1 ? 'mid' : 'warn') : 'ok'}">${pb.verdict}</span></div>
      ${balanceBarHtml(pb.b)}
      <div class="bal-ct">${first ? escapeHtml(first.text) : 'Push, pull, legs and core are evenly covered across your week.'} <b style="color:var(--accent)">Details ›</b></div>
    </button>`;
}
function dayCardsHtml(suggestedId) {
  const want = homeFilter !== 'all' && TYPE_FILTER[homeFilter];
  const ids = userPlan.order.filter((id) => !want || want.includes(dayType(userPlan.days[id])));
  if (!ids.length) return `<div class="empty">No ${escapeHtml(DAY_TYPE_LABEL[homeFilter] || '')} workouts in your plan.</div>`;
  return ids.map((id) => {
    const d = userPlan.days[id];
    const sug = id === suggestedId;
    const t = dayType(d);
    return `
      <div class="day-card ${sug ? 'suggested' : ''}">
        <button class="dc-hit" data-start="${id}" aria-label="Start ${escapeHtml(d.name)}">
          <span class="badge">${escapeHtml(d.name[0])}</span>
          <span class="dc-text">
            <div class="dc-name">${escapeHtml(d.name)}${sug ? ' <span class="dc-tag">Suggested</span>' : ''}</div>
            <div class="dc-sub">${escapeHtml(d.subtitle || '')}</div>
            <div class="dc-meta">${t ? `<span class="dc-type">${DAY_TYPE_LABEL[t]}</span>` : ''}${d.day ? escapeHtml(d.day) + ' · ' : ''}${d.exercises.length} exercise${d.exercises.length === 1 ? '' : 's'}</div>
          </span>
          <span class="dc-go">Start ›</span>
        </button>
        <button class="dc-edit" data-editday="${id}" aria-label="Edit ${escapeHtml(d.name)}">✎</button>
        <button class="dc-peek" data-peek="${id}" aria-expanded="false">Show exercises ▾</button>
        <div class="dc-list" data-peeklist="${id}" hidden>
          ${dayPreviewHtml(d)}
        </div>
      </div>`;
  }).join('');
}
function progCardHtml(p) {
  return `
      <div class="prog-card">
        <div class="prog-i">⬆</div>
        <div class="prog-main">
          <div class="prog-name">${escapeHtml(p.name)}</div>
          <div class="prog-detail">${escapeHtml(p.detail)}</div>
        </div>
        <div class="prog-next">${escapeHtml(p.label)}</div>
      </div>`;
}

// Nudge a backup once there's something worth losing and it's been a week.
function backupDue() {
  if (history.length < 3) return false;
  return !settings.lastBackupAt || Date.now() - settings.lastBackupAt > 7 * 864e5;
}

function statGridHtml() {
  const s = stats();
  return `
    <div class="stat-grid">
      <div class="stat accent"><div class="num">${s.total}</div><div class="lbl">Workouts</div></div>
      <div class="stat"><div class="num">${s.thisWeek}</div><div class="lbl">This week</div></div>
      <div class="stat blue"><div class="num">${s.streak}</div><div class="lbl">Day streak</div></div>
      <div class="stat"><div class="num">${fmtVol(s.totalVol)}</div><div class="lbl">Total ${settings.unit} lifted</div></div>
      <div class="stat wide"><div class="num">${fmtDuration(s.totalTime)}</div><div class="lbl">Total time trained</div></div>
    </div>`;
}

/* ================================================================== *
 * TAB: Home — choose today's workout (all days listed, suggested tagged)
 * ================================================================== */
function renderHome() {
  const activeDay = active && userPlan.days[active.dayId];
  const resumeHtml = active ? `
    <div class="resume">
      <div>
        <div class="r-title">Workout in progress</div>
        <div class="r-sub">${escapeHtml(activeDay ? activeDay.name : active.dayName)} · started ${fmtDate(active.startedAt)}</div>
      </div>
      <button class="btn" data-resume>Resume</button>
    </div>` : '';

  const sugId = suggestedDayId();
  const sug = userPlan.days[sugId];

  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <h1><span class="logo" style="color:var(--accent)">${LOGO_SVG}</span> Lift Tracker</h1>
      <div class="header-actions">
        <button class="icon-btn profile-chip" data-profiles aria-label="Profiles">${avatarInner(currentProfile())}</button>
        <button class="icon-btn" data-timer aria-label="Rest timer">⏱</button>
        <button class="icon-btn" data-settings aria-label="Settings">⚙</button>
      </div>
    </header>

    ${resumeHtml}
    ${backupDue() ? `<div class="backup-note"><div><b>Back up your workouts</b><div class="sr-sub">They only live on this phone. Save a copy to Files or iCloud.</div></div><button class="btn btn-ghost" data-backup>Back up</button></div>` : ''}
    <div class="section-title" style="margin-top:0">Your stats</div>
    ${statGridHtml()}

    <div class="hero" style="margin-top:24px">
      <div class="hero-date">${new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      <h2 class="hero-title">Choose today's <span>workout</span></h2>
      ${sug ? `<p class="hero-sub">Suggested: <b>${escapeHtml(sug.name)}</b> — the day you trained least recently. Tap any day to start.</p>` : ''}
    </div>
    ${currentProfile().conditions ? `<div class="cond-note"><b>Note:</b> ${escapeHtml(currentProfile().conditions)} — train accordingly and follow your clinician's advice.</div>` : ''}

    ${typeChipsHtml()}
    <div id="day-cards">${dayCardsHtml(active ? null : sugId)}</div>
    <button class="btn btn-ghost btn-block mt8" data-customize>✎ Customize plan</button>
    ${planBalanceCardHtml()}
    ${tabBar('home')}
  `;

  $('[data-settings]').addEventListener('click', openSettings);
  $('[data-timer]').addEventListener('click', startStandaloneTimer);
  $('[data-profiles]').addEventListener('click', renderProfiles);
  document.querySelectorAll('[data-typef]').forEach((b) =>
    b.addEventListener('click', () => { homeFilter = b.dataset.typef; renderHome(); }));
  const balBtn = $('[data-balance]');
  if (balBtn) balBtn.addEventListener('click', renderBalance);
  document.querySelectorAll('[data-start]').forEach((b) =>
    b.addEventListener('click', () => startWorkout(b.dataset.start)));
  document.querySelectorAll('[data-editday]').forEach((b) =>
    b.addEventListener('click', () => renderDayEditor(b.dataset.editday)));
  document.querySelectorAll('[data-peek]').forEach((b) =>
    b.addEventListener('click', () => {
      const list = document.querySelector(`[data-peeklist="${b.dataset.peek}"]`);
      const open = list.hidden;
      list.hidden = !open;
      b.setAttribute('aria-expanded', String(open));
      b.textContent = open ? 'Hide exercises ▴' : 'Show exercises ▾';
    }));
  $('[data-customize]').addEventListener('click', renderPlanPicker);
  const backupBtn = $('[data-backup]');
  if (backupBtn) backupBtn.addEventListener('click', async () => { await exportData(); renderHome(); });
  const resumeBtn = $('[data-resume]');
  if (resumeBtn) resumeBtn.addEventListener('click', () => renderWorkout());
  wireTabs();
  syncWake();
}

/* ================================================================== *
 * TAB: Progress — stats, ready-to-progress, charts
 * ================================================================== */
function renderProgress() {
  const bests = personalBests();
  const bestNames = Object.keys(bests);
  const bestsHtml = bestNames.length ? `<div class="section-title">Personal bests</div><div class="stat" style="padding:8px 16px">${bestNames.map((n) => `
      <div class="pb-row">
        <span class="pb-name">${escapeHtml(n)}</span>
        <span class="pb-val">${bests[n].weight} <small>${settings.unit} × ${escapeHtml(String(bests[n].reps || '—'))}</small></span>
      </div>`).join('')}</div>` : '';
  const progs = allProgressions();
  const progHtml = progs.length ? `
    <div class="section-title">Ready to progress</div>
    ${progs.map(progCardHtml).join('')}` : '';

  const chartable = chartableExercises();
  if (chartEx == null || !chartable.includes(chartEx)) chartEx = chartable[0] || null;
  const volSeries = volumeSeries(10);
  const chartsHtml = history.length ? `
    <div class="stat" style="padding:16px 16px 8px">
      <div class="chart-cap">Workout volume <span class="muted">· last ${volSeries.length} session${volSeries.length > 1 ? 's' : ''}</span></div>
      ${svgBarChart(volSeries)}
    </div>
    ${chartEx ? `
    <div class="stat" style="padding:16px 16px 8px;margin-top:8px">
      <div class="chart-cap" style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <span id="chart-ex-label">${escapeHtml(metricLabel(chartEx))}</span>
        <select id="chart-ex" class="mini-select" aria-label="Choose exercise">
          ${chartable.map((n) => `<option value="${escapeHtml(n)}" ${n === chartEx ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
        </select>
      </div>
      <div id="chart-ex-body">${svgLineChart(exerciseSeries(chartEx))}</div>
    </div>` : ''}` : '<div class="empty">Log a few workouts to see your charts here.</div>';

  document.getElementById('app').innerHTML = `
    <header class="app-header"><h1>Progress</h1></header>
    ${chartsHtml}
    ${progHtml}
    ${bestsHtml}
    ${tabBar('progress')}
  `;

  const sel = $('#chart-ex');
  if (sel) sel.addEventListener('change', () => {
    chartEx = sel.value;
    $('#chart-ex-body').innerHTML = svgLineChart(exerciseSeries(chartEx));
    $('#chart-ex-label').textContent = metricLabel(chartEx);
  });
  wireTabs();
  syncWake();
}

/* ================================================================== *
 * TAB: History — sessions from the last 30 days
 * ================================================================== */
const HISTORY_DAYS = 30;
function renderHistory() {
  const cutoff = Date.now() - HISTORY_DAYS * 864e5;
  const recentList = history.filter((h) => h.date >= cutoff);
  const olderCount = history.length - recentList.length;
  const rows = recentList.map((h) => `
    <button class="hist-item" data-editsession="${h.id}">
      <div>
        <div class="h-day">${escapeHtml(userPlan.days[h.dayId] ? userPlan.days[h.dayId].name : h.dayName || 'Workout')}</div>
        <div class="h-date">${fmtDate(h.date)}${h.durationSec ? ' · ' + Math.round(h.durationSec / 60) + ' min' : ''}</div>
      </div>
      <div class="h-vol">
        <div class="v">${fmtVol(h.volume != null ? h.volume : sessionVolume(h))} ${settings.unit}</div>
        <div class="l">volume ›</div>
      </div>
    </button>
    ${canContinue(h) ? `<button class="btn btn-ghost btn-block hist-continue" data-continue="${h.id}">↺ Continue this workout</button>` : ''}`).join('');

  document.getElementById('app').innerHTML = `
    <header class="app-header"><h1>History</h1></header>
    <div class="section-title">Last ${HISTORY_DAYS} days · ${recentList.length} session${recentList.length === 1 ? '' : 's'}</div>
    ${rows || '<div class="empty">No workouts in the last 30 days. Pick one on the Home tab.</div>'}
    ${olderCount ? `<p class="center muted mt16" style="font-size:12px">${olderCount} older session${olderCount === 1 ? '' : 's'} not shown — still counted in Progress, and included in Export.</p>` : ''}
    ${tabBar('history')}
  `;

  document.querySelectorAll('[data-editsession]').forEach((b) =>
    b.addEventListener('click', () => renderSessionEditor(b.dataset.editsession)));
  document.querySelectorAll('[data-continue]').forEach((b) =>
    b.addEventListener('click', () => continueSession(b.dataset.continue)));
  wireTabs();
  syncWake();
}

/* ================================================================== *
 * TAB: You — profile, personal bests, settings
 * ================================================================== */
function renderYou() {
  const p = currentProfile();
  document.getElementById('app').innerHTML = `
    <header class="app-header"><h1>You</h1></header>

    <div class="you-card">
      <button class="you-av" data-av-pick aria-label="Change avatar">${avatarInner(p)}<span class="you-av-cam" aria-hidden="true">✎</span></button>
      <div class="you-info">
        <div class="you-name">${escapeHtml(p.name)}</div>
        <div class="you-sub">${escapeHtml([p.goal, (p.protect && p.protect.length) ? 'protecting ' + p.protect.join(', ') : ''].filter(Boolean).join(' · '))}</div>
        <div class="you-av-actions">
          <button class="text-btn" data-av-pick>${p.avatar ? 'Change avatar' : 'Choose avatar'}</button>
          ${p.avatar ? '<button class="text-btn" data-av-remove>Remove</button>' : ''}
        </div>
      </div>
    </div>

    <div class="section-title">Settings</div>
    <button class="btn btn-ghost btn-block" data-customize>✎ Customize plan</button>
    <button class="btn btn-ghost btn-block mt8" data-profiles>Profiles</button>
    <button class="btn btn-ghost btn-block mt8" data-settings>Preferences — theme, units, sounds…</button>

    <p class="center muted mt16" style="font-size:12px">Data is saved on this device only.</p>
    ${tabBar('you')}
  `;

  document.querySelectorAll('[data-av-pick]').forEach((b) => b.addEventListener('click', renderAvatarPicker));
  const rm = $('[data-av-remove]');
  if (rm) rm.addEventListener('click', () => { delete p.avatar; saveProfiles(); toast('Photo removed'); renderYou(); });
  $('[data-customize]').addEventListener('click', renderPlanPicker);
  $('[data-profiles]').addEventListener('click', renderProfiles);
  $('[data-settings]').addEventListener('click', openSettings);
  wireTabs();
  syncWake();
}

/* ================================================================== *
 * Avatar picker — built-in library, photo upload, or initial
 * ================================================================== */
function renderAvatarPicker() {
  const p = currentProfile();
  const grid = AVATAR_LIBRARY.map(([e, c]) => {
    const v = emojiAvatar(e, c);
    return `<button class="avp-item ${p.avatar === v ? 'on' : ''}" data-av="${escapeHtml(v)}" style="background:${c}33" aria-label="Avatar ${e}">${e}</button>`;
  }).join('');
  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1"><div class="wk-title">Choose avatar</div></div>
    </header>
    <div class="avp-current"><span class="you-av">${avatarInner(p)}</span></div>
    <div class="section-title">Pick one</div>
    <div class="avp-grid">${grid}</div>
    <div class="section-title">Or</div>
    <label class="btn btn-ghost btn-block" for="av-file">📷 Upload a photo</label>
    <input type="file" id="av-file" accept="image/*" hidden />
    <button class="btn btn-ghost btn-block mt8" data-av-initial>Use my initial (${initialOf(p)})</button>
  `;
  const done = (msg) => { saveProfiles(); toast(msg); renderYou(); };
  $('[data-back]').addEventListener('click', renderYou);
  document.querySelectorAll('[data-av]').forEach((b) =>
    b.addEventListener('click', () => { p.avatar = b.dataset.av; done('Avatar updated'); }));
  $('[data-av-initial]').addEventListener('click', () => { delete p.avatar; done('Using your initial'); });
  $('#av-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try { p.avatar = await resizeAvatar(file); done('Photo updated'); }
    catch (err) { toast("Couldn't read that image — try another photo"); }
  });
}

/* ================================================================== *
 * Warm-up rotation — a different warm-up each session, cycling back to
 * the first at the start of each new week ("repeats once the week is over").
 * ================================================================== */
function weekKey(d = new Date()) {
  const x = new Date(d);
  const dow = (x.getDay() + 6) % 7;   // Monday = 0
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - dow);       // back to this week's Monday
  return x.toISOString().slice(0, 10);
}
function nextWarmupIndex() {
  const wk = weekKey();
  const st = load(KEY.warmup, { weekKey: wk, count: 0 });
  if (st.weekKey !== wk) { st.weekKey = wk; st.count = 0; }   // new week -> restart
  const idx = st.count % WARMUPS.length;
  st.count += 1;
  save(KEY.warmup, st);
  return idx;
}

/* ================================================================== *
 * Start / build a workout session
 * ================================================================== */
function startWorkout(dayId) {
  if (active && active.dayId !== dayId) {
    if (!confirm('You have an unfinished workout. Discard it and start a new one?')) return;
  }
  unlockAudio();   // this tap lets the timer/hydration sounds play later
  const day = userPlan.days[dayId];
  active = {
    id: uid(),
    dayId,
    dayName: day.name,
    startedAt: Date.now(),
    rest: settings.rest,
    warmup: JSON.parse(JSON.stringify(day.warmup || [])),
    stretch: JSON.parse(JSON.stringify(day.stretch || [])),
    preType: day.preType || 'warmup',
    postType: day.postType || 'stretch',
    exercises: day.exercises.map((ex) => ({
      name: ex.name,
      target: `${ex.sets} × ${ex.reps}`,
      reps: ex.reps,
      notes: ex.notes,
      tracks: ex.tracks,
      group: ex.group,   // superset membership (carried from the plan)
      sets: Array.from({ length: ex.sets }, () => {
        const prev = last[ex.name];
        return {
          weight: prev ? prev.weight : '',
          reps: '',
          done: false,
        };
      }),
    })),
  };
  save(KEY.active, active);
  renderWorkout();
}

/* ================================================================== *
 * VIEW: Active workout
 * ================================================================== */
function renderWorkout() {
  if (!active) return renderHome();

  const day = userPlan.days[active.dayId] || { name: active.dayName, day: '', subtitle: '' };

  const restChips = [60, 90, 120, 180].map((n) =>
    `<button class="chip ${active.rest === n ? 'active' : ''}" data-rest="${n}">${n}s</button>`
  ).join('') + `<button class="chip ${!REST_PRESETS.includes(active.rest) && active.rest ? 'active' : ''}" data-rest-custom>${!REST_PRESETS.includes(active.rest) ? active.rest + 's' : '···'}</button>`;

  // Pre / post workout segment: a collapsible section with a timer on each move.
  // The heading reflects the chosen type (warm-up / stretch / cardio); 'off' or
  // an empty list renders nothing.
  const routineSection = (kind, type, when) => {
    const meta = SEGMENT_META[type] || SEGMENT_META.warmup;
    const moves = active[kind] || [];
    if (type === 'off' || !moves.length) return '';
    const total = moves.reduce((n, m) => n + (Number(m.secs) || 0), 0);
    const items = moves.map((m, i) => `
      <li class="rt-move">
        <button class="rt-go" data-routine="${kind}" data-i="${i}" data-secs="${Number(m.secs) || 30}">▶ ${Number(m.secs) || 30}s</button>
        <span class="rt-move-name">${escapeHtml(m.name || 'Move')}</span>
      </li>`).join('');
    return `
      <details class="warmup routine">
        <summary><span class="wu-i">▲</span> ${meta.icon} ${meta.label} <span class="rt-when">${when}</span> · ${moves.length} ${moves.length === 1 ? 'move' : 'moves'} · ${fmtElapsed(total)} <span style="margin-left:auto;color:var(--text-faint);font-size:12px;font-weight:500">tap to expand</span></summary>
        <ul class="rt-list">${items}</ul>
      </details>`;
  };
  const warmup = routineSection('warmup', active.preType || 'warmup', 'before');
  const cooldown = routineSection('stretch', active.postType || 'stretch', 'after');

  const exCardHtml = (ex, ei) => {
    const allDone = ex.sets.every((s) => s.done);
    const isTime = ex.tracks === 'time';
    const hideWeight = ex.tracks === 'bodyweight';
    const repsLabel = isTime ? 'Secs/Reps' : 'Reps';
    const prev = last[ex.name];

    const prog = progressionFor(ex.name);
    const progHint = prog ? (prog.hold
      ? `<div class="prog-hint hold">⚠ ${escapeHtml(prog.detail)}</div>`
      : (prog.track === 'weight'
        ? `<button class="prog-hint" data-applyprog="${ei}" data-progval="${prog.next}">⬆ Ready to progress — tap to load <b>${prog.next} ${settings.unit}</b></button>`
        : `<div class="prog-hint static">⬆ Ready to progress — aim for <b>${escapeHtml(prog.label.replace('Try ', ''))}</b></div>`)) : '';

    const rows = ex.sets.map((set, si) => `
      <div class="set-row ${set.done ? 'done' : ''}" data-ex="${ei}" data-set="${si}">
        <div class="set-n">${si + 1}</div>
        <div class="field ${hideWeight ? 'hide-weight' : ''}">
          <input type="number" inputmode="decimal" step="0.5" placeholder="${hideWeight ? 'BW' : '0'}"
                 value="${set.weight}" data-field="weight" aria-label="Weight set ${si + 1}" />
          <span class="unit">${settings.unit}</span>
        </div>
        <div class="field">
          <input type="number" inputmode="numeric" placeholder="0"
                 value="${set.reps}" data-field="reps" aria-label="Reps set ${si + 1}" />
          <span class="unit">${isTime ? 'sec' : 'reps'}</span>
        </div>
        <button class="set-check ${set.done ? 'on' : ''}" data-check aria-label="Complete set ${si + 1}">✓</button>
        <button class="set-del" data-delset aria-label="Delete set ${si + 1}">✕</button>
      </div>
      <div class="felt" data-ex="${ei}" data-set="${si}"${set.done ? '' : ' style="display:none"'}>
        <div class="felt-q">How did it feel?</div>
        <div class="seg3">
          <button class="s3 easy ${set.feel === 'easy' ? 'on' : ''}" data-feel="easy">Easy</button>
          <button class="s3 ok ${set.feel === 'ok' ? 'on' : ''}" data-feel="ok">Just right</button>
          <button class="s3 hard ${set.feel === 'hard' ? 'on' : ''}" data-feel="hard">Hard</button>
        </div>
        ${settings.recordPain ? `<div class="felt-q">Any pain?</div>
        <button class="painflag ${set.pain ? 'on' : ''}" data-pain><span class="dotx"></span> ${set.pain ? 'Pain flagged' : 'Flag pain'}</button>` : ''}
      </div>`).join('');

    return `
      <div class="exercise ${allDone ? 'done-all' : ''}">
        <div class="ex-head">
          <div class="ex-title-row">
            <span class="ex-name">${escapeHtml(ex.name)}</span>
            <span class="ex-target">${escapeHtml(ex.target)}</span>
          </div>
          ${ex.notes ? `<div class="ex-note">${escapeHtml(ex.notes)}</div>` : ''}
          <a class="howto" href="${howToUrl(ex.name)}" target="_blank" rel="noopener">How to perform ▸</a>
        </div>
        ${progHint}
        <div class="set-head"><span>#</span><span>${hideWeight ? 'Load' : 'Weight'}</span><span>${repsLabel}</span><span>✓</span><span></span></div>
        <div class="sets" data-sets="${ei}">
          ${rows}
          <button class="add-set" data-addset="${ei}">+ Add set</button>
        </div>
        ${prev ? `<div class="last-hint">Last time: <b>${prev.weight || 'BW'} ${prev.weight ? settings.unit : ''}</b>${prev.reps ? ' × ' + escapeHtml(String(prev.reps)) : ''}</div>` : ''}
        <div class="ex-actions">
          <button class="mini-btn" data-upex="${ei}" ${ei === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
          <button class="mini-btn" data-downex="${ei}" ${ei === active.exercises.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
          <button class="ex-action" data-swapex="${ei}">⇄ Swap</button>
          <button class="ex-action danger" data-removeex="${ei}">✕ Remove</button>
        </div>
      </div>`;
  };

  // Render exercises, wrapping consecutive same-group ones in a superset block.
  // Between adjacent exercises show a link/unlink connector so supersets can be
  // formed or broken mid-session (this workout only).
  const linkConnector = (i) => `<div class="link-row"><button class="link-btn ghost" data-wklink="${i}">+ Link as superset</button></div>`;
  const unlinkConnector = (i) => `<div class="link-row linked"><button class="link-btn" data-wkunlink="${i}">⛓ tap to unlink</button></div>`;
  let exBlocks = '';
  for (let bi = 0; bi < active.exercises.length;) {
    const g = active.exercises[bi].group;
    const run = [];
    let bj = bi;
    while (g && bj < active.exercises.length && active.exercises[bj].group === g) { run.push(bj); bj++; }
    if (run.length >= 2) {
      let inner = '';
      run.forEach((ei, idx) => {
        inner += exCardHtml(active.exercises[ei], ei);
        if (idx < run.length - 1) inner += unlinkConnector(ei);
      });
      exBlocks += `<div class="superset"><div class="superset-hd">⛓ Superset · no rest between</div>${inner}</div>`;
      bi = bj;
    } else {
      exBlocks += exCardHtml(active.exercises[bi], bi);
      bi += 1;
    }
    // Connector to the next top-level item (always a "link" — same-group runs
    // are already captured inside a block above).
    if (bi < active.exercises.length) exBlocks += linkConnector(bi - 1);
  }

  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1;flex-direction:column;align-items:flex-start;gap:0">
        <div class="wk-title">${escapeHtml(day.name)}</div>
        <div class="wk-sub">${day.day ? escapeHtml(day.day) + ' · ' : ''}${escapeHtml(day.subtitle || '')}</div>
      </div>
      <div class="wk-elapsed" id="wk-elapsed" aria-label="Elapsed workout time">0:00</div>
    </header>

    <div class="wk-timerbar">
      <div class="tb-label">Rest timer<br><b>${active.rest}s</b> between sets</div>
      <div class="rest-chips">${restChips}</div>
    </div>

    ${warmup}
    ${exBlocks}

    <button class="btn btn-ghost btn-block" data-addexercise>+ Add exercise</button>

    ${cooldown}

    <div class="finish-bar">
      <button class="btn btn-ghost" data-discard style="flex:0 0 auto">Discard</button>
      <button class="btn btn-block btn-lg" data-finish>Finish workout</button>
    </div>
  `;

  wireWorkout();
  startWorkoutClock();
  syncWake();   // keep the screen awake for the whole session
}

/* ------------------------------------------------------------------ *
 * Workout clock — ticks once a second while the workout view is open.
 * Updates the elapsed display and drives hydration reminders. It stops
 * itself when the workout view is gone (element missing / no active).
 * ------------------------------------------------------------------ */
let workoutClock = 0;
function startWorkoutClock() {
  clearInterval(workoutClock);
  const tickClock = () => {
    const el = document.getElementById('wk-elapsed');
    if (!el || !active) { clearInterval(workoutClock); return; }
    el.textContent = fmtElapsed((Date.now() - active.startedAt) / 1000);
    maybeHydrate();
  };
  tickClock();
  workoutClock = setInterval(tickClock, 1000);
}

/* ------------------------------------------------------------------ *
 * Hydration reminders — nudge to drink water every N minutes during a
 * workout. Scheduled off `active.hydrationNext` so it survives reloads.
 * ------------------------------------------------------------------ */
function maybeHydrate() {
  if (!active) return;
  if (!settings.hydration) { active.hydrationNext = null; return; }
  const intervalMs = (settings.hydrationMin || 15) * 60000;
  if (!active.hydrationNext) {          // (re)start the schedule from now
    active.hydrationNext = Date.now() + intervalMs;
    save(KEY.active, active);
    return;
  }
  if (Date.now() >= active.hydrationNext) {
    active.hydrationNext = Date.now() + intervalMs;
    save(KEY.active, active);
    hydrationNudge();
  }
}

function hydrationNudge() {
  toast('💧 Time to drink some water', 3200);
  soundHydration();
  vibrate([120, 80, 120]);
}

function wireWorkout() {
  $('[data-back]').addEventListener('click', () => { save(KEY.active, active); renderHome(); });

  // rest presets
  document.querySelectorAll('[data-rest]').forEach((b) =>
    b.addEventListener('click', () => { setRest(num(b.dataset.rest)); }));
  const customBtn = $('[data-rest-custom]');
  if (customBtn) customBtn.addEventListener('click', () => {
    const v = prompt('Rest interval in seconds:', active.rest);
    if (v == null) return;
    const n = Math.max(5, Math.min(900, Math.round(num(v))));
    if (n) setRest(n);
  });

  // inputs
  document.querySelectorAll('.set-row input').forEach((inp) => {
    inp.addEventListener('input', onFieldInput);
    inp.addEventListener('blur', () => save(KEY.active, active));
  });

  // warm-up / stretch move timers — tap ▶ to run that move's countdown
  document.querySelectorAll('[data-routine]').forEach((b) =>
    b.addEventListener('click', () => { unlockAudio(); startTimer(num(b.dataset.secs)); }));

  // check buttons
  document.querySelectorAll('[data-check]').forEach((b) =>
    b.addEventListener('click', onCheck));

  // per-set effort ladder — Easy / Just right / Hard (tap again to clear)
  document.querySelectorAll('.felt .s3').forEach((b) =>
    b.addEventListener('click', (e) => {
      const wrap = e.target.closest('.felt');
      const ei = num(wrap.dataset.ex), si = num(wrap.dataset.set);
      const val = e.target.dataset.feel;
      const set = active.exercises[ei].sets[si];
      set.feel = (set.feel === val ? '' : val);
      save(KEY.active, active);
      wrap.querySelectorAll('.s3').forEach((x) => x.classList.toggle('on', x.dataset.feel === set.feel));
    }));

  // optional pain flag (separate from the effort ladder; shown only when enabled)
  document.querySelectorAll('.felt [data-pain]').forEach((b) =>
    b.addEventListener('click', (e) => {
      const wrap = e.target.closest('.felt');
      const ei = num(wrap.dataset.ex), si = num(wrap.dataset.set);
      const set = active.exercises[ei].sets[si];
      set.pain = !set.pain;
      save(KEY.active, active);
      b.classList.toggle('on', set.pain);
      b.innerHTML = `<span class="dotx"></span> ${set.pain ? 'Pain flagged' : 'Flag pain'}`;
    }));

  // add set
  document.querySelectorAll('[data-addset]').forEach((b) =>
    b.addEventListener('click', () => addSet(num(b.dataset.addset))));

  // delete a set
  document.querySelectorAll('[data-delset]').forEach((b) =>
    b.addEventListener('click', (e) => {
      const row = e.target.closest('.set-row');
      delSet(num(row.dataset.ex), num(row.dataset.set));
    }));

  // reorder an exercise within the workout
  document.querySelectorAll('[data-upex]').forEach((b) =>
    b.addEventListener('click', () => moveActiveEx(num(b.dataset.upex), -1)));
  document.querySelectorAll('[data-downex]').forEach((b) =>
    b.addEventListener('click', () => moveActiveEx(num(b.dataset.downex), +1)));

  // link / unlink supersets mid-session
  document.querySelectorAll('[data-wklink]').forEach((b) =>
    b.addEventListener('click', () => linkActiveEx(num(b.dataset.wklink))));
  document.querySelectorAll('[data-wkunlink]').forEach((b) =>
    b.addEventListener('click', () => unlinkActiveEx(num(b.dataset.wkunlink))));

  // swap / remove an exercise (this session only)
  document.querySelectorAll('[data-swapex]').forEach((b) =>
    b.addEventListener('click', () => renderSessionPicker('swap', num(b.dataset.swapex))));
  document.querySelectorAll('[data-removeex]').forEach((b) =>
    b.addEventListener('click', (e) => armThen(e.target, '✕ Remove?', () => {
      active.exercises.splice(num(e.target.dataset.removeex), 1);
      normalizeGroups(active.exercises);
      save(KEY.active, active);
      renderWorkout();
      toast('Exercise removed');
    })));
  $('[data-addexercise]').addEventListener('click', () => renderSessionPicker('add'));

  // apply a progression suggestion — load the new weight into unfinished sets
  document.querySelectorAll('[data-applyprog]').forEach((b) =>
    b.addEventListener('click', () => {
      const ei = num(b.dataset.applyprog);
      const val = b.dataset.progval;
      active.exercises[ei].sets.forEach((s) => { if (!s.done) s.weight = val; });
      save(KEY.active, active);
      renderWorkout();
      toast(`Loaded ${val} ${settings.unit}`);
    }));

  $('[data-finish]').addEventListener('click', finishWorkout);
  $('[data-discard]').addEventListener('click', discardWorkout);
}

function setRest(n) {
  active.rest = n;
  save(KEY.active, active);
  // update just the bar + chips without full re-render if timer not open
  renderWorkout();
}

function onFieldInput(e) {
  const row = e.target.closest('.set-row');
  const ei = num(row.dataset.ex), si = num(row.dataset.set);
  const field = e.target.dataset.field;
  active.exercises[ei].sets[si][field] = e.target.value;
  // debounce-ish save
  save(KEY.active, active);
}

function onCheck(e) {
  const row = e.target.closest('.set-row');
  const ei = num(row.dataset.ex), si = num(row.dataset.set);
  const set = active.exercises[ei].sets[si];
  set.done = !set.done;

  if (set.done) {
    // if reps empty, seed from target number if it starts with a digit
    if (!set.reps) {
      const ex = active.exercises[ei];
      const m = String(ex.reps).match(/\d+/);
      if (m) set.reps = m[0];
    }
    row.classList.add('done');
    e.target.classList.add('on');
    // update the inputs' displayed values if we seeded reps
    const repsInput = row.querySelector('[data-field="reps"]');
    if (repsInput && !repsInput.value) repsInput.value = set.reps;
    save(KEY.active, active);
    unlockAudio();
    // Superset smart-rest: if the next exercise is in the same group, no rest —
    // go straight into it. Only rest after the last move in the group.
    const cur = active.exercises[ei];
    const next = active.exercises[ei + 1];
    if (cur.group && next && next.group === cur.group) {
      toast(`⛓ Straight into ${next.name} — no rest`);
    } else {
      startTimer(active.rest);
    }
  } else {
    row.classList.remove('done');
    e.target.classList.remove('on');
    save(KEY.active, active);
  }

  // reveal the "how did it feel?" tags once the set is marked done
  const feelEl = row.nextElementSibling;
  if (feelEl && feelEl.classList.contains('felt')) feelEl.style.display = set.done ? '' : 'none';

  // mark exercise done-all styling
  const exEl = row.closest('.exercise');
  const allDone = active.exercises[ei].sets.every((s) => s.done);
  exEl.classList.toggle('done-all', allDone);
}

function addSet(ei) {
  const ex = active.exercises[ei];
  const prevSet = ex.sets[ex.sets.length - 1];
  ex.sets.push({ weight: prevSet ? prevSet.weight : '', reps: '', done: false });
  save(KEY.active, active);
  renderWorkout();
}

function delSet(ei, si) {
  active.exercises[ei].sets.splice(si, 1);
  save(KEY.active, active);
  renderWorkout();
}

// Build an active-session exercise entry from a plan/library definition.
function buildActiveEx(def) {
  return {
    name: def.name,
    target: `${def.sets} × ${def.reps}`,
    reps: def.reps,
    notes: def.notes || '',
    tracks: def.tracks || 'weight',
    sets: Array.from({ length: def.sets || 3 }, () => {
      const prev = last[def.name];
      return { weight: prev ? prev.weight : '', reps: '', done: false };
    }),
  };
}

// Library picker used mid-workout. 'add' saves to the plan; 'swap' is today-only
// and opens pre-filtered to the same body part as the exercise being swapped.
function renderSessionPicker(mode, ei) {
  libTag = '';
  const title = mode === 'swap' ? 'Swap exercise' : 'Add exercise';
  const group = (mode === 'swap' && ei != null) ? groupForName(active.exercises[ei].name) : '';
  const initialQ = group;   // pre-filter swaps to the same muscle group
  const onPick = (e) => applySessionEx(mode, ei, e);
  const intro = mode === 'swap'
    ? (group
        ? `Swapping for today — showing <b>${escapeHtml(group)}</b> options to match. Clear the search to see everything.`
        : 'Pick a replacement for today only — your saved plan isn’t changed.')
    : 'Adds it to this workout and saves it to your plan for next time.';
  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1"><div class="wk-title">${title}</div></div>
    </header>
    <input id="lib-search" class="lib-search" type="search" autocomplete="off"
           placeholder="Search ${EXERCISE_LIBRARY.length} exercises…" value="${escapeHtml(initialQ)}" />
    <div class="lib-chips" id="lib-chips">${libChipsHtml()}</div>
    <p class="muted" style="font-size:12px;margin:0 2px 10px">${intro}${currentProfile().protect.length ? ' ⚠ marks moves that load a joint you’re protecting.' : ''}</p>
    <button class="btn btn-ghost btn-block" data-customex style="margin-bottom:12px">+ Add a custom exercise</button>
    <div id="lib-list">${libraryListHtml(initialQ)}</div>
  `;
  $('[data-back]').addEventListener('click', renderWorkout);
  $('[data-customex]').addEventListener('click', () => renderSessionCustom(mode, ei));
  wireLibrary(onPick);
}

function applySessionEx(mode, ei, def) {
  const built = buildActiveEx(def);
  if (mode === 'swap') {
    active.exercises[ei] = built;               // swap is today-only
  } else {
    active.exercises.push(built);
    // also keep it in the saved plan so it's there next time
    const day = userPlan.days[active.dayId];
    if (day) {
      day.exercises.push({ name: def.name, sets: def.sets, reps: def.reps, tracks: def.tracks, notes: def.notes || '' });
      savePlan();
    }
  }
  save(KEY.active, active);
  renderWorkout();
  toast(mode === 'swap' ? 'Swapped for today' : 'Added to your plan');
}

// Look up which body-part group a named exercise belongs to (library only).
function groupForName(name) {
  const e = EXERCISE_LIBRARY.find((x) => x.name === name);
  return e ? e.group : '';
}

// --- Supersets -------------------------------------------------------------
// A superset = 2+ CONSECUTIVE exercises that share the same `group` id.
// Normalize rebuilds ids so only maximal consecutive runs of length >= 2 keep
// an id; anything else (singletons, split runs after a reorder/delete) is
// cleared. Call after any structural change to an exercise list.
function normalizeGroups(arr) {
  let gi = 0;
  let i = 0;
  while (i < arr.length) {
    const g = arr[i].group;
    if (!g) { i += 1; continue; }
    let j = i;
    while (j < arr.length && arr[j].group === g) j += 1;
    if (j - i >= 2) {
      gi += 1;
      const id = 'g' + gi;
      for (let k = i; k < j; k += 1) arr[k].group = id;
    } else {
      arr[i].group = undefined;
    }
    i = j;
  }
}

// Mutate `arr`: merge the runs on either side of the i / i+1 boundary into one
// superset. Shared by the plan editor and the in-session workout.
function groupLink(arr, i) {
  if (i < 0 || i + 1 >= arr.length) return;
  const ga = arr[i].group;
  const gb = arr[i + 1].group;
  const id = ga || gb || ('g' + Date.now().toString(36));
  if (ga) { for (let k = i; k >= 0 && arr[k].group === ga; k -= 1) arr[k].group = id; }
  else arr[i].group = id;
  if (gb) { for (let k = i + 1; k < arr.length && arr[k].group === gb; k += 1) arr[k].group = id; }
  else arr[i + 1].group = id;
  normalizeGroups(arr);
}

// Mutate `arr`: break the superset at the i / i+1 boundary.
function groupUnlink(arr, i) {
  if (i < 0 || i + 1 >= arr.length) return;
  const g = arr[i].group;
  if (!g || arr[i + 1].group !== g) return;
  const nid = 'g' + Date.now().toString(36);
  for (let k = i + 1; k < arr.length && arr[k].group === g; k += 1) arr[k].group = nid;
  normalizeGroups(arr);
}

// Plan editor wrappers — persist the plan and re-render the day.
function linkPlanEx(dayId, i) { groupLink(userPlan.days[dayId].exercises, i); savePlan(); renderDayEditor(dayId); toast('⛓ Linked as superset'); }
function unlinkPlanEx(dayId, i) { groupUnlink(userPlan.days[dayId].exercises, i); savePlan(); renderDayEditor(dayId); toast('Unlinked'); }

// In-session wrappers — this workout only, persist active and re-render.
function linkActiveEx(i) { groupLink(active.exercises, i); save(KEY.active, active); renderWorkout(); toast('⛓ Linked — no rest between'); }
function unlinkActiveEx(i) { groupUnlink(active.exercises, i); save(KEY.active, active); renderWorkout(); toast('Unlinked'); }

// Reorder an exercise within the current workout (session order only).
function moveActiveEx(ei, dir) {
  const arr = active.exercises;
  const j = ei + dir;
  if (j < 0 || j >= arr.length) return;
  [arr[ei], arr[j]] = [arr[j], arr[ei]];
  normalizeGroups(arr);
  save(KEY.active, active);
  renderWorkout();
}

// Add a not-in-the-library exercise to the current workout only.
function renderSessionCustom(mode, ei) {
  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1"><div class="wk-title">Custom exercise</div></div>
    </header>
    <div class="form">
      <label class="fld"><span>Name</span>
        <input id="c-name" type="text" placeholder="e.g. Cable Pull-Through" /></label>
      <div class="fld-row">
        <label class="fld"><span>Sets</span>
          <input id="c-sets" type="number" inputmode="numeric" min="1" max="10" value="3" /></label>
        <label class="fld"><span>Reps / target</span>
          <input id="c-reps" type="text" value="12" /></label>
      </div>
      <label class="fld"><span>Type</span>
        <select id="c-tracks">
          <option value="weight">Weighted (weight + reps)</option>
          <option value="bodyweight">Bodyweight (reps)</option>
          <option value="time">Time / hold (seconds)</option>
        </select></label>
      <button class="btn btn-block btn-lg mt16" data-save>${mode === 'swap' ? 'Swap in' : 'Add to workout'}</button>
    </div>
  `;
  $('[data-back]').addEventListener('click', () => renderSessionPicker(mode, ei));
  $('[data-save]').addEventListener('click', () => {
    const name = $('#c-name').value.trim();
    if (!name) { toast('Give it a name'); $('#c-name').focus(); return; }
    applySessionEx(mode, ei, {
      name,
      sets: Math.max(1, Math.min(10, Math.round(num($('#c-sets').value)) || 1)),
      reps: $('#c-reps').value.trim() || '10',
      tracks: $('#c-tracks').value,
      notes: '',
    });
  });
}

// Reopen a workout that was finished today (e.g. "Finish" tapped by accident).
// Every logged set comes back; the clock carries on from where it stopped.
function canContinue(h) {
  return h && new Date(h.date).toDateString() === new Date().toDateString();
}
function continueSession(id) {
  const h = history.find((x) => x.id === id);
  if (!h) return;
  if (active && active.id !== id) {
    if (!confirm('You have another workout in progress. Discard it and continue this one?')) return;
  }
  const day = userPlan.days[h.dayId] || {};
  active = {
    id: h.id,
    dayId: h.dayId,
    dayName: h.dayName,
    startedAt: Date.now() - (h.durationSec || 0) * 1000,
    rest: settings.rest,
    warmup: JSON.parse(JSON.stringify(day.warmup || [])),
    stretch: JSON.parse(JSON.stringify(day.stretch || [])),
    preType: day.preType || 'warmup',
    postType: day.postType || 'stretch',
    exercises: JSON.parse(JSON.stringify(h.exercises || [])),
  };
  history = history.filter((x) => x.id !== id);   // it's saved again when you finish
  save(KEY.history, history);
  save(KEY.active, active);
  unlockAudio();
  toast('Workout reopened — carry on');
  renderWorkout();
}

function finishWorkout() {
  const doneSets = active.exercises.reduce((n, ex) => n + ex.sets.filter((s) => s.done).length, 0);
  if (doneSets === 0) {
    if (!confirm('No sets marked complete. Finish anyway?')) return;
  }
  const session = {
    id: active.id,
    dayId: active.dayId,
    dayName: active.dayName,
    date: Date.now(),
    durationSec: Math.round((Date.now() - active.startedAt) / 1000),
    exercises: active.exercises,
  };
  session.volume = sessionVolume(session);

  // update "last used" prefill map from the last completed set of each exercise
  active.exercises.forEach((ex) => {
    const doneSetsForEx = ex.sets.filter((s) => s.done && (s.weight !== '' || s.reps !== ''));
    const src = doneSetsForEx.length ? doneSetsForEx[doneSetsForEx.length - 1] : null;
    if (src) last[ex.name] = { weight: src.weight, reps: src.reps };
  });
  save(KEY.last, last);

  history.unshift(session);
  save(KEY.history, history);

  active = null;
  localStorage.removeItem(KEY.active);
  stopTimer(true);
  toast(`Saved · ${fmtDuration(session.durationSec)} · ${fmtVol(session.volume)} ${settings.unit} 💪`);
  renderHome();
}

function discardWorkout() {
  if (!confirm('Discard this workout? Nothing will be saved.')) return;
  active = null;
  localStorage.removeItem(KEY.active);
  stopTimer(true);
  renderHome();
}

/* ================================================================== *
 * PLAN EDITOR — custom exercises + reordering (persists to the plan)
 * ================================================================== */
function renderPlanPicker() {
  const cards = userPlan.order.map((id) => {
    const d = userPlan.days[id];
    return `
      <div class="day-card">
        <button class="dc-hit" data-editday="${id}">
          <span class="badge">${escapeHtml(d.name[0])}</span>
          <span class="dc-text">
            <div class="dc-name">${escapeHtml(d.name)}</div>
            <div class="dc-meta">${d.exercises.length} exercises</div>
          </span>
        </button>
        <span class="chev">›</span>
      </div>`;
  }).join('');
  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1"><div class="wk-title">Customize exercises</div></div>
    </header>
    <p class="muted" style="font-size:13px;margin:0 2px 14px">Pick a day to rename it or add, edit, reorder and remove exercises. Changes apply to your next workout.</p>
    ${cards}
    <button class="btn btn-block mt8" data-addday>+ Add a day</button>
  `;
  $('[data-back]').addEventListener('click', renderHome);
  document.querySelectorAll('[data-editday]').forEach((b) =>
    b.addEventListener('click', () => renderDayEditor(b.dataset.editday)));
  $('[data-addday]').addEventListener('click', addDay);
}

function addDay() {
  if (userPlan.order.length >= 7) { toast('7 days is the max'); return; }
  const id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  userPlan.days[id] = { id, name: 'New day', day: '', subtitle: '', exercises: [],
    warmup: JSON.parse(JSON.stringify(DEFAULT_WARMUP)), preType: 'warmup',
    stretch: JSON.parse(JSON.stringify(DEFAULT_STRETCH)), postType: 'stretch' };
  userPlan.order.push(id);
  savePlan();
  renderDayEditor(id);
}

function renameDay(dayId) {
  const d = userPlan.days[dayId];
  d.name = ($('#d-name').value.trim() || 'Day');
  d.subtitle = $('#d-sub').value.trim();
  savePlan();
}

function deleteDay(dayId) {
  if (userPlan.order.length <= 1) { toast("Can't remove your only day"); return; }
  userPlan.order = userPlan.order.filter((x) => x !== dayId);
  delete userPlan.days[dayId];
  savePlan();
  toast('Day removed');
  renderPlanPicker();
}

function renderDayEditor(dayId) {
  const d = userPlan.days[dayId];
  const list = d.exercises;
  const parts = [];
  list.forEach((ex, i) => {
    const g = ex.group;
    const prevSame = i > 0 && g && list[i - 1].group === g;
    const nextSame = i < list.length - 1 && g && list[i + 1].group === g;
    const ss = (prevSame || nextSame) ? ' in-superset' : '';
    parts.push(`
    <div class="edit-row${ss}">
      <div class="edit-main">
        <div class="edit-name">${escapeHtml(ex.name)}${cautionFor(ex) ? ' <span class="lib-warn">⚠</span>' : ''}</div>
        <div class="edit-meta">${ex.sets} × ${escapeHtml(ex.reps)} · ${TRACK_LABELS[ex.tracks] || ex.tracks}</div>
      </div>
      <div class="edit-actions">
        <button class="mini-btn" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
        <button class="mini-btn" data-down="${i}" ${i === list.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
        <button class="mini-btn" data-editex="${i}" aria-label="Edit">✎</button>
        <button class="mini-btn danger" data-delex="${i}" aria-label="Delete">✕</button>
      </div>
    </div>`);
    if (i < list.length - 1) {
      const linked = g && list[i + 1].group === g;
      parts.push(linked
        ? `<div class="link-row linked"><button class="link-btn" data-unlink="${i}">⛓ Superset — tap to unlink</button></div>`
        : `<div class="link-row"><button class="link-btn ghost" data-link="${i}">+ Link as superset</button></div>`);
    }
  });
  const rows = parts.join('');

  // Pre / post workout segment editors. Each has a TYPE (warm-up / stretch /
  // cardio / none) chosen via chips, plus an editable list of timed moves.
  const routineEditor = (kind, typeKey, when) => {
    const type = d[typeKey] || (kind === 'warmup' ? 'warmup' : 'stretch');
    const chips = SEGMENT_ORDER.map((t) =>
      `<button class="seg-chip ${t === type ? 'on' : ''}" data-segtype="${typeKey}" data-kind="${kind}" data-type="${t}">${SEGMENT_META[t].icon} ${SEGMENT_META[t].label}</button>`
    ).join('');
    const moves = d[kind] || [];
    const mrows = moves.map((m, i) => `
      <div class="rt-edit" data-kind="${kind}" data-i="${i}">
        <input class="rt-name-inp" type="text" value="${escapeHtml(m.name || '')}" placeholder="Move name" data-rt="name" aria-label="Move name" />
        <div class="rt-secs-wrap"><input class="rt-secs-inp" type="number" inputmode="numeric" min="5" step="5" value="${Number(m.secs) || 30}" data-rt="secs" aria-label="Seconds" /><span>s</span></div>
        <button class="mini-btn" data-rtact="up" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
        <button class="mini-btn" data-rtact="down" ${i === moves.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
        <button class="mini-btn danger" data-rtact="del" aria-label="Delete">✕</button>
      </div>`).join('');
    const body = type === 'off'
      ? `<div class="empty">No ${when === 'before' ? 'pre' : 'post'}-workout segment. Pick a type above to add one.</div>`
      : `${mrows || '<div class="empty">No moves yet — add one below.</div>'}
         <button class="btn btn-ghost btn-block mt8" data-rtadd="${kind}">+ Add move</button>`;
    return `
      <div class="section-title mt24">${when === 'before' ? 'Pre-workout' : 'Post-workout'} <span class="muted" style="font-weight:500;text-transform:none;letter-spacing:0">· runs ${when}</span></div>
      <div class="seg-chips">${chips}</div>
      ${body}`;
  };

  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1;flex-direction:column;align-items:flex-start;gap:0">
        <div class="wk-title">${escapeHtml(d.name)}</div>
        <div class="wk-sub">Edit day</div>
      </div>
    </header>
    <div class="form" style="margin-bottom:18px">
      <label class="fld"><span>Day name</span><input id="d-name" type="text" value="${escapeHtml(d.name)}" placeholder="e.g. Upper body" /></label>
      <label class="fld"><span>Subtitle (optional)</span><input id="d-sub" type="text" value="${escapeHtml(d.subtitle || '')}" placeholder="e.g. Chest, back, arms" /></label>
      <div class="fld"><span>Workout type</span>
        <div class="seg-chips" style="margin:0">
          <button class="seg-chip ${!d.type ? 'on' : ''}" data-daytype="">Auto${autoDayType(d) ? ` (${DAY_TYPE_LABEL[autoDayType(d)]})` : ''}</button>
          ${DAY_TYPES.map((t) => `<button class="seg-chip ${d.type === t.key ? 'on' : ''}" data-daytype="${t.key}">${t.label}</button>`).join('')}
        </div>
      </div>
    </div>
    <div class="section-title">Exercises</div>
    <p class="muted" style="font-size:12px;margin:-4px 0 10px">Tap <b>Link as superset</b> between two moves to pair them — you'll do them back-to-back with no rest, and the timer only starts after the last one. You can also link/unlink on the fly during a workout.</p>
    ${rows || '<div class="empty">No exercises yet. Add one below.</div>'}
    <button class="btn btn-block mt16" data-addlib>+ Add from library</button>
    <button class="btn btn-ghost btn-block mt8" data-addex>+ Add custom exercise</button>
    ${list.length ? `<div class="stat mt16" style="padding:0 16px 16px">${dayBalanceHtml(d)}</div>` : ''}
    ${routineEditor('warmup', 'preType', 'before')}
    ${routineEditor('stretch', 'postType', 'after')}
    ${PLAN[dayId] ? '<button class="btn btn-ghost btn-block mt24" data-resetday>Reset this day to default</button>' : ''}
    ${userPlan.order.length > 1 ? '<button class="btn btn-ghost btn-block mt8" data-delday>Remove this day</button>' : ''}
    <p class="center muted mt16" style="font-size:12px">Changes apply to your next workout, not one in progress.</p>
  `;
  $('[data-back]').addEventListener('click', () => { renameDay(dayId); renderPlanPicker(); });
  $('#d-name').addEventListener('change', () => renameDay(dayId));
  $('#d-sub').addEventListener('change', () => renameDay(dayId));
  document.querySelectorAll('[data-daytype]').forEach((b) => b.addEventListener('click', () => {
    renameDay(dayId);
    if (b.dataset.daytype) userPlan.days[dayId].type = b.dataset.daytype; else delete userPlan.days[dayId].type;
    savePlan(); renderDayEditor(dayId);
  }));
  $('[data-addlib]').addEventListener('click', () => { renameDay(dayId); renderLibraryPicker(dayId); });
  document.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => moveEx(dayId, +b.dataset.up, -1)));
  document.querySelectorAll('[data-down]').forEach((b) => b.addEventListener('click', () => moveEx(dayId, +b.dataset.down, +1)));
  document.querySelectorAll('[data-editex]').forEach((b) => b.addEventListener('click', () => { renameDay(dayId); renderExerciseForm(dayId, +b.dataset.editex); }));
  document.querySelectorAll('[data-delex]').forEach((b) => b.addEventListener('click', () => delEx(dayId, +b.dataset.delex)));
  document.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', () => linkPlanEx(dayId, +b.dataset.link)));
  document.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', () => unlinkPlanEx(dayId, +b.dataset.unlink)));
  $('[data-addex]').addEventListener('click', () => { renameDay(dayId); renderExerciseForm(dayId, null); });

  // warm-up / stretch move edits
  document.querySelectorAll('.rt-edit [data-rt]').forEach((inp) =>
    inp.addEventListener('input', (e) => {
      const row = e.target.closest('.rt-edit');
      const arr = userPlan.days[dayId][row.dataset.kind], i = +row.dataset.i;
      if (e.target.dataset.rt === 'secs') arr[i].secs = num(e.target.value);
      else arr[i].name = e.target.value;
      savePlan();
    }));
  document.querySelectorAll('.rt-edit [data-rtact]').forEach((b) =>
    b.addEventListener('click', (e) => {
      const row = e.target.closest('.rt-edit');
      routineAction(dayId, row.dataset.kind, +row.dataset.i, b.dataset.rtact);
    }));
  document.querySelectorAll('[data-rtadd]').forEach((b) =>
    b.addEventListener('click', () => {
      userPlan.days[dayId][b.dataset.rtadd].push({ name: '', secs: 30 });
      savePlan(); renderDayEditor(dayId);
    }));
  document.querySelectorAll('[data-segtype]').forEach((b) =>
    b.addEventListener('click', () => setSegmentType(dayId, b.dataset.kind, b.dataset.segtype, b.dataset.type)));

  const rd = $('[data-resetday]');
  if (rd) rd.addEventListener('click', (e) => armThen(e.target, 'Tap again to reset', () => {
    if (PLAN[dayId]) userPlan.days[dayId] = JSON.parse(JSON.stringify(PLAN[dayId]));
    ensureRoutines();   // PLAN defaults have no routines — re-seed them
    savePlan(); renderDayEditor(dayId); toast('Reset to default');
  }));
  const dd = $('[data-delday]');
  if (dd) dd.addEventListener('click', (e) => armThen(e.target, 'Tap again to remove day', () => deleteDay(dayId)));
}

function moveEx(dayId, i, dir) {
  const arr = userPlan.days[dayId].exercises;
  const j = i + dir;
  if (j < 0 || j >= arr.length) return;
  [arr[i], arr[j]] = [arr[j], arr[i]];
  normalizeGroups(arr);
  savePlan();
  renderDayEditor(dayId);
}

// Change a segment's type (pre/post). When the current move list is empty or is
// still the previous type's untouched defaults, load the new type's defaults —
// so choosing a type "sets up" that segment — but never clobber a custom list.
function setSegmentType(dayId, kind, typeKey, newType) {
  const d = userPlan.days[dayId];
  const prevType = d[typeKey];
  if (prevType === newType) return;
  const arr = d[kind] || [];
  const untouched = arr.length === 0 || JSON.stringify(arr) === JSON.stringify(segDefaults(prevType));
  d[typeKey] = newType;
  if (newType !== 'off' && untouched) d[kind] = segDefaults(newType);
  savePlan();
  renderDayEditor(dayId);
  const pos = kind === 'warmup' ? 'Pre-workout' : 'Post-workout';
  toast(`${SEGMENT_META[newType].icon} ${newType === 'off' ? pos + ' off' : pos + ': ' + SEGMENT_META[newType].label}`);
}

// Reorder / delete a warm-up or stretch move.
function routineAction(dayId, kind, i, act) {
  const arr = userPlan.days[dayId][kind];
  if (!arr) return;
  if (act === 'del') { arr.splice(i, 1); savePlan(); renderDayEditor(dayId); return; }
  const j = act === 'up' ? i - 1 : i + 1;
  if (j < 0 || j >= arr.length) return;
  [arr[i], arr[j]] = [arr[j], arr[i]];
  savePlan();
  renderDayEditor(dayId);
}

function delEx(dayId, i) {
  const btn = document.querySelector(`[data-delex="${i}"]`);
  armThen(btn, '✓?', () => {
    userPlan.days[dayId].exercises.splice(i, 1);
    normalizeGroups(userPlan.days[dayId].exercises);
    savePlan(); renderDayEditor(dayId); toast('Exercise removed');
  });
}

function renderExerciseForm(dayId, idx, prefill) {
  const editing = idx != null;
  const ex = editing ? userPlan.days[dayId].exercises[idx]
    : (prefill || { name: '', sets: 3, reps: '12', tracks: 'weight', notes: '' });
  const cautionText = cautionFor(prefill || ex);
  const cautionBanner = cautionText
    ? `<div class="caution-banner">⚠ ${escapeHtml(cautionText)}</div>` : '';
  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1"><div class="wk-title">${editing ? 'Edit exercise' : 'Add exercise'}</div></div>
    </header>
    ${cautionBanner}
    ${ex.name ? `<a class="howto" href="${howToUrl(ex.name)}" target="_blank" rel="noopener" style="display:inline-block;margin:0 0 12px 2px">How to perform ${escapeHtml(ex.name)} ▸</a>` : ''}
    <div class="form">
      <label class="fld"><span>Name</span>
        <input id="f-name" type="text" value="${escapeHtml(ex.name)}" placeholder="e.g. Seated Cable Row" /></label>
      <div class="fld-row">
        <label class="fld"><span>Sets</span>
          <input id="f-sets" type="number" inputmode="numeric" min="1" max="10" value="${ex.sets}" /></label>
        <label class="fld"><span>Reps / target</span>
          <input id="f-reps" type="text" value="${escapeHtml(ex.reps)}" placeholder="e.g. 10–12" /></label>
      </div>
      <label class="fld"><span>Type</span>
        <select id="f-tracks">
          <option value="weight" ${ex.tracks === 'weight' ? 'selected' : ''}>Weighted (weight + reps)</option>
          <option value="bodyweight" ${ex.tracks === 'bodyweight' ? 'selected' : ''}>Bodyweight (reps)</option>
          <option value="time" ${ex.tracks === 'time' ? 'selected' : ''}>Time / hold (seconds)</option>
        </select></label>
      <label class="fld"><span>Notes (optional)</span>
        <input id="f-notes" type="text" value="${escapeHtml(ex.notes || '')}" placeholder="Coaching cue / injury note" /></label>
      <button class="btn btn-block btn-lg mt16" data-save>${editing ? 'Save changes' : 'Add exercise'}</button>
    </div>
  `;
  $('[data-back]').addEventListener('click', () => prefill ? renderLibraryPicker(dayId) : renderDayEditor(dayId));
  $('[data-save]').addEventListener('click', () => {
    const name = $('#f-name').value.trim();
    if (!name) { toast('Give it a name'); $('#f-name').focus(); return; }
    const rec = {
      name,
      sets: Math.max(1, Math.min(10, Math.round(num($('#f-sets').value)) || 1)),
      reps: $('#f-reps').value.trim() || '10',
      tracks: $('#f-tracks').value,
      notes: $('#f-notes').value.trim(),
    };
    if (editing) userPlan.days[dayId].exercises[idx] = rec;
    else userPlan.days[dayId].exercises.push(rec);
    savePlan();
    renderDayEditor(dayId);
    toast(editing ? 'Saved' : 'Added');
  });
}

/* ================================================================== *
 * EXERCISE LIBRARY PICKER — search a preloaded list, tap to pre-fill
 * ================================================================== */
let libTag = '';   // active style/equipment chip in the library ('' = all)

function libraryListHtml(q) {
  const query = q.trim().toLowerCase();
  // If the query is exactly a body-part name (e.g. the swap pre-fill), show ONLY
  // that group. Otherwise do a loose search across name/group/tags/notes.
  const exactGroup = LIBRARY_GROUPS.find((g) => g.toLowerCase() === query);
  const tagOk = (e) => !libTag || (e.tags || []).includes(libTag);
  const match = (e) => tagOk(e) && (exactGroup ? e.group === exactGroup
    : (!query || e.name.toLowerCase().includes(query)
      || e.group.toLowerCase().includes(query)
      || (e.tags || []).some((t) => t.toLowerCase().includes(query))
      || (e.notes && e.notes.toLowerCase().includes(query))));
  let html = '';
  LIBRARY_GROUPS.forEach((g) => {
    const items = EXERCISE_LIBRARY.filter((e) => e.group === g && match(e));
    if (!items.length) return;
    html += `<div class="lib-group">${escapeHtml(g)} <span class="lib-count">${items.length}</span></div>`;
    items.forEach((e) => {
      const i = EXERCISE_LIBRARY.indexOf(e);
      const c = cautionFor(e);
      const tags = (e.tags || []).filter((t) => t !== 'Other');
      html += `
        <button class="lib-row" data-pick="${i}">
          <div class="lib-main">
            <div class="lib-name">${escapeHtml(e.name)}${c ? ' <span class="lib-warn">⚠</span>' : ''}</div>
            <div class="lib-meta">${e.sets} × ${escapeHtml(e.reps)} · ${TRACK_LABELS[e.tracks]}${tags.length ? ' · ' + tags.map(escapeHtml).join(', ') : ''}${c ? ' · <span class="lib-caution">' + escapeHtml(c) + '</span>' : ''}</div>
          </div>
          <span class="chev">›</span>
        </button>`;
    });
  });
  return html || '<div class="empty">No matches. Try another filter, or add a custom exercise.</div>';
}

// Style / equipment filter chips (All, Barbell, Cable, CrossFit, Hyrox…).
function libChipsHtml() {
  const count = (t) => EXERCISE_LIBRARY.filter((e) => (e.tags || []).includes(t)).length;
  return `<button class="lib-chip ${!libTag ? 'on' : ''}" data-libtag="">All</button>`
    + LIBRARY_TAGS.map((t) => `<button class="lib-chip ${libTag === t ? 'on' : ''}" data-libtag="${escapeHtml(t)}">${escapeHtml(t)} <span>${count(t)}</span></button>`).join('');
}

// Wire search + chips + rows for either library screen.
function wireLibrary(onPick) {
  const search = $('#lib-search');
  const refresh = () => {
    $('#lib-list').innerHTML = libraryListHtml(search.value);
    bindLibraryPicks(onPick);
  };
  search.addEventListener('input', refresh);
  const bindChips = () => document.querySelectorAll('[data-libtag]').forEach((b) =>
    b.addEventListener('click', () => {
      libTag = b.dataset.libtag;
      const strip = $('#lib-chips');
      const x = strip.scrollLeft;
      strip.innerHTML = libChipsHtml();
      strip.scrollLeft = x;   // keep the strip where the user left it
      bindChips();
      refresh();
    }));
  bindChips();
  bindLibraryPicks(onPick);
}

// Bind [data-pick] rows to a callback that receives a *copy* of the library entry.
function bindLibraryPicks(onPick) {
  document.querySelectorAll('[data-pick]').forEach((b) =>
    b.addEventListener('click', () => onPick(Object.assign({}, EXERCISE_LIBRARY[+b.dataset.pick]))));
}

function renderLibraryPicker(dayId, query = '') {
  libTag = '';
  const onPick = (e) => renderExerciseForm(dayId, null, e);
  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1"><div class="wk-title">Exercise library</div></div>
    </header>
    <input id="lib-search" class="lib-search" type="search" autocomplete="off"
           placeholder="Search ${EXERCISE_LIBRARY.length} exercises…" value="${escapeHtml(query)}" />
    <div class="lib-chips" id="lib-chips">${libChipsHtml()}</div>
    <p class="muted" style="font-size:12px;margin:0 2px 12px">Tap one to add it to <b>${escapeHtml(userPlan.days[dayId].name)}</b>.${currentProfile().protect.length ? ' ⚠ marks moves that load a joint you’re protecting.' : ''}</p>
    <div id="lib-list">${libraryListHtml(query)}</div>
  `;
  $('[data-back]').addEventListener('click', () => renderDayEditor(dayId));
  wireLibrary(onPick);
}

/* ================================================================== *
 * SESSION EDITOR — edit or delete a past workout
 * ================================================================== */
function renderSessionEditor(id) {
  const idx = history.findIndex((h) => h.id === id);
  if (idx < 0) return renderHome();
  const h = history[idx];
  const dayName = userPlan.days[h.dayId] ? userPlan.days[h.dayId].name : (h.dayName || 'Workout');

  const exBlocks = h.exercises.map((ex, ei) => {
    const rows = ex.sets.map((set, si) => `
      <div class="set-row ${set.done ? 'done' : ''}" data-ex="${ei}" data-set="${si}">
        <div class="set-n">${si + 1}</div>
        <div class="field"><input type="number" inputmode="decimal" step="0.5" value="${set.weight}" data-field="weight" placeholder="0" aria-label="Weight" /><span class="unit">${settings.unit}</span></div>
        <div class="field"><input type="number" inputmode="numeric" value="${set.reps}" data-field="reps" placeholder="0" aria-label="Reps" /><span class="unit">reps</span></div>
        <button class="set-check ${set.done ? 'on' : ''}" data-check aria-label="Toggle counted">✓</button>
        <button class="set-del" data-delset aria-label="Delete set ${si + 1}">✕</button>
      </div>`).join('');
    return `
      <div class="exercise">
        <div class="ex-head"><div class="ex-title-row"><span class="ex-name">${escapeHtml(ex.name)}</span></div></div>
        <div class="set-head"><span>#</span><span>Weight</span><span>Reps</span><span>✓</span><span></span></div>
        <div class="sets">${rows}</div>
      </div>`;
  }).join('');

  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1;flex-direction:column;align-items:flex-start;gap:0">
        <div class="wk-title">${escapeHtml(dayName)}</div>
        <div class="wk-sub">${fmtDate(h.date)}</div>
      </div>
    </header>
    <p class="muted" style="font-size:13px;margin:0 2px 12px">Edit logged weights and reps, or toggle whether a set counts. Volume updates automatically.</p>
    ${canContinue(h) ? '<button class="btn btn-block mb16" data-continue-ed>↺ Continue this workout</button>' : ''}
    ${exBlocks}
    <div class="finish-bar">
      <button class="btn btn-danger" data-delsession style="flex:0 0 auto">Delete</button>
      <button class="btn btn-block btn-lg" data-donesession>Done</button>
    </div>
  `;

  const persist = () => { h.volume = sessionVolume(h); save(KEY.history, history); };
  $('[data-back]').addEventListener('click', () => { persist(); renderHome(); });
  $('[data-donesession]').addEventListener('click', () => { persist(); toast('Saved'); renderHome(); });
  document.querySelectorAll('.set-row input').forEach((inp) => inp.addEventListener('input', (e) => {
    const row = e.target.closest('.set-row');
    h.exercises[+row.dataset.ex].sets[+row.dataset.set][e.target.dataset.field] = e.target.value;
    persist();
  }));
  document.querySelectorAll('[data-check]').forEach((b) => b.addEventListener('click', (e) => {
    const row = e.target.closest('.set-row');
    const s = h.exercises[+row.dataset.ex].sets[+row.dataset.set];
    s.done = !s.done;
    e.target.classList.toggle('on', s.done);
    row.classList.toggle('done', s.done);
    persist();
  }));
  document.querySelectorAll('[data-delset]').forEach((b) => b.addEventListener('click', (e) => {
    const row = e.target.closest('.set-row');
    h.exercises[+row.dataset.ex].sets.splice(+row.dataset.set, 1);
    persist();
    renderSessionEditor(id);
  }));
  const contEd = $('[data-continue-ed]');
  if (contEd) contEd.addEventListener('click', () => continueSession(h.id));
  $('[data-delsession]').addEventListener('click', (e) => armThen(e.target, 'Confirm delete', () => {
    history.splice(idx, 1);
    save(KEY.history, history);
    toast('Session deleted');
    renderHome();
  }));
}

// Two-tap confirm for a destructive button: first tap arms it (label changes),
// a second tap within 3s runs the action. Avoids native confirm() dialogs.
function armThen(btn, armedLabel, action) {
  if (!btn) return;
  if (btn.dataset.armed) { action(); return; }
  const original = btn.textContent;
  btn.dataset.armed = '1';
  btn.textContent = armedLabel;
  btn.classList.add('armed');
  setTimeout(() => {
    if (btn && btn.dataset.armed) { btn.dataset.armed = ''; btn.textContent = original; btn.classList.remove('armed'); }
  }, 3000);
}

/* ================================================================== *
 * REST TIMER
 * ================================================================== */
const timerSheet = document.getElementById('timer-sheet');
const timerCount = document.getElementById('timer-count');
const ringProgress = document.getElementById('ring-progress');
const RING_LEN = 2 * Math.PI * 54; // circumference

let timer = { endAt: 0, total: 0, remaining: 0, interval: 0, paused: false, done: false, wakeLock: null };

// Lock the page behind the timer sheet so the dashboard/workout doesn't scroll
// while the sheet is open (iOS-safe: pin the body and restore scroll on close).
let lockedScrollY = 0;
function lockScroll() {
  lockedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
  document.body.style.position = 'fixed';
  document.body.style.top = `-${lockedScrollY}px`;
  document.body.style.left = '0';
  document.body.style.right = '0';
  document.body.style.width = '100%';
}
function unlockScroll() {
  if (document.body.style.position !== 'fixed') return;
  document.body.style.position = '';
  document.body.style.top = '';
  document.body.style.left = '';
  document.body.style.right = '';
  document.body.style.width = '';
  window.scrollTo(0, lockedScrollY);
}

// Standalone rest timer — use the countdown without tracking a workout.
function startStandaloneTimer() {
  unlockAudio();
  startTimer(settings.rest);
}

function startTimer(seconds) {
  timer.total = seconds;
  timer.remaining = seconds;
  timer.endAt = Date.now() + seconds * 1000;
  timer.paused = false;
  timer.done = false;
  timer.lastTick = null;
  buildTimerPresets();
  timerSheet.hidden = false;
  lockScroll();
  timerCount.classList.remove('done');
  const pb = $('#timer-pause');
  pb.textContent = 'Pause';
  pb.classList.remove('paused');
  acquireWake();
  soundStart();
  runInterval();
  tick();
}

// setInterval keeps ticking in a backgrounded / locked-phone tab (throttled to
// ~1s, which is plenty for a seconds countdown). requestAnimationFrame does not
// fire at all in the background, which would freeze the rest timer.
function runInterval() {
  clearInterval(timer.interval);
  timer.interval = setInterval(tick, 250);
}

function tick() {
  if (timer.paused || timer.done) return;
  const remain = (timer.endAt - Date.now()) / 1000;
  timer.remaining = remain;
  const shown = Math.max(0, remain);
  timerCount.textContent = fmtClock(shown);

  const frac = timer.total > 0 ? Math.max(0, Math.min(1, shown / timer.total)) : 0;
  ringProgress.style.strokeDasharray = RING_LEN;
  ringProgress.style.strokeDashoffset = RING_LEN * (1 - frac);

  // Final 3-2-1 countdown blips (once per whole second).
  const whole = Math.ceil(shown);
  if (whole !== timer.lastTick) {
    if (remain > 0 && whole >= 1 && whole <= 3) soundTick();
    timer.lastTick = whole;
  }

  if (remain <= 0) onTimerDone();
}

function onTimerDone() {
  if (timer.done) return;      // guard: interval keeps firing, only finish once
  timer.done = true;
  clearInterval(timer.interval);
  timerCount.textContent = 'Go!';
  timerCount.classList.add('done');
  ringProgress.style.strokeDashoffset = RING_LEN;
  soundFinish();
  vibrate([200, 100, 200]);
  syncWake();   // keep the screen on if still mid-workout; release if standalone
  // auto-close shortly after
  clearTimeout(timer.closeTO);
  timer.closeTO = setTimeout(() => { if (!timer.paused) closeTimer(); }, 1400);
}

function adjustTimer(delta) {
  if (timer.remaining <= 0 && delta < 0) return;
  // Adding time after "Go!" revives the countdown.
  if (delta > 0 && timer.done) {
    timer.done = false;
    timerCount.classList.remove('done');
    if (!timer.paused) runInterval();
  }
  timer.endAt += delta * 1000;
  timer.total = Math.max(timer.total + delta, Math.max(0, (timer.endAt - Date.now()) / 1000));
  if (timer.paused) {
    timer.remaining = Math.max(0, timer.remaining + delta);
    timerCount.textContent = fmtClock(timer.remaining);
  } else {
    tick(); // repaint immediately
  }
}

function togglePause() {
  if (timer.done) return;
  const btn = $('#timer-pause');
  if (timer.paused) {
    timer.paused = false;
    timer.endAt = Date.now() + timer.remaining * 1000;
    btn.textContent = 'Pause'; btn.classList.remove('paused');
    runInterval();
    tick();
  } else {
    timer.paused = true;
    timer.remaining = Math.max(0, (timer.endAt - Date.now()) / 1000);
    clearInterval(timer.interval);
    btn.textContent = 'Resume'; btn.classList.add('paused');
  }
}

function closeTimer() {
  timerSheet.hidden = true;
  unlockScroll();
  clearInterval(timer.interval);
  clearTimeout(timer.closeTO);
  syncWake();   // keep lock if still on the workout screen, else release
}
function stopTimer() { timer.paused = true; closeTimer(); }

function buildTimerPresets() {
  const wrap = document.getElementById('timer-presets');
  wrap.innerHTML = REST_PRESETS.map((n) =>
    `<button class="chip ${n === timer.total ? 'active' : ''}" data-tpreset="${n}">${n}s</button>`
  ).join('');
  wrap.querySelectorAll('[data-tpreset]').forEach((b) =>
    b.addEventListener('click', () => {
      const n = num(b.dataset.tpreset);
      // In a workout, change this session's rest; standalone, update the default.
      if (active) { active.rest = n; save(KEY.active, active); }
      else { settings.rest = n; save(KEY.settings, settings); }
      startTimer(n);
    }));
}

// timer controls (bound once)
document.getElementById('timer-minus').addEventListener('click', () => adjustTimer(-15));
document.getElementById('timer-plus').addEventListener('click', () => adjustTimer(15));
document.getElementById('timer-pause').addEventListener('click', togglePause);
document.getElementById('timer-skip').addEventListener('click', closeTimer);
document.querySelector('[data-close-timer]').addEventListener('click', closeTimer);

/* ---- Sound (Web Audio, generated on the fly — no files, works offline) ---- */
let audioCtx = null;
function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* no audio available */ }
}
// One shaped tone. `type` 'sine' is smooth; 'square' is a sharper tick.
function tone(freq, start, dur, peak = 0.3, type = 'sine') {
  if (!audioCtx) return;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, start);
  o.connect(g); g.connect(audioCtx.destination);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(peak, start + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.start(start); o.stop(start + dur + 0.03);
}
// Run an audio routine, resuming the context first. Playing music in another
// app can leave the page's AudioContext suspended/interrupted, so we always
// resume and only schedule the tones once it's actually running.
function withAudio(cb) {
  if (!settings.sound) return;
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }
    catch { return; }
  }
  const run = () => { try { cb(audioCtx.currentTime); } catch { /* ignore */ } };
  if (audioCtx.state === 'suspended') audioCtx.resume().then(run).catch(run);
  else run();
}
// Soft cue when a rest begins.
function soundStart() { withAudio((t) => tone(523, t, 0.14, 0.18)); }
// Short blip for the final 3-2-1 countdown seconds.
function soundTick() { withAudio((t) => tone(760, t, 0.07, 0.26, 'square')); }
// Ascending 3-note chime when the rest ends (a bit louder to cut through music).
function soundFinish() {
  withAudio((t) => {
    tone(659, t, 0.18, 0.5);
    tone(880, t + 0.19, 0.18, 0.55);
    tone(1175, t + 0.38, 0.42, 0.6);
  });
}
// Two-note preview used when toggling sound on in settings.
function soundPreview() { withAudio((t) => { tone(660, t, 0.12, 0.34); tone(990, t + 0.15, 0.16, 0.36); }); }
// Gentle descending two-note cue for hydration reminders (distinct from rest).
function soundHydration() { withAudio((t) => { tone(988, t, 0.16, 0.34); tone(659, t + 0.18, 0.24, 0.34); }); }
function vibrate(pattern) {
  if (settings.vibrate && navigator.vibrate) { try { navigator.vibrate(pattern); } catch {} }
}

/* ---- Screen wake lock — keep the screen ON for the whole workout (and any
   open timer) so the phone doesn't auto-lock mid-session and silence the timer.
   Note: iOS can't run timers or play sound once the phone is *manually* locked
   — that's a browser limitation no web app can work around. ---- */
let wakeLock = null;
async function acquireWake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { /* not supported / denied */ }
}
function releaseWake() {
  try { if (wakeLock) { wakeLock.release(); wakeLock = null; } } catch {}
}
// Hold the lock while on the workout screen or with a timer open; else drop it.
function syncWake() {
  const onWorkout = !!document.getElementById('wk-elapsed');
  const timerOpen = timerSheet && !timerSheet.hidden;
  if (onWorkout || timerOpen) acquireWake(); else releaseWake();
}

/* ================================================================== *
 * PROFILES — multiple people / setups on one device
 * ================================================================== */
function renderProfiles() {
  const rows = profiles.list.map((p) => {
    const cur = p.id === profiles.currentId;
    const areasTxt = (p.protect && p.protect.length)
      ? p.protect.map((a) => (BODY_AREAS.find((x) => x.key === a) || {}).label || a).join(', ')
      : 'No injuries flagged';
    const areas = p.conditions ? `${areasTxt} · ${p.conditions}` : areasTxt;
    return `
      <div class="prof-row ${cur ? 'current' : ''}">
        <button class="prof-hit" data-switch="${p.id}">
          <span class="prof-av">${avatarInner(p)}</span>
          <span class="prof-main">
            <span class="prof-name">${escapeHtml(p.name)}${cur ? ' <span class="prof-badge">current</span>' : ''}</span>
            <span class="prof-sub">${escapeHtml(areas)}</span>
          </span>
        </button>
        <button class="mini-btn" data-editprof="${p.id}" aria-label="Edit ${escapeHtml(p.name)}">✎</button>
        ${profiles.list.length > 1 ? `<button class="mini-btn danger" data-delprof="${p.id}" aria-label="Delete ${escapeHtml(p.name)}">✕</button>` : ''}
      </div>`;
  }).join('');

  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1"><div class="wk-title">Profiles</div></div>
    </header>
    <p class="muted" style="font-size:13px;margin:0 2px 14px">Each profile keeps its own workouts, plan and injury settings. Tap one to switch.</p>
    ${rows}
    <button class="btn btn-block mt16" data-addprof>+ Add profile</button>
  `;
  $('[data-back]').addEventListener('click', () => (active ? renderWorkout() : renderHome()));
  document.querySelectorAll('[data-switch]').forEach((b) => b.addEventListener('click', () => switchProfile(b.dataset.switch)));
  document.querySelectorAll('[data-editprof]').forEach((b) => b.addEventListener('click', () => renderOnboarding(b.dataset.editprof, false)));
  document.querySelectorAll('[data-delprof]').forEach((b) => b.addEventListener('click', (e) => armThen(e.target, '✕?', () => deleteProfile(b.dataset.delprof))));
  $('[data-addprof]').addEventListener('click', addProfile);
}

function switchProfile(id) {
  if (id === profiles.currentId) { renderHome(); return; }
  profiles.currentId = id;
  saveProfiles();
  stopTimer();
  loadProfileState();
  const p = currentProfile();
  toast(`Switched to ${p.name}`);
  if (!p.onboarded) renderOnboarding(p.id, false);
  else if (active) renderWorkout();
  else renderHome();
}

function addProfile() {
  const id = newProfileId();
  // Only what the app uses: a name, protected areas, and an optional goal.
  profiles.list.push({ id, name: 'New profile', protect: [], onboarded: false, createdAt: Date.now() });
  profiles.currentId = id;
  saveProfiles();
  stopTimer();
  loadProfileState();   // seeds the default plan for the new profile
  renderOnboarding(id, true);
}

function deleteProfile(id) {
  if (profiles.list.length <= 1) { toast("Can't delete your only profile"); return; }
  Object.values(keysFor(id)).forEach((key) => localStorage.removeItem(key));
  profiles.list = profiles.list.filter((p) => p.id !== id);
  if (profiles.currentId === id) { profiles.currentId = profiles.list[0].id; loadProfileState(); }
  saveProfiles();
  toast('Profile deleted');
  renderProfiles();
}

/**
 * Pick only known, well-formed profile fields out of a backup file.
 * The file is untrusted input (it could be edited or come from anyone), so
 * every field is type-checked, allow-listed and length-capped; anything else
 * (including retired fields like experience/days/equipment) is ignored.
 * @param {object} src  profile object from the backup JSON
 * @returns {object}    safe subset to merge into the current profile
 */
function sanitizeBackupProfile(src) {
  const out = {};
  if (!src || typeof src !== 'object') return out;
  if (typeof src.name === 'string' && src.name.trim()) out.name = src.name.trim().slice(0, 40);
  if (GOALS.includes(src.goal)) out.goal = src.goal;
  if (Array.isArray(src.protect)) {
    const allowed = new Set(BODY_AREAS.map((a) => a.key));
    out.protect = [...new Set(src.protect.filter((k) => allowed.has(k)))];
  }
  if (typeof src.conditions === 'string' && src.conditions.trim()) out.conditions = src.conditions.trim().slice(0, 200);
  // Avatar: only our own formats — a small JPEG data URL or an emoji token.
  if (typeof src.avatar === 'string' && src.avatar.length < 200000 &&
      (/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(src.avatar) || /^emoji:[^|<>"']{1,16}\|#[0-9a-fA-F]{3,8}$/.test(src.avatar))) {
    out.avatar = src.avatar;
  }
  return out;
}

function renderOnboarding(id, isNew) {
  const p = profiles.list.find((x) => x.id === id) || currentProfile();
  const opt = (v, val) => (v === val ? 'selected' : '');
  const chosen = new Set(p.protect || []);
  const areaChips = BODY_AREAS.map((a) =>
    `<button type="button" class="area-chip ${chosen.has(a.key) ? 'on' : ''}" data-area="${a.key}">${a.label}</button>`).join('');

  document.getElementById('app').innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1"><div class="wk-title">${isNew ? 'New profile' : 'Edit profile'}</div></div>
    </header>
    <div class="form">
      <label class="fld"><span>Name</span>
        <input id="o-name" type="text" value="${escapeHtml(p.name)}" placeholder="Your name" /></label>
      <label class="fld"><span>Main goal (optional)</span>
        <select id="o-goal"><option value="" ${opt(p.goal || '', '')}>Not set</option>${GOALS.map((g) => `<option value="${g}" ${opt(p.goal, g)}>${g}</option>`).join('')}</select></label>
      <div class="fld"><span>Areas to protect</span>
        <div class="area-chips">${areaChips}</div>
        <div class="muted" style="font-size:12px;margin-top:4px">Tap any areas that give you trouble — the app flags exercises that load them. Leave all off if you have none.</div>
      </div>
      <label class="fld"><span>Anything else to note? (optional)</span>
        <input id="o-conditions" type="text" value="${escapeHtml(p.conditions || '')}" placeholder="e.g. pregnancy, heart condition, hernia" /></label>
      <div class="muted" style="font-size:12px;margin-top:-4px">A personal reminder only — it stays on this phone and is never uploaded. The app won’t auto-screen exercises for these; please clear them with your GP or physio.</div>
      <button class="btn btn-block btn-lg mt16" data-save>${isNew ? 'Create profile' : 'Save'}</button>
    </div>
  `;
  document.querySelectorAll('[data-area]').forEach((b) => b.addEventListener('click', () => {
    const key = b.dataset.area;
    if (chosen.has(key)) { chosen.delete(key); b.classList.remove('on'); }
    else { chosen.add(key); b.classList.add('on'); }
  }));
  $('[data-back]').addEventListener('click', () => {
    if (isNew && !p.onboarded) deleteProfile(p.id);   // discard a cancelled new profile
    else renderProfiles();
  });
  $('[data-save]').addEventListener('click', () => {
    p.name = $('#o-name').value.trim() || 'Me';
    p.name = p.name.slice(0, 40);
    // Allow-list the goal; an empty choice means "not set", so drop the field.
    const goal = $('#o-goal').value;
    if (GOALS.includes(goal)) p.goal = goal; else delete p.goal;
    p.protect = [...chosen];
    // Free-text health note: optional, length-capped, removed when blank.
    const cond = $('#o-conditions').value.trim().slice(0, 200);
    if (cond) p.conditions = cond; else delete p.conditions;
    p.onboarded = true;
    saveProfiles();
    toast(isNew ? 'Profile created' : 'Saved');
    renderHome();
  });
}

/* ================================================================== *
 * SETTINGS
 * ================================================================== */
function openSettings() {
  const app = document.getElementById('app');
  const prevScroll = window.scrollY;
  app.innerHTML = `
    <header class="app-header">
      <button class="icon-btn" data-back aria-label="Back">‹</button>
      <div class="wk-head" style="flex:1"><div class="wk-title">Settings</div></div>
    </header>

    <div class="section-title">Profile</div>
    <div class="stat" style="padding:4px 16px">
      <div class="settings-row">
        <div><div class="sr-label">${escapeHtml(currentProfile().name)}</div><div class="sr-sub">Switch, add, edit or remove profiles</div></div>
        <button class="btn btn-ghost" id="set-profiles">Manage</button>
      </div>
    </div>

    <div class="section-title">Appearance</div>
    <div class="stat" style="padding:4px 16px">
      <div class="settings-row">
        <div><div class="sr-label">Theme</div><div class="sr-sub">Match your device, or force light / dark</div></div>
        <div class="rest-chips">
          <button class="chip ${settings.theme === 'system' ? 'active' : ''}" data-theme-opt="system">System</button>
          <button class="chip ${settings.theme === 'light' ? 'active' : ''}" data-theme-opt="light">Light</button>
          <button class="chip ${settings.theme === 'dark' ? 'active' : ''}" data-theme-opt="dark">Dark</button>
        </div>
      </div>
    </div>

    <div class="section-title">Rest timer</div>
    <div class="stat" style="padding:4px 16px">
      <div class="settings-row">
        <div><div class="sr-label">Default rest</div><div class="sr-sub">Auto-starts when you complete a set</div></div>
        <input class="mini-input" id="set-rest" type="number" inputmode="numeric" value="${settings.rest}" />
      </div>
      <div class="settings-row">
        <div><div class="sr-label">Timer sounds</div><div class="sr-sub">Start cue, 3·2·1 countdown &amp; finish chime</div></div>
        <button class="toggle ${settings.sound ? 'on' : ''}" id="set-sound" role="switch" aria-checked="${settings.sound}"></button>
      </div>
      <div class="settings-row">
        <div><div class="sr-label">Vibrate when rest ends</div><div class="sr-sub">Android / supported devices</div></div>
        <button class="toggle ${settings.vibrate ? 'on' : ''}" id="set-vibe" role="switch" aria-checked="${settings.vibrate}"></button>
      </div>
    </div>

    <div class="section-title">Hydration</div>
    <div class="stat" style="padding:4px 16px">
      <div class="settings-row">
        <div><div class="sr-label">Water reminders</div><div class="sr-sub">Nudge you to drink during a workout</div></div>
        <button class="toggle ${settings.hydration ? 'on' : ''}" id="set-hydration" role="switch" aria-checked="${settings.hydration}"></button>
      </div>
      <div class="settings-row">
        <div><div class="sr-label">Remind every</div><div class="sr-sub">Minutes between reminders</div></div>
        <input class="mini-input" id="set-hydration-min" type="number" inputmode="numeric" value="${settings.hydrationMin}" />
      </div>
    </div>

    <div class="section-title">Effort &amp; pain</div>
    <div class="stat" style="padding:4px 16px">
      <div class="settings-row">
        <div><div class="sr-label">Record pain</div><div class="sr-sub">Adds a "Flag pain" button to each set; a flag holds progression. A coach can set this for a client.</div></div>
        <button class="toggle ${settings.recordPain ? 'on' : ''}" id="set-pain" role="switch" aria-checked="${settings.recordPain}"></button>
      </div>
    </div>

    <div class="section-title">Units</div>
    <div class="stat" style="padding:4px 16px">
      <div class="settings-row">
        <div><div class="sr-label">Weight unit</div></div>
        <div class="rest-chips">
          <button class="chip ${settings.unit === 'kg' ? 'active' : ''}" data-unit="kg">kg</button>
          <button class="chip ${settings.unit === 'lb' ? 'active' : ''}" data-unit="lb">lb</button>
        </div>
      </div>
    </div>

    <div class="section-title">Data</div>
    <div class="stat" style="padding:4px 16px">
      <div class="settings-row">
        <div><div class="sr-label">Back up now</div><div class="sr-sub">Save a copy to Files, iCloud or email · Last backup: ${settings.lastBackupAt ? fmtDate(settings.lastBackupAt) : 'never'}</div></div>
        <button class="btn btn-ghost" id="set-export">Back up</button>
      </div>
      <div class="settings-row">
        <div><div class="sr-label">Restore from backup</div><div class="sr-sub">Adds the workouts from a backup file — nothing already here is removed</div></div>
        <label class="btn btn-ghost" for="set-import-file">Restore</label>
        <input type="file" id="set-import-file" accept="application/json,.json" hidden />
      </div>
      <p class="sr-sub" style="margin:8px 0 12px">On iPhone, deleting the home-screen icon also deletes this app's data. Back up before removing it.</p>
      <div class="settings-row">
        <div><div class="sr-label">Reset this profile</div><div class="sr-sub">Clears ${escapeHtml(currentProfile().name)}'s workouts &amp; plan</div></div>
        <button class="btn btn-danger" id="set-reset">Reset</button>
      </div>
    </div>

    <p class="center muted mt16" style="font-size:12px">Lift Tracker · v32 · data stored on this device</p>`;

  $('[data-back]').addEventListener('click', () => { renderHome(); window.scrollTo(0, prevScroll); });
  $('#set-profiles').addEventListener('click', renderProfiles);

  $('#set-rest').addEventListener('change', (e) => {
    settings.rest = Math.max(5, Math.min(900, Math.round(num(e.target.value)) || 90));
    e.target.value = settings.rest;
    save(KEY.settings, settings);
  });
  $('#set-sound').addEventListener('click', (e) => {
    settings.sound = !settings.sound; e.target.classList.toggle('on', settings.sound);
    save(KEY.settings, settings); if (settings.sound) soundPreview();
  });
  $('#set-vibe').addEventListener('click', (e) => {
    settings.vibrate = !settings.vibrate; e.target.classList.toggle('on', settings.vibrate);
    save(KEY.settings, settings); if (settings.vibrate) vibrate(80);
  });
  $('#set-hydration').addEventListener('click', (e) => {
    settings.hydration = !settings.hydration; e.target.classList.toggle('on', settings.hydration);
    save(KEY.settings, settings); if (settings.hydration) unlockAudio();
  });
  $('#set-hydration-min').addEventListener('change', (e) => {
    settings.hydrationMin = Math.max(1, Math.min(120, Math.round(num(e.target.value)) || 15));
    e.target.value = settings.hydrationMin;
    save(KEY.settings, settings);
  });
  document.querySelectorAll('[data-unit]').forEach((b) =>
    b.addEventListener('click', () => {
      settings.unit = b.dataset.unit; save(KEY.settings, settings); openSettings();
    }));
  document.querySelectorAll('[data-theme-opt]').forEach((b) =>
    b.addEventListener('click', () => {
      settings.theme = b.dataset.themeOpt; save(KEY.settings, settings); applyTheme(); openSettings();
    }));
  $('#set-pain').addEventListener('click', (e) => {
    settings.recordPain = !settings.recordPain; e.target.classList.toggle('on', settings.recordPain);
    save(KEY.settings, settings);
  });
  $('#set-export').addEventListener('click', exportData);
  $('#set-import-file').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importData(f);
  });
  $('#set-reset').addEventListener('click', (e) => armThen(e.target, 'Tap again to erase', () => {
    [KEY.history, KEY.active, KEY.last, KEY.settings, KEY.plan, KEY.warmup].forEach((k) => localStorage.removeItem(k));
    loadProfileState();
    toast('Profile reset');
    renderHome();
  }));
}

// Back up everything for this profile as a JSON file. On phones, use the
// share sheet so it can be saved to Files / iCloud / sent by email; elsewhere,
// fall back to a download.
async function exportData() {
  const stamp = new Date().toISOString().slice(0, 10);
  const json = JSON.stringify({ app: 'lift-tracker', version: 1, profile: currentProfile(), history, last, settings, plan: userPlan, exportedAt: new Date().toISOString() }, null, 2);
  const name = `lift-tracker-backup-${stamp}.json`;
  const markDone = () => { settings.lastBackupAt = Date.now(); save(KEY.settings, settings); };
  try {
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Lift Tracker backup' });
      markDone();
      toast('Backup saved');
      if (document.getElementById('set-export')) openSettings();
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;   // user cancelled the share sheet
  }
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  markDone();
  toast('Backup downloaded');
  if (document.getElementById('set-export')) openSettings();
}

// Restore from a backup file. History is MERGED (by session id), so restoring
// never deletes workouts that are already on the phone. Plan, settings,
// last-used weights and profile details come back from the backup.
function importData(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try { data = JSON.parse(reader.result); } catch (e) { toast("That file isn't a Lift Tracker backup"); return; }
    if (!data || (!Array.isArray(data.history) && !data.plan)) { toast("That file isn't a Lift Tracker backup"); return; }
    const byId = new Map();
    [...(data.history || []), ...history].forEach((h) => { if (h && h.id) byId.set(h.id, h); });
    const before = history.length;
    history = [...byId.values()].sort((a, b) => (b.date || 0) - (a.date || 0));
    if (data.plan && data.plan.days && data.plan.order) userPlan = data.plan;
    last = Object.assign({}, data.last || {}, last);
    settings = Object.assign({}, DEFAULT_SETTINGS, data.settings || {}, { lastBackupAt: settings.lastBackupAt });
    if (data.profile) {
      const p = currentProfile();
      Object.assign(p, sanitizeBackupProfile(data.profile));
      p.onboarded = true;
      saveProfiles();
    }
    ensureRoutines();
    save(KEY.history, history); savePlan(); save(KEY.last, last); save(KEY.settings, settings);
    applyTheme();
    const added = history.length - before;
    toast(`Restored · ${added} workout${added === 1 ? '' : 's'} added`, 3200);
    renderHome();
  };
  reader.onerror = () => toast("Couldn't read that file");
  reader.readAsText(file);
}

/* ================================================================== *
 * Boot
 * ================================================================== */
const LOGO_SVG = `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect x="1" y="9" width="3" height="6" rx="1" fill="currentColor"/>
  <rect x="20" y="9" width="3" height="6" rx="1" fill="currentColor"/>
  <rect x="4" y="7" width="3" height="10" rx="1" fill="currentColor"/>
  <rect x="17" y="7" width="3" height="10" rx="1" fill="currentColor"/>
  <rect x="7" y="11" width="10" height="2" rx="1" fill="currentColor"/>
</svg>`;

// First-run setup for a new profile; otherwise restore mid-workout or home.
if (!currentProfile().onboarded) renderOnboarding(currentProfile().id, false);
else if (active) renderWorkout();
else renderHome();

// Unlock the audio context on the first tap so the timer can make sound later
// (iOS Safari blocks audio that didn't originate from a user gesture).
window.addEventListener('pointerdown', () => unlockAudio(), { once: true });

// When the user returns to the app during a rest, refresh the count instantly
// (in case throttling let it drift) and re-acquire the wake lock.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    unlockAudio();   // recover audio if a music app suspended our context
    syncWake();      // re-acquire the screen lock (it's dropped when hidden)
    if (!timerSheet.hidden && !timer.paused && !timer.done) tick();
  }
});

// Register the service worker for offline use (ignored on file://) and keep
// the app current: check for a new version on launch and whenever the app is
// brought back to the foreground; when a new version takes over, reload once
// (workout progress is saved, so nothing is lost).
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch(() => {});
  });
}

// Ask the browser to keep this app's storage permanently (not evicted under
// storage pressure). Harmless if unsupported or declined.
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});


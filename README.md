# Lift Tracker

A mobile-first workout tracker for the **Fat Loss & Core Strength** plan. Log the
weight you use, run a rest timer between sets with an interval you choose, and see
a dashboard of your progress. Works offline and installs to your phone's home
screen (it's a PWA). No accounts, no server — your data lives on your device.

## Features

- **Four workout days built in** — Push, Pull, Full Body + Core, Core + Conditioning — with your exact exercises, sets, reps and injury notes.
- **Weight + reps logging** per set, with your last-used weight pre-filled next time. Add or delete sets on the fly, and if a machine is taken you can **swap, add or remove an exercise mid-workout** (just for that session — your saved plan is untouched).
- **Rest timer** that auto-starts when you tick a set complete. Pick the interval (30 / 45 / 60 / 90 / 120 / 180s or a custom value), ±15s on the fly. The screen is kept awake for the whole workout so the phone won't auto-lock mid-session and miss the beep. You can also run the timer on its own — tap the ⏱ button on the home screen — for when you just want a timer without logging a workout.
- **Supersets** — tap **Link as superset** between two (or more) consecutive exercises to pair them — in a day editor (saved for every future session) *or* on the fly during a workout (that session only). Grouped moves render as one linked block and you log each move's sets on its own card — but the rest timer stays quiet between them and only fires after the last move in the group, so you go straight from one exercise into the next. Tap the connector again to unlink.

> **Note on sound while the phone is locked:** if you manually lock an iPhone (or leave the app), the browser suspends the page — timers and sound can't run in the background, and there's no web workaround for that. Keeping the app on-screen (the workout keeps the screen awake for you) means the beep fires on time, even with music playing in the background.
- **Timer sounds** — a soft start cue, a 3·2·1 countdown blip, and an ascending finish chime (plus vibrate). All generated in-app with the Web Audio API, so nothing to download and it works offline. Toggle in Settings.
- **Workout time** — a live elapsed clock ticks in the header while you train, and the dashboard shows your cumulative "total time trained".
- **Hydration reminders** — during a workout it nudges you to drink water at your chosen interval (default every 15 min) with a gentle sound, vibrate and on-screen prompt. Configurable / switch-off in Settings.
- **Progression prompts** — follows the plan's "every ~2 weeks, if it's easy, nudge it up" rule. When you've held a weight for 2+ sessions while hitting the top of the rep range, the dashboard flags the lift as *Ready to progress* and the workout screen shows a one-tap button to load the suggested next weight (+2.5 kg / +5 lb, or +1 rep / +5s for bodyweight moves and holds).
- **Tabbed navigation** — a bottom tab bar splits the app into **Home** (every workout listed with the suggested one tagged, so you always choose what to start, plus your stats), **Progress** (charts, ready-to-progress and personal bests), **History** (sessions from the last 30 days) and **You** (profile photo, settings) — no more one endless scroll.
- **Avatar** — tap the avatar on the You tab to pick one from the built-in library, upload a photo (resized on your device), or use your initial.
- **Light & dark themes** — a blue identity in both; choose System, Light or Dark in Settings → Appearance (saved per profile).
- **Effort & optional pain** — after you tick a set complete: **How did it feel?** Easy · Just right · Hard, plus an optional **Any pain?** flag. Easy at the top of the rep range brings the progress nudge *sooner*; Hard is treated as the right training zone; a pain flag *holds* progression with a gentle "keep the load the same" caution. Pain recording can be switched on/off in Settings → Effort & pain (a coach can set it for a client). Everything is optional and never blocks logging.
- **Dashboard graphs** — a workout-volume bar chart over your recent sessions, and a per-exercise weight-progress line chart with an exercise picker. Drawn as inline SVG (no chart libraries), so they work offline too.
- **Dashboard stats** — total workouts, this-week count, day streak, total volume lifted, recent sessions, and personal bests per exercise.
- **Workout types & filter** — every day is tagged Push, Pull, Upper, Lower, Legs, Full body or Core & cardio. The tag comes from the day's name ("Push", "Leg day") or, failing that, from its exercises; you can set it yourself in the day editor. Filter chips on Home show just that kind of workout (Upper includes Push and Pull days).
- **Balance check** — expand a day (or open its editor) to see its sets split across push, pull, legs, core and cardio, with a one-line verdict judged against the kind of day it is. The **Plan balance** card on Home rates your whole week (push vs pull, upper vs lower, quads vs hamstrings/glutes, core, untrained muscle groups — protected areas aren't counted as gaps) and says what to add.
- **Customize exercises** — from the home screen, edit any day: add exercises, edit sets/reps/notes/type, reorder them, delete, or reset a day to the default plan. Changes stick for future workouts.
- **Exercise library** — 370+ exercises grouped by body part (Chest, Back, Shoulders, Biceps, Triceps, Forearms, Quads, Hamstrings, Glutes, Calves, Core, Full Body, Cardio & Conditioning), covering barbell, dumbbell, cable, Smith machine, machines, kettlebell, bodyweight and bands, plus plyometrics, Olympic lifting, CrossFit and every Hyrox station. Filter by style with one tap or search by name, body part or tag. Bundled in the app, so it works offline. It's *joint-aware*: movements that load a joint you've chosen to protect are flagged ⚠.
- **Edit past workouts** — tap any recent session to fix a logged weight or rep, toggle whether a set counts, or delete the session. Volume and stats update automatically.
- **Pre / post-workout segments with timers** — each training day has a **Pre-workout** and a **Post-workout** segment, and you choose the *type* of each: **Warm-up**, **Stretch**, **Cardio**, or **None**. Picking a type sets the segment up with sensible defaults (which you can then edit). Every move has a name and a duration in seconds (e.g. 30s), and during the workout each move shows a **▶ timer** you tap to run its countdown (same beeps as the rest timer). Edit per day in the day editor — pick the type, then add / rename / reorder / delete moves and set each one's seconds. Switching a type only auto-loads defaults when you haven't customised the list, so your edits are never lost.
- **Offline-first PWA** — add to home screen; it runs with no signal in the gym.
- **Your data, backed up** — everything is stored on your device. Settings → **Back up now** saves a copy to Files / iCloud / email via the share sheet, and **Restore from backup** brings it back (history is merged, so restoring never deletes anything). Home reminds you if you haven't backed up in a week. ⚠️ On iPhone, deleting the home-screen icon deletes the app's data — back up first.
- **Updates itself** — the app checks for a new version whenever you open it and loads it automatically; no need to remove and re-add the icon.

## Run it locally

It's plain static files — no build step. Either open `index.html` directly, or
serve the folder (needed for the service worker / offline to activate):

```bash
python3 -m http.server 8080
```

Then visit `http://localhost:8080` on your phone (same Wi-Fi) or computer.

## Host it on GitHub Pages

This repo already includes the same auto-deploy workflow as your other sites
(`.github/workflows/deploy.yml`). Once pushed:

```bash
git remote add origin git@github.com:Dogma23/workout-tracker.git
git push -u origin main
```

Then in the repo on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions.**
Every push to `main` republishes automatically. Your site will be at
`https://dogma23.github.io/workout-tracker/`. Open that on your phone and
**Add to Home Screen**.

## Editing your program

All exercises live in [`js/plan.js`](js/plan.js) — edit the names, sets, reps or
notes there and the app updates. Bump the `CACHE` version in `sw.js` after any
change so the offline copy refreshes.

## Roadmap

Under analysis (paused):
- **PT plan sharing — Option A** — trainers set up a company profile and share a
  branded workout plan with clients via a link (no backend); clients import in one
  tap. Direction chosen (one-time unlock, target = beginner PTs on PDFs/WhatsApp,
  stay web not native). Paused pending demand validation. The full commercial SaaS
  version is shelved unless demand shows.

Future / not scheduled:
- **Native app** — wrap the existing PWA in a thin native shell (e.g. Capacitor)
  from the *same* single codebase — a wrap, **not** a native rewrite — to gain
  reliable background rest-timer sound/notifications when the phone is locked,
  durable storage, and an App Store / Play Store presence for easier monetisation.
  **Deferred** until the web redesign ships *and* there's a real trigger — the
  locked-screen timer becoming a daily blocker, or the PT product validating.

Ideas (not scheduled):
- Pick-a-plan starter templates (Full Body, Push/Pull/Legs, Upper/Lower, bodyweight)
- Auto-substitute risky exercises for safe alternatives based on the chosen injuries
- Cloud sync / backup

Recently shipped: light redesign · multi-profile · smart injury-aware cautions ·
1–7 custom training days (add/rename/remove) · exercise library · hydration
reminders · workout timer/clock · how-to links · mid-workout add/swap/reorder ·
supersets (grouping + smart rest) · per-set effort tags (feel-aware progression) ·
per-day pre/post-workout segments (warm-up / stretch / cardio / none) with per-move timers ·
**v21–24 redesign**: tabbed navigation, blue light/dark themes, Kanit + Sarabun type, effort ladder + optional pain flag.

---

> ⚠️ Get your GP or physio to sign off on the specific knee/shoulder movements
> before you start. This plan avoids overhead pressing, bench press, pull-ups and
> deep unsupported squats, but only a professional who's seen your joint move can
> confirm what's safe for you.

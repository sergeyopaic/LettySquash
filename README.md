# Letty Squash

A squash scoring app for players who referee their own matches. Score a match
point by point on your phone, let the app keep track of the serve and the score,
and share a result card when it's over. Letty the otter keeps you company.

**Live demo:** https://letty-squash.vercel.app

| Home | Live scoreboard | Match scorecard |
| --- | --- | --- |
| <img src="docs/screenshots/home.png" alt="Home screen with Quick Match, competitions and recent matches" width="250"> | <img src="docs/screenshots/scoreboard.png" alt="Live scoreboard at 7–5 with serve side, rally log and appeal buttons" width="250"> | <img src="docs/screenshots/scorecard.png" alt="Match scorecard with duration, rallies and a game-by-game breakdown" width="250"> |

## Features

- **Live scoreboard** — tap a player to give them the point. The app tracks the
  server, the service box and hand-outs, keeps a rally log and a match timer, and
  lets you undo a mistake.
- **Referee decisions** — handle an appeal as a let, a stroke or no let.
- **Match formats** — best of 3, best of 5 or a single game; PARS to 11 or 15;
  optional two-point gap at deuce and handicap starts.
- **Quick Match** — pick two players on the home screen and start refereeing.
- **Competitions** — leagues (round-robin), interclub 4v4, groups with knockout,
  single and double elimination.
- **Match history** — every match with its duration, rally count, appeals and a
  game-by-game breakdown, plus a rally-flow view of how the points went.
- **Match photo** — export a result card to share: four mascot backgrounds, a plain
  navy one, or your own photo behind the score.
- **Players** — profiles with handedness, matches played, win/loss record, win rate
  and rating, with optional nicknames and notes.
- **Built-in guides** — how to play squash and how to use the app.
- **Works offline** — after the first online visit finishes preparing offline
  files (check Settings → Data), the app can start without a network connection.
  Scores remain stored in the browser, with no account or shared server.
- **Database backups** — Settings → Data exports players, history, competitions,
  settings and the active match to JSON. Restore previews the file and asks before
  replacing this device's data; a restored match starts paused.
- **Optional club sync** — configured clubs can approve referee devices, share a
  roster and results, opt into durable offline checkpoints and confirm referee
  handoffs. See the [sync runbook](docs/notes/CLUB_OFFLINE_SYNC.md) for setup and limits.

| Match photo styles | History | Players |
| --- | --- | --- |
| <img src="docs/screenshots/match-photo.png" alt="Choosing a background for the match photo" width="250"> | <img src="docs/screenshots/history.png" alt="Match history with filters by competition type" width="250"> | <img src="docs/screenshots/players.png" alt="Player profiles with match counts, win rate and rating" width="250"> |

The screenshots show the demo data the app starts with.

## Tech

- React 19 and TypeScript, built with Vite
- Tailwind CSS
- `lucide-react` for icons, `canvas-confetti` for the winner's moment
- `localStorage` for persistence
- Oxlint for linting

On a desktop the app is shown inside an iPhone frame; a switch at the top changes
it to fullscreen.

The `ios/` folder contains an older SwiftUI prototype requiring separate Xcode validation.

## Run it locally

```bash
npm install
npm run dev
```

Then open the address Vite prints (http://localhost:5173 by default).

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run lint` | Run Oxlint |
| `npm test` | Run scoring, storage, names and tournament regression tests |
| `npm run test:e2e` | Build and test in Chromium and WebKit (install with `npx playwright install chromium webkit` first) |
| `npm run test:db` | Test actual club SQL migrations and access boundaries; native PostgreSQL in CI |
| `npm run test:club:e2e` | Test configured club access, results and offline handoffs with a mock gateway |

## Project notes

Working notes — the audit, the backend plan and the to-do lists — are in
[docs/notes/](docs/notes/). Most of them are in Russian.

The latest readiness audit and verification results are in
[the 28 November 2026 audit](docs/notes/AUDIT_2026-11-28.md).
Follow-up fixes and remaining release checks are tracked in
[release readiness](docs/notes/RELEASE_READINESS.md).

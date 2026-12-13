# Bouncy Santa

A web dashboard for a Christmas carnival stall. Players enter their name and score from the physical ball game, and can optionally take a festive photo or a seven-second video. The display combines a score leaderboard and a rotating media gallery with QR downloads.

## Interface

![Score entry and photo booth](docs/screenshots/score-entry-and-photo-booth.png)

*Score entry and photo booth — archived interface, cropped for privacy.*

## How it works

```mermaid
flowchart TD
    A[Enter name and physical game score] --> B{Capture a photo or video?}
    B -->|Yes| C[Camera + canvas filters]
    B -->|No| E[Submit entry]
    C --> D[Preview and consent]
    D --> E
    E --> F[Worker validates request]
    F --> G[(D1 scores and metadata)]
    F --> H[(R2 optional capture)]
    G --> I[Leaderboard and gallery]
    H --> I
    I --> J[QR code and download]
```

## Project structure

- `src/page.html` — event dashboard, leaderboard, live camera filters, recording, gallery and organizer UI.
- `src/worker.js` — HTTP API, score validation, organizer login, upload and download routes.
- `migrations/0001_entries.sql` — database table for scores and capture metadata.
- `wrangler.toml` — Cloudflare Worker, D1 and R2 local configuration.

## Run locally

You need Node.js (22 or newer) and npm.

```sh
npm install
cp .dev.vars.example .dev.vars
# Edit .dev.vars to set your own ADMIN_PASSWORD
npm run db:local
npm run dev
```

Open the localhost URL printed by Wrangler. Use HTTPS or localhost to access the camera. To test organizer features, sign in with username `organizer` and the password you configured. No live event data or credentials are included.

## Technology

HTML, CSS, JavaScript, Canvas, MediaRecorder, Cloudflare Workers, D1 (SQLite), R2 object storage and QR codes.

## Notes

This is a portfolio export of the event project. Scores are manually entered and the original UI uses periodic refresh rather than a websocket. For public production deployment, add abuse prevention, stronger organizer authentication and a clear retention policy; QR download links are accessible to anyone who has the link. Do not reuse production credentials or upload real personal photos for a demo.

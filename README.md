# LiveKit Live Session

Real-time live-session feature for Ar Rauda — a live Islamic media platform.
It owns the full media lifecycle of a broadcast: **ingest → stream → archive →
on-demand playback**, built on [LiveKit](https://livekit.io) with a
webhook-driven state machine.

> **Note** — this is a single feature module extracted from Ar Rauda's NestJS
> monorepo as a code sample. The `@ar-rauda/*` imports resolve to shared
> infrastructure (Redis, schemas, LiveKit helpers) that lives in the parent
> workspace, so this folder is meant to be read, not built standalone.

## What it does

A host opens a live audio session from the app; listeners join from anywhere.
The session is streamed in real time, recorded, and — once the host ends it —
automatically turned into a Video-on-Demand "Lecture" (HLS) that stays available
for replay. No third-party embedded player; the whole pipeline is owned here.

## Architecture

The session lifecycle is driven entirely by **LiveKit server webhooks**, so the
backend never polls — it reacts to events as they happen:

```
host starts ──▶ POST /live/start ──▶ mint LiveKit token + stash metadata (Redis)
                                          │
LiveKit webhooks ──▶ POST /live/webhook ──┤
                                          ├─ room_started     → persist LiveSession (Mongo)
                                          ├─ track_published  → start RTMP egress  (go live)
                                          └─ room_finished    → archive to HLS VOD + cleanup
```

| Event / Route        | Handler                  | Responsibility                                              |
| -------------------- | ------------------------ | ---------------------------------------------------------- |
| `POST /live/start`   | `startLive`              | Validate, mint scoped LiveKit token, stash room metadata in Redis |
| `room_started`       | `handleRoomStarted`      | Hydrate stashed metadata → persist a `LiveSession`         |
| `track_published`    | `startStreaming`         | Kick off **RTMP egress** (grid layout) → mark session live |
| `room_finished`      | `handleRoomFinished`     | Parse recorded HLS manifest, compute duration/size, create a VOD `Lecture`, clean up |
| `POST /live/join-session` | `handleUserJoin`    | Track viewers + publish live stats over Redis pub/sub      |
| `POST /live/comment` | `comment`                | Live chat, cursor-paginated by `createdAt`                 |

## Technical highlights

- **Webhook-driven, not polled** — the session state machine reacts to LiveKit
  events; no cron, no busy-waiting.
- **RTMP egress pipeline** — on the host's first published track, the room is
  pushed to an RTMP endpoint for external distribution and recording.
- **Automatic VOD archiving** — on `room_finished`, the recorded HLS manifest
  (`index.m3u8`) is parsed directly: `#EXTINF` lines are summed for total
  duration and each segment is `HEAD`-ed for byte size, producing accurate
  media metadata without re-downloading the stream.
- **Redis as transient + realtime layer** — pre-go-live metadata is parked in
  Redis (keyed by room SID) and handed off on `room_started`; live viewer count
  and remaining session time are pushed to subscribers via the `live.stats`
  pub/sub channel.
- **Cross-feature handoff** — "Kajian Bareng" rooms (a separate group-room
  feature) are detected by slug on `room_finished` and transitioned to
  `COMPLETED` before the standard Lecture-archival path runs.

## Layout

```
src/lib/
├─ live-session.controller.ts   # HTTP + LiveKit webhook surface
├─ live-session.service.ts      # lifecycle state machine + HLS metadata parsing
├─ livekit.module.ts            # wiring + raw-body middleware for webhook verification
├─ live-session.swagger.ts      # OpenAPI decorators
└─ dto/                         # request + webhook event DTOs
```

## Configuration

Runtime configuration is read via `ConfigService` — no secrets are hardcoded:

| Env var           | Purpose                                                    |
| ----------------- | ---------------------------------------------------------- |
| `RTMP_URL`        | RTMP egress target the live room is pushed to              |
| `S3_URL`          | Base URL of the MinIO/S3 bucket holding recorded HLS       |
| `HOST`            | Public API host used to build viewer join links           |
| `LIVE_WORKER_URL` | Background worker notified when a session finishes         |

## Stack

NestJS · LiveKit · RTMP · MongoDB (Mongoose) · Redis · HLS · MinIO/S3

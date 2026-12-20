# Nimue

Nimue is a personal assistant and secretary for your day-to-day life. It keeps tasks in a
simple list (with detailed context stored underneath for the AI), remembers edits you make and
brings them up in conversation, saves vague quick phrases to **Clarify** (also understood as
Inbox or Triage) for the next conversation, runs a spoken review in a British voice, schedules
notifications written in a tone that matches your recent chats, and gives you a highlighted-tasks
Android home-screen widget.

Everything is multi-user and per-user isolated. Each user brings their own OpenRouter API key and
chooses their models in Settings.

## Repository layout

```
apps/
  android/        Kotlin + Jetpack Compose + Glance app (APK)
  server/         Node/TypeScript API (Fastify, Drizzle, Postgres, OpenRouter)
  web/            Astro + SolidJS + SCSS admin/app web client
packages/
  shared/         Shared Zod schemas, DTOs, model defaults and recurrence helpers
docker-compose.yml
.env.example
```

## Stack

- **Android**: Kotlin, Jetpack Compose (Material 3), Room, Jetpack Glance widgets, WorkManager,
  Ktor client, kotlinx.serialization, EncryptedSharedPreferences.
- **API**: Node 24, TypeScript, Fastify 5, Drizzle ORM, `pg`, Zod, Argon2id, Vitest.
- **Web**: Astro 5, SolidJS islands, SCSS (no Tailwind).
- **Database**: PostgreSQL (provided externally; not containerised by this repo).
- **AI**: OpenRouter only — chat/classification/review, TTS (`/audio/speech`), STT
  (`/audio/transcriptions`).

## Default models

The server defaults live in `.env` and can be overridden per user in Settings:

| Role                    | Default model                       | Notes                                                                                                         |
| ----------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Chat / capture / review | `deepseek/deepseek-v4.1-flash-1214` | Alternative suggested: `google/gemini-3.5-flash-lite`                                                         |
| TTS                     | `google/gemini-3.8-flash-lite-tts`  | Voice `Leda`, instructions "Speak with a natural British accent.", response format `wav`                      |
| STT (server fallback)   | `qwen/qwen-audio-3.1-asr-flash`     | Android uses the system SpeechRecognizer by default; `/api/transcribe` is available as a server-side fallback |

**Android speech-to-text**: the app uses Android's built-in `RecognizerIntent`/speech service
(no key, no extra cost, available on Google-enabled devices; offline availability depends on the
device's speech packs). The server also exposes `POST /api/transcribe` using
`qwen/qwen-audio-3.1-asr-flash` if you prefer a consistent cheap ASR model across devices.

## Environment variables

Copy `.env.example` to `.env` at the repo root and fill it in. The server loads `.env` from the
current directory or repo root; Docker Compose reads it via `env_file`.

| Variable                                          | Required    | Description                                                                                                                              |
| ------------------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                        | no          | `development` / `test` / `production`                                                                                                    |
| `HOST`, `PORT`                                    | no          | API bind address (default `0.0.0.0:3000`)                                                                                                |
| `WEB_ORIGIN`                                      | yes in prod | Public web origin, e.g. `https://nimue.example.com` (CORS + cookies)                                                                     |
| `DATABASE_URL`                                    | yes         | Postgres connection string for the app database                                                                                          |
| `TEST_DATABASE_URL`                               | tests       | Separate Postgres database for integration tests                                                                                         |
| `APP_SECRET`                                      | yes         | Long random string (e.g. `openssl rand -hex 32`). Encrypts stored user OpenRouter keys and signs session cookies. Required in production |
| `SIGNUP_ALLOWLIST`                                | no          | Comma-separated allowed emails; empty = open registration                                                                                |
| `SESSION_TTL_DAYS`                                | no          | Web cookie session lifetime (default 30)                                                                                                 |
| `DEVICE_TOKEN_TTL_DAYS`                           | no          | Android bearer token lifetime (default 365)                                                                                              |
| `OPENROUTER_BASE_URL`                             | no          | Default `https://openrouter.ai/api/v1`                                                                                                   |
| `OPENROUTER_APP_TITLE`, `OPENROUTER_HTTP_REFERER` | no          | Sent as `X-Title` / `HTTP-Referer` to OpenRouter                                                                                         |
| `DEFAULT_CHAT_MODEL`                              | no          | Default chat/capture/review model                                                                                                        |
| `DEFAULT_TTS_MODEL`                               | no          | Default TTS model                                                                                                                        |
| `DEFAULT_TTS_VOICE`                               | no          | Default voice (`Leda`)                                                                                                                   |
| `DEFAULT_TTS_INSTRUCTIONS`                        | no          | Default delivery instructions (British accent)                                                                                           |
| `DEFAULT_STT_MODEL`                               | no          | Default server-side transcription model                                                                                                  |
| `CONTEXT_CONDENSE_CHAR_THRESHOLD`                 | no          | Un-condensed conversation size before old messages are summarised into memories (default `12000` chars ≈ 3000 tokens)                    |
| `CONTEXT_RECENT_MESSAGES`                         | no          | Recent messages kept verbatim in context (default 12)                                                                                    |
| `CONTEXT_KEEP_AFTER_CONDENSE`                     | no          | Messages kept verbatim after condensation (default 6)                                                                                    |
| `API_PROXY_TARGET`                                | dev web     | Vite dev proxy target for `/api` (default `http://localhost:3000`)                                                                       |
| `PUBLIC_API_BASE`                                 | no          | Absolute API base URL for the browser; leave empty for same-origin `/api`                                                                |

**OpenRouter key is not an env variable.** Each user signs in and enters their own key in the app
or web Settings; the first thing needed for any AI feature to function is adding a key and choosing
a model. Keys are encrypted at rest with AES-256-GCM derived from `APP_SECRET`, and only a masked
hint is shown back.

## Local development

Prerequisites: Node 24+, pnpm 12+, a PostgreSQL database, and (for Android) JDK 17+ and the Android
SDK.

```bash
cp .env.example .env
# edit .env with your Postgres URL + APP_SECRET
pnpm install
pnpm --filter @nimue/shared build
pnpm --filter @nimue/server db:migrate      # applies apps/server/drizzle/*.sql
pnpm dev:server                             # http://localhost:3000
pnpm dev:web                                # http://localhost:4321 (proxies /api to :3000)
```

Other root scripts:

```bash
pnpm typecheck    # shared + server tsc, web astro check
pnpm build        # shared + server + web production builds
pnpm test         # server unit tests; integration test runs when TEST_DATABASE_URL is set
pnpm format       # prettier
```

### Database migrations

The SQL migration lives in `apps/server/drizzle/0000_*.sql` (generated with
`pnpm --filter @nimue/server db:generate`). Apply it with:

```bash
pnpm --filter @nimue/server db:migrate
```

The migration runner also works against a compiled build: `node apps/server/dist/db/migrate.js`.

### Tests

- Unit tests cover shared schemas/recurrence, crypto helpers and basic API routes.
- `apps/server/test/integration.test.ts` exercises register → device token → tasks → edits →
  completion → Clarify capture → sync against a real database. It is skipped unless
  `TEST_DATABASE_URL` is set.

## Docker

The compose file builds from per-service Dockerfiles (context is the repo root, so the Dockerfiles
can also be built directly elsewhere):

```bash
docker build -f apps/server/Dockerfile -t nimue-server .
docker build -f apps/web/Dockerfile -t nimue-web .
docker compose up -d --build
docker compose run --rm server node dist/db/migrate.js
```

- `server` exposes port 3000 only inside the compose network. It reads Postgres from
  `DATABASE_URL`.
- `web` serves the static Astro build through nginx on host port `8080` and proxies `/api/` to
  `server:3000`.
- Put your own HTTPS reverse proxy (Caddy or nginx) in front of `web:8080` and point it at your
  public domain. Set `WEB_ORIGIN` to that HTTPS origin. Do not expose Postgres publicly; use the
  existing external Postgres instance.

## Feature overview

### Tasks

- **Simple list, complex underneath**: each task has a short `title` (list line) and an AI-visible
  `description`, plus category, priority, due date, scheduled start, recurrence, reminders,
  highlighted flag and status.
- **Inline editing** on web (pencil → checkmark) and full task editor on Android (date/time
  pickers, recurrence presets, reminder offsets).
- **Recurrence** uses RFC 5545 RRULE strings with an IANA timezone; per-occurrence completion is
  stored in `task_occurrences` so recurring series are not broken by completing one instance.
- **Edit history**: every create/edit/complete/delete is an append-only `task_events` row with
  actor (`user` / `ai` / `system`) and before/after values. The AI context includes edits made
  since its last interaction so it can ask about them.
- **Categories** are per-user, seeded with Personal, Work, Home, Health, Errands, and fully
  editable from the web API/UI.

### Capture & Clarify

- Quick capture (`POST /api/capture`, web capture bar, Android capture + share target + Quick
  Settings tile) sends the phrase to the chat model, which decides whether it is a concrete task
  (with category, due/schedule, recurrence, reminders) or a **Clarification** — the official term
  for the “task discussion” list. The AI also recognises “Inbox” and “Triage” as the same list.
- If AI is not configured or fails, the phrase is safely saved to Clarify rather than lost.
- Pending Clarify items are included in the AI context and surfaced during reviews/chats; they can
  be promoted to tasks or dismissed.

### Conversation, memory & review

- All conversations and messages are stored permanently in Postgres (`conversations`, `messages`).
- Each AI turn rebuilds context from: persona, current tasks + descriptions, calendar events,
  pending Clarify items, recent task edits since the last assistant message, condensed memories,
  and recent verbatim messages.
- When a conversation exceeds the configured threshold, older messages (outside the recent window)
  are summarised into `memories` (`summary` + user `vibe`/tone). Condensation is recorded as a
  `system_events` row and every summary is visible in Settings → Usage & memory (and deletable per
  item).
- **AI actions through conversation** use a toolset shared by chat/review/capture:
  - Applied immediately: `create_task`, `create_event`, `add_clarification`, `promote_clarification`.
  - Proposed and awaiting confirmation: `update_task`, `complete_task`, `delete_task`,
    `update_event`, `delete_event`. Pending actions are stored in `pending_actions` and confirmed
    or rejected in the app/web.
- **Spoken review** (`POST /api/review`) generates a plain-prose review prioritising overdue, today,
  highlights, recent edits and Clarify items. `POST /api/review/tts` synthesises it with the user's
  TTS model/voice/instructions (default Gemini 3.8 Flash Lite TTS, `Leda`, British accent) and
  returns WAV bytes. Android plays it with MediaPlayer; web plays it in the browser.
- **Reminders**: tasks and events carry `reminder_spec` (relative offsets or absolute times). The
  server pre-generates a short `reminder_message` in the tone of the most recent conversation (e.g.
  calming if the user seems panicked; uses the latest `vibe` memory and recent messages). Android
  schedules local notifications via AlarmManager (exact when permitted), reschedules on boot/time
  changes/sync, and respects optional quiet hours.

### Calendar

- Custom in-app/web/widget calendar only (no external calendar integrations yet).
- **Standalone events** (meetings/appointments) live in their own `events` table with
  title, description, location, start/end, all-day, category, recurrence and reminders.
- The calendar view aggregates events, tasks with scheduled/due dates, and is available in the web
  app and Android. Tasks remain in their own list; events only appear on the calendar.

### Android specifics

- **Package**: `com.yermie.nimue`; **app name**: Nimue.
- **SDK levels**: compileSdk/targetSdk **36** (Android 16 — the current Android version when this
  was written), **minSdk 26** (Android 8.0, required for native `java.time`).
- **Widgets**: the main Glance widget “Nimue highlight” reads the local Room database and shows up
  to 5 open tasks (highlighted first, due-date ordered). Tapping the header opens the app; tapping
  a task deep-links to `nimue://task/{id}`. Tapping the widget from the launcher is supported.
  Widget refresh is triggered on local changes/sync and by the platform's periodic update.
- **Capture entry points**: main app capture (AI task or Clarify), Android share sheet
  (`ACTION_SEND` text/plain → prefilled capture), Quick Settings tile “Capture”, and deep links.
- **Auth**: signing in from the app automatically creates a hashed device bearer token (returned
  once over HTTPS and stored in EncryptedSharedPreferences). Web sessions use httpOnly cookies.
- **Sync**: local-first Room storage with WorkManager periodic sync (15 min minimum, network
  constrained), manual Reload, and a pending-mutation queue for task create/edit/complete/delete and
  Clarify additions made offline. Reminders are scheduled locally from Room.
- **Voice**: Android `RecognizerIntent` for speech-to-text input on the Assistant screen; TTS audio
  from the server is played via MediaPlayer. Server-side `/api/transcribe` is available as a
  fallback model integration.
- **Reminders prompt**: first launch requests `POST_NOTIFICATIONS`; exact timing uses
  `SCHEDULE_EXACT_ALARM` when allowed, otherwise falls back to inexact `setAndAllowWhileIdle`.

Build the APK:

```bash
cd apps/android
./gradlew :app:assembleDebug
# output: app/build/outputs/apk/debug/app-debug.apk
```

The Gradle wrapper (`gradlew`, `gradlew.bat`, `gradle/wrapper/gradle-wrapper.jar`) is included.
Create `apps/android/local.properties` with `sdk.dir=/path/to/Android/Sdk` (or set
`ANDROID_HOME`). The project was compiled with AGP 8.10.0, Kotlin 2.1.21, Gradle 8.11.1, Compose BOM
2025.05.00.

## API summary

All routes are prefixed with `/api`. Web uses the `nimue_session` httpOnly cookie; Android uses
`Authorization: Bearer <device-token>`.

- **Auth**: `POST /auth/register`, `POST /auth/login` (`client: "android"` returns `deviceToken`),
  `POST /auth/logout`, `GET /auth/me`, `POST /auth/verify-password`, `GET /auth/devices`,
  `DELETE /auth/devices/:id`, `POST /auth/device-token`.
- **Settings & models**: `GET/PATCH /settings`, `PUT/DELETE /settings/openrouter-key`,
  `POST /settings/verify-key`, `GET /models?kind=chat|tts|stt`.
- **Tasks**: `GET/POST /tasks`, `GET/PATCH/DELETE /tasks/:id`, `POST /tasks/:id/complete`,
  `POST /tasks/:id/reopen`, `GET /tasks/:id/events`, `POST /tasks/:id/reminder-message`,
  `GET /tasks/events`.
- **Categories**: `GET/POST /categories`, `PATCH/DELETE /categories/:id`.
- **Events**: `GET/POST /events`, `GET/PATCH/DELETE /events/:id`.
- **Clarify**: `GET/POST /clarifications`, `PATCH/DELETE /clarifications/:id`,
  `POST /clarifications/:id/promote`.
- **Capture & AI**: `POST /capture`, `POST /chat`, `GET /conversations`,
  `GET /conversations/:id`, `POST /review`, `POST /review/tts`, `POST /transcribe`,
  `GET /actions/pending`, `POST /actions/:id/confirm`, `POST /actions/:id/reject`.
- **Sync**: `GET /sync?since=ISO8601` returns categories, tasks, events, clarifications (including
  soft deletes via `updatedAt`/`deletedAt`) and pending actions changed since the cursor.
- **Transparency**: `GET /usage?days=N`, `GET /memories`, `DELETE /memories/:id`,
  `GET /system-events`.
- **Danger zone** (password re-entry required): `POST /danger/condense`,
  `POST /danger/clear-history`.
- **Health**: `GET /health`.

## Data model (Postgres)

`users`, `sessions`, `api_tokens`, `categories`, `tasks`, `task_events`, `task_occurrences`,
`clarifications`, `events`, `conversations`, `messages`, `memories`, `ai_usage`, `system_events`,
`pending_actions`. See `apps/server/src/db/schema.ts` and the generated SQL migration in
`apps/server/drizzle/`.

Every AI/TTS/STT/condensation call is recorded in `ai_usage` (kind, model, tokens, characters,
cost if returned by OpenRouter, generation id) and shown in Settings → Usage & memory. System
events record context condensations and history deletions; condensed memories are visible and can
be removed individually.

## Deliberately deferred

- External calendar sync (Google Calendar/CalDAV/device calendar overlay).
- Push (FCM) for instant web→phone delivery; sync is periodic/manual for now.
- Interactive voice review loop on Android beyond speech input in chat and spoken review playback.
- Play Store distribution and Play-specific exact-alarm policy work.
- Additional widgets beyond the highlighted-tasks widget (the data layer is ready for more Glance
  widgets).

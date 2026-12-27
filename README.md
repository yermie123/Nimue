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
| `DEFAULT_VOICE_MODEL`                             | no          | Default fast model for spoken/voice turns and quick reviews (default `google/gemini-3.5-flash-lite`)                                     |
| `DEFAULT_TTS_MODEL`                               | no          | Default TTS model                                                                                                                        |
| `DEFAULT_TTS_VOICE`                               | no          | Default voice (`Leda`)                                                                                                                   |
| `DEFAULT_TTS_INSTRUCTIONS`                        | no          | Default delivery instructions (British accent)                                                                                           |
| `DEFAULT_STT_MODEL`                               | no          | Default server-side transcription model                                                                                                  |
| `CONTEXT_CONDENSE_CHAR_THRESHOLD`                 | no          | Un-condensed conversation size before old messages are summarised into memories (default `120000` chars ≈ 30000 tokens)                  |
| `CONTEXT_RECENT_MESSAGES`                         | no          | Recent messages kept verbatim in context (default 40)                                                                                    |
| `CONTEXT_KEEP_AFTER_CONDENSE`                     | no          | Messages kept verbatim after condensation (default 20)                                                                                   |
| `CONTEXT_DIGEST_MIN_MESSAGES`                     | no          | Unsummarised messages before an incremental per-conversation digest runs in the background (default 8)                                   |
| `CONTEXT_DIGEST_MIN_CHARS`                        | no          | Minimum characters for an incremental digest (default 1200)                                                                              |
| `CONTEXT_DIGEST_KEEP_MESSAGES`                    | no          | Messages kept verbatim after an incremental digest (default 4)                                                                           |
| `GITHUB_API_BASE_URL`                             | no          | GitHub API base for the server-side release proxy (default `https://api.github.com`)                                                     |
| `GITHUB_TOKEN`                                    | no          | Optional GitHub token (public read) to raise the server's GitHub API rate limit                                                          |
| `UPDATE_REPO`                                     | no          | Default GitHub repo for app update checks (default `yermie123/Nimue`)                                                                    |
| `UPDATE_CHECK_TTL_SECONDS`                        | no          | How long the server caches the latest release response (default `900`)                                                                   |

Context settings are budgets for our own prompt assembly, not the model's context window. The
defaults are deliberately generous (roughly 30k tokens of un-condensed dialogue) so conversations
stay natural, but well below model maximums: every request also carries current tasks, events,
Clarify items, edit history and condensed memories, and sending a maxed-out window on every turn is
slower, costlier, and can make the model less focused. Older messages are never lost — they stay in
Postgres and are summarised into visible memories. You can raise these values if you have a
long-context model and want even more verbatim history, but leave headroom for the structured
context so requests do not hit the model's limit.
| `API_PROXY_TARGET` | dev web | Vite dev proxy target for `/api` (default `http://localhost:3000`) |
| `PUBLIC_API_BASE` | no | Absolute API base URL for the browser; leave empty for same-origin `/api` |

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
docker compose build
docker compose run --rm server node dist/db/migrate.js
docker compose up -d
```

- `server` exposes port 3000 only inside the compose network. It reads Postgres from
  `DATABASE_URL`.
- `web` serves the static Astro build through nginx on host port `8080` and proxies `/api/` to
  `server:3000`.
- Put your own HTTPS reverse proxy (Caddy or nginx) in front of `web:8080` and point it at your
  public domain. Set `WEB_ORIGIN` to that HTTPS origin. Do not expose Postgres publicly; use the
  existing external Postgres instance.

## Deploy

This section separates **one-time setup**, **first launch** (first deploy, first account, first
device) and **updates** (subsequent server/APK releases).

### 1. One-time setup (first deploy)

Prerequisites: Docker + Compose on the VPS, an existing external Postgres database, DNS pointing at
the VPS, and an HTTPS reverse proxy (Caddy/nginx). Docker is **not** used for Postgres.

1. **`.env`**
   - `APP_SECRET` is a long random value and is backed up somewhere safe. Rotating/losing it makes
     stored per-user OpenRouter keys undecryptable (users would have to re-enter them).
   - `WEB_ORIGIN` (and `OPENROUTER_HTTP_REFERER`) point at the public HTTPS origin with **no
     trailing slash** (e.g. `https://nimue.example.com`).
   - `DATABASE_URL` points at the production Postgres database (add `?sslmode=require` if the
     database requires TLS). Do not reuse `TEST_DATABASE_URL`.
   - `SIGNUP_ALLOWLIST` contains the emails allowed to register, or is intentionally empty for open
     signup. The first user must be on the allowlist if it is non-empty.
   - `NODE_ENV=production` (compose sets this) so cookies are `Secure` and the weak-secret guard is
     active.
2. **Build and migrate, then start**:
   ```bash
   docker compose build
   docker compose run --rm server node dist/db/migrate.js
   docker compose up -d
   ```
   Migration runners are concurrency-safe via an advisory lock. Only `web` publishes a host port
   (`8080`); keep `server:3000` internal and never expose Postgres publicly.
3. **HTTPS reverse proxy**: terminate TLS in front of `web:8080` and forward to the host port.
   Forward `X-Forwarded-For` and `X-Forwarded-Proto` (Caddy does both by default). The server trusts
   the proxy (`trustProxy: true`), which also makes per-IP rate limiting meaningful.
   ```caddyfile
   nimue.example.com {
     reverse_proxy 127.0.0.1:8080
   }
   ```
4. **Health check**: `GET /api/health` is liveness (no DB); `GET /api/ready` checks Postgres and
   returns `503` if it cannot connect. Use `/api/ready` for probes. Through the public origin:
   `https://<origin>/api/health` and `/api/ready`. Verify with
   `curl -fsS https://<origin>/api/ready`.
5. **Backups**: schedule `pg_dump` for the Postgres database and keep `APP_SECRET` in the same
   secret backup. Conversation history is permanent by design, so database backups are the main
   safety net.
6. **Rate limiting**: the API applies a global 600 req/min limit per IP and stricter limits on
   register/login/verify-password (10–20/min). If you put another proxy in front, preserve the
   client IP in `X-Forwarded-For`.
7. **Android release signing prerequisites**: create the release keystore once and add the GitHub
   Actions secrets before publishing the first APK release (see
   [Self-updating APK](#self-updating-apk)).
8. **Do not commit `.env`, keystores, or secrets.** `.env` and `*.keystore` are gitignored; the
   release keystore belongs in GitHub Actions secrets.

### 2. First launch (once, after the first deploy)

**Web / account**

1. Open the public URL and register the first account (must be in `SIGNUP_ALLOWLIST` if set), then
   sign in.
2. Settings → **OpenRouter**: paste your personal API key, save, and **Verify key**. Each user
   brings their own key; nothing AI-related works until it is saved.
3. Settings → **Models & voice**: confirm the chat/capture/review model
   (`deepseek/deepseek-v4.1-flash-1214` or `google/gemini-3.5-flash-lite`), TTS model
   (`google/gemini-3.8-flash-lite-tts`), voice (`Leda`), British-accent instructions, STT fallback
   (`qwen/qwen-audio-3.1-asr-flash`), timezone, quiet hours, and review schedule. Add or remove
   categories if needed.
4. Smoke test on the web: capture a task → confirm the AI creates a task or sends it to Clarify →
   open Assistant, send a chat message, run a **Spoken review** and play the audio → create a
   calendar event → check **Settings → Usage & memory** shows AI calls and no errors.

**Android (first install)**

1. Install the **release-signed** APK (from the GitHub Release or a local signed release build).
   If a debug-signed build was previously installed on the device, uninstall it first — Android
   cannot update across different signing keys.
2. Sign in with the public HTTPS server URL and the same account. Signing in automatically creates
   and stores a hashed device bearer token.
3. Grant notification permission; allow exact alarms in system settings if you want reminders at
   the exact minute (otherwise they fall back to inexact alarms).
4. Allow "install unknown apps" for Nimue when the system asks (needed for in-app self-updates).
5. Add the **Nimue highlight** widget to the home screen and verify tapping the header/tasks opens
   the app. Test the share-sheet capture and the **Capture** Quick Settings tile.
6. In Settings → **App version & updates**, confirm the GitHub repo (default `yermie123/Nimue`)
   and run **Check for updates** once.
7. Create a task with a near-future reminder, let the app sync (Reload button), and confirm the
   notification fires with Nimue's message.

### 3. Updates (after the first deploy)

**Server / web update**

1. Update the code on the VPS.
2. Build and migrate **before** restarting the API, then bring it up:
   ```bash
   docker compose build
   docker compose run --rm server node dist/db/migrate.js
   docker compose up -d
   ```
3. Verify `https://<origin>/api/ready` returns `200` and do a quick web smoke test.
4. Existing accounts, conversations, tasks, memories, and encrypted OpenRouter keys are retained;
   users do **not** need to re-enter keys unless `APP_SECRET` changed. Saved model/voice settings
   stay as each user configured them (adjust in Settings if you want to adopt a new default).
5. Never reset or drop the production database schema during an update.

**Android app update**

1. Publish a new GitHub Release by pushing a version tag (requires the signing secrets above):
   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```
   The workflow builds a release-signed APK with version name from the tag and a version code
   derived from the version (`v0.2.0` → `200`), attaches `nimue-0.2.0.apk` to the GitHub Release,
   and updates "latest".
2. On the phone: Settings → **App version & updates** → **Check for updates** → **Download &
   install** (the app also checks on launch and notifies you if a newer version exists). Android
   shows the installer confirmation; the APK must be signed with the same release key as the
   installed app.
3. Do not change the release keystore between releases. If the signing key does change, users must
   uninstall and reinstall (server data is safe; local Room cache re-syncs, but unsynced offline
   mutations on the device would be lost).

**Ongoing maintenance**

- Monitor `/api/ready` and keep `pg_dump` backups plus the `APP_SECRET` backup current.
- Keep only `web:8080` reachable through the HTTPS proxy; keep `server:3000` and Postgres private.
- Never commit `.env`, keystores, or secrets.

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
- **Categories** are per-user, seeded with Personal, Work, Home, Health, Errands, and can be added
  or deleted in Settings on both the web app and Android (backend API also available).

### Capture & Clarify

- Quick capture (`POST /api/capture`, web capture bar, Android capture + share target + Quick
  Settings tile) sends the phrase to the chat model, which decides whether it is a concrete task
  (with category, due/schedule, recurrence, reminders) or a **Clarification** — the official term
  for the “task discussion” list. The AI also recognises “Inbox” and “Triage” as the same list.
- If AI is not configured or fails, the phrase is safely saved to Clarify rather than lost.
- Pending Clarify items are included in the AI context and surfaced during reviews/chats; they can
  be promoted to tasks or dismissed.

### Voice conversation & quick review

- **Home screen actions** on Android and web: **Talk to Nimue** opens a minimal voice overlay (orb +
  status only, no transcript on screen) powered by streaming chat and sentence-by-sentence TTS, and
  **Quick review / meeting** runs a very brief spoken check-in over the most important tasks and
  Clarify notes, then keeps listening so the user can respond.
- Voice turns are saved as normal messages in the same conversation shown on the Assistant page.
  The active conversation is shared between the Assistant page and the voice overlay.
- Spoken replies are kept short and use a dedicated fast `voiceModel` (default
  `google/gemini-3.5-flash-lite`, configurable in Settings), a trimmed voice context, and
  first-clause TTS chunking so audio starts as early as possible while the model keeps
  generating. TTS chunks are prefetched (max 2 in flight) and repeated phrases are cached
  server-side. Simple tool actions (create task/event, Clarify changes) return a deterministic
  confirmation without a second model round trip.
- Android uses in-app `SpeechRecognizer` (on-device when available) with a microphone permission
  request; web uses the browser Web Speech API (Chrome/Edge recommended).

### Conversation, memory & review

- All conversations and messages are stored permanently in Postgres (`conversations`, `messages`).
- Each AI turn rebuilds context from: persona + conversation style, current tasks + descriptions,
  calendar events, pending Clarify items, recent task edits since the last assistant message,
  condensed memories from all conversations, and recent verbatim messages of the active chat.
- **Cross-chat memory**: every conversation is summarised incrementally in the background as it
  grows (per-conversation rolling summary + tone memory) and closed into memory when a new
  conversation starts. This keeps short conversations from disappearing from future chats while
  raw messages remain in Postgres. Memories for the active chat are returned with the conversation
  (`GET /api/conversations/:id` includes `memories`) and are shown as an expandable “Memory”
  note above the messages on web and Android.
- **Conversation style**: default is concise and direct. Users can pick `ultra_concise`,
  `concise` (default), `balanced`, or `warm`, plus free-form additional instructions, in Settings
  on web and Android. The style applies across chat, voice and reviews.
- When a conversation exceeds the configured threshold, older messages (outside the recent window)
  are summarised into `memories` (`summary` + user `vibe`/tone). Condensation is recorded as a
  `system_events` row and every summary is visible in Settings → Usage & memory (and deletable per
  item).
- **AI actions through conversation** use a toolset shared by chat/review/capture:
  - Applied immediately: `create_task`, `create_event`, `add_clarification`, `promote_clarification`.
  - Proposed and awaiting confirmation: `update_task`, `complete_task`, `delete_task`,
    `update_event`, `delete_event`, `set_task_reminders`, `set_event_reminders`. Reminder offsets
    can be added, changed, or cleared (`[]`) on request; pending actions are stored in
    `pending_actions` and confirmed or rejected in the app/web.
- **Spoken review** (`POST /api/review`, streamed via `POST /api/review/stream`) generates a concise
  spoken review prioritising overdue, today, highlights, recent edits and Clarify items, in a
  `quick` (max ~60 words, used by the home “Quick review / meeting” button) or `full` mode.
  `POST /api/review/tts` synthesises a text chunk with the user's TTS model/voice/instructions
  (default Gemini 3.8 Flash Lite TTS, `Leda`, British accent) and returns WAV bytes. Clients play
  sentence chunks as they arrive (MediaPlayer queue on Android; HTMLAudio queue on web).
- **Reminders**: tasks and events carry `reminder_spec` (relative offsets or absolute times). The
  server pre-generates a pool of four distinct `reminder_messages` (one or two practical sentences,
  ~120–220 characters) in the voice of a competent, warm real-life secretary — respectful and
  informative, never patronizing or overly emotional. Messages include the title and time and,
  when useful, relevant context (nearby tasks, upcoming events, recent conversation details from
  the latest `vibe` memory/messages), with distinct fallback variants when AI is unavailable.
  Android picks a different variant per reminder/occurrence so repeated reminders for the same
  task/event don't repeat the same wording, schedules local notifications via AlarmManager (exact
  when permitted), reschedules on boot/time changes/sync, and respects optional quiet hours.
- **Occasional notifications** (Settings → Occasional notifications on web and Android): opt-in
  check-ins at up to 8 preferred times (`HH:mm`). Android schedules a daily local notification per
  time (quiet hours respected) with a professional briefing of the most pertinent tasks and events
  for the day. Settings sync from the server to Android on `/api/sync`.
- **Branding**: the Nimue “Lady of the Lake” logo lives at `assets/nimue-logo.svg` (crescent moon,
  luminous drop, lake waves). It is used as the web favicon/logo and as the Android launcher icon
  and in-app brand mark (`ic_nimue_logo`).

### Calendar

- Custom in-app/web/widget calendar only (no external calendar integrations yet).
- **Standalone events** (meetings/appointments) live in their own `events` table with
  title, description, location, start/end, all-day, category, recurrence and reminders.
- **Tasks vs events**: a task is an actionable item (status, priority, category, completion,
  edit history) that may carry a deadline (`dueAt`) and/or a planned block (`scheduledStart`);
  an event is a calendar commitment (start/end, location) with no completion state. Both share
  recurrence and reminders. On the calendar, tasks with a due/scheduled date appear alongside
  events (with their time shown in the selected day's TASKS section on Android); tasks remain in
  the task list while events only appear on the calendar.
- The calendar view aggregates events and tasks with scheduled/due dates. In the Android app the
  calendar has month (default) and week views with soft event/task dots on days (larger dots in the
  week view), and tapping a task or event in the selected day opens the editor for it.

### Android specifics

- **Package**: `com.yermie.nimue`; **app name**: Nimue.
- **SDK levels**: compileSdk/targetSdk **36** (Android 16 — the current Android version when this
  was written), **minSdk 26** (Android 8.0, required for native `java.time`).
- **Widgets (4)** — all read the local Room database and refresh on local changes/sync and the
  platform's periodic update:
  - **Nimue tasks** — up to 5 open tasks (highlighted first, due-date ordered). Every row has an
    interactive tick button that completes the task without opening the app; tapping a task opens
    it in the app. Header **Talk** / **Review** open a voice conversation / quick review
    immediately, and **Sync** refreshes from the server.
  - **Nimue assistant** — conversation launcher with **Talk** (hands-free voice chat), **Review**
    (brief spoken check-in), **Ask** (Assistant chat) and **Add** (capture focused).
  - **Nimue today** — today's tasks and events (including overdue tasks), with interactive tick
    completion, event rows that open the calendar, and Talk/Review/Open/Sync shortcuts.
  - **Nimue clarify** — pending Clarify notes. Each note opens the Clarify tab, has an interactive
    ✕ dismiss button, and footer **Discuss** / **Talk** / **Open** shortcuts.
  - Widget deep links handled by `MainActivity`: `nimue://voice`, `nimue://review`,
    `nimue://assistant`, `nimue://capture`, `nimue://clarify`, `nimue://calendar`,
    `nimue://task/{id}`.
- **Capture & voice entry points**: main app capture (AI task or Clarify), home voice conversation
  and quick review buttons, Android share sheet (`ACTION_SEND` text/plain → prefilled capture),
  Quick Settings tile “Capture”, widgets, and deep links. Voice mode requests `RECORD_AUDIO` the
  first time and uses in-app `SpeechRecognizer` (on-device when available) with beeps muted while
  listening.
- **Auth**: signing in from the app automatically creates a hashed device bearer token (returned
  once over HTTPS and stored in EncryptedSharedPreferences). Web sessions use httpOnly cookies.
- **Sync**: local-first Room storage with WorkManager periodic sync (15 min minimum, network
  constrained), manual Reload, and a pending-mutation queue for task create/edit/complete/delete and
  Clarify additions made offline. Reminders are scheduled locally from Room.
- **Voice**: voice sessions use in-app `SpeechRecognizer`; typed/voice Assistant input also
  accepts the system `RecognizerIntent`. TTS audio from the server is streamed per sentence and
  played via MediaPlayer. Server-side `/api/transcribe` is available as a fallback model
  integration.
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

#### Self-updating APK

The app checks GitHub Releases for a newer version (`Settings → App version & updates`, and a
gentle check on launch) and can download and hand the APK to Android's package installer. The repo
is configurable in Settings (default `yermie123/Nimue`) or at build time with
`-PnimueUpdateRepo=owner/repo`. Update checks are hybrid: when signed in, the app asks its own VPS
at `GET /api/update/latest` (which caches GitHub's response and can use a server-side
`GITHUB_TOKEN`); pre-login or if the VPS is unreachable it falls back to resolving the public
GitHub `releases/latest` redirect directly (avoiding GitHub's 60/hour unauthenticated API limit)
and using the workflow's `nimue-<version>.apk` asset naming. Auto-checks cache results locally for
6 hours; manual “Check for updates” bypasses that cache. Android always shows the system installer
confirmation — silent self-update is not possible for a normal APK without device-owner privileges
— and the first install from Nimue asks you to allow "install unknown apps" for Nimue. Updates
**must be signed with the same key** as the installed app, so use the release-signed APK (not
debug) for devices that should self-update.

GitHub Actions workflow `.github/workflows/android-release.yml` builds and publishes the release:

1. Create a release keystore **once** and keep it out of git:
   ```bash
   keytool -genkeypair -v -keystore nimue-release.keystore \
     -alias nimue -keyalg RSA -keysize 2048 -validity 10000
   base64 -w0 nimue-release.keystore > nimue-release.keystore.b64
   ```
2. In GitHub: **Settings → Secrets and variables → Actions → New repository secret**:
   - `ANDROID_KEYSTORE_BASE64` — contents of `nimue-release.keystore.b64`
   - `ANDROID_KEYSTORE_PASSWORD` — the keystore password
   - `ANDROID_KEY_ALIAS` — `nimue` (or your alias)
   - `ANDROID_KEY_PASSWORD` — the key password
3. Publish a version by pushing a tag:
   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```
   The workflow builds a signed release APK (version name taken from the tag, version code
   derived from the version as `major*10000 + minor*100 + patch`, so `v0.2.0` is `200`), verifies
   it is not debug-signed, uploads it as an artifact, and creates a GitHub Release with
   `nimue-0.2.0.apk` attached. The running app compares the latest release tag against its
   installed version name. `workflow_dispatch` only builds an artifact for testing; releases are
   created by tag pushes.
4. For local signed release builds, export the same variables and point Gradle at the keystore:
   ```bash
   export NIMUE_KEYSTORE_PATH=/path/to/nimue-release.keystore
   export NIMUE_KEYSTORE_PASSWORD=...
   export NIMUE_KEY_ALIAS=nimue
   export NIMUE_KEY_PASSWORD=...
   cd apps/android
   ./gradlew :app:assembleRelease -PnimueVersionName=0.2.0 -PnimueVersionCode=200
   ```
   Without those variables, `assembleRelease` falls back to debug signing (fine for local testing,
   not for updates). If you mix manual and CI builds, keep the version code higher than the last
   installed build; CI uses `major*10000 + minor*100 + patch`.

Existing installs built with the debug key cannot be updated by release-signed APKs; uninstall
once and install the release APK before relying on self-updates.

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
- **Capture & AI**: `POST /capture`, `POST /chat`, `POST /chat/stream` (SSE: `delta` / `done` /
  `error`), `GET /conversations`, `GET /conversations/:id` (messages + condensed `memories`),
  `POST /review`, `POST /review/stream` (SSE), `POST /review/tts`, `POST /transcribe`,
  `GET /actions/pending`, `POST /actions/:id/confirm`, `POST /actions/:id/reject`.
- **Sync**: `GET /sync?since=ISO8601` returns categories, tasks, events, clarifications (including
  soft deletes via `updatedAt`/`deletedAt`) and pending actions changed since the cursor.
- **Transparency**: `GET /usage?days=N`, `GET /memories`, `DELETE /memories/:id`,
  `GET /system-events`.
- **Danger zone** (password re-entry required): `POST /danger/condense`,
  `POST /danger/clear-history`.
- **Updates**: `GET /api/update/latest?repo=owner/name` (authenticated; cached per-VPS GitHub
  release lookup with stale-cache fallback; optional `GITHUB_TOKEN`; defaults to `UPDATE_REPO`).
- **Health**: `GET /health` (liveness) and `GET /ready` (checks Postgres connectivity).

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

# LifeOs Architecture

🌸 System design reference

A personal life-tracking PWA — tasks, journal, habits, medications, cycle,
budget, routines, wishes, a weekly meal plan, a 24-hour day timeline,
AI-generated insights, and a voice/chat AI Assistant — built as a
serverless AWS backend behind a React SPA. This document describes the
system as it is actually deployed today, not an aspirational target.

account 593110023904
region ap-southeast-2
stack lifeos-backend-dev
~3 active users

## Overview

LifeOs consolidates the trackers a person would otherwise scatter across five
apps — a to-do app, a journal, a habit tracker, a period tracker, a budget
app — into one account, with a single point of entry: **write a
sentence in Journal, and Claude fills in the rest.** Say "walked 10km,
drank a bottle of water, called mom for 20 minutes" and steps, water, and a
call log all populate on their own — nothing about the system's structure is
exposed to the person using it. A second entry point does the same thing
conversationally: the Assistant page lets you talk to the app instead of
filling in a form, on top of RAG-backed journal search, a memory that
grows across conversations, and honest, numbers-grounded coaching against
your own Wishes and Goals.

It is built and run for a small number of real users (currently three — the
author and two others), not for scale. Every architectural choice in this
document should be read against that fact: DynamoDB on-demand billing, no
caching layer beyond a 4-second in-memory GET cache, a single non-prod-named
deployment stage. Where a more scalable pattern was considered and
deliberately not built, it's called out in [§14](#limitations)
rather than left unexplained.

- **78** Lambda functions
- **70** API routes (+ 1 Lambda Function URL)
- **19** DynamoDB tables
- **21** Frontend routes
- **6** Scheduled jobs
- **1** default AI model (Haiku 4.5; Sonnet or Opus selectable for the Assistant) + Bedrock Titan Embeddings

## Architecture at a glance

Everything is serverless. There is no server process running continuously
anywhere in the system — the frontend is static files on S3 behind
CloudFront, and every unit of backend logic is a Lambda invocation triggered
by either an API Gateway request or an EventBridge schedule.

```mermaid
flowchart TB
    subgraph Client
      PWA["React 19 PWA<br/>(installed or browser tab)"]
    end

    subgraph Edge["Static hosting"]
      CF["CloudFront distribution"]
      S3F["S3 — frontend bucket"]
    end

    subgraph API["API layer"]
      APIGW["API Gateway (HTTP API)<br/>Cognito JWT authorizer"]
      FURL["Lambda Function URL<br/>(response streaming)<br/>token verified in-Lambda"]
    end

    subgraph Compute["Compute — 78 Lambda functions"]
      direction TB
      CRUD["CRUD handlers<br/>(tasks, journal, habits, meds,<br/>logs, cycle, budget, routines,<br/>wishes, goals, profile)"]
      AICALLS["AI-calling handlers<br/>(journal extraction, insights,<br/>task priority, journal search)"]
      ASSIST["chatAssistant<br/>(tool-calling loop)"]
      SCHED["6 scheduled Lambdas<br/>(reminders + weekly digest)"]
    end

    subgraph Data["Data & identity"]
      DDB[("DynamoDB — 19 tables")]
      COGNITO["Cognito User Pool"]
      SSM["SSM Parameter Store<br/>(API keys, VAPID keys)"]
      S3W["S3 — wish image uploads"]
    end

    subgraph External["External services"]
      CLAUDE["Claude API<br/>(claude-haiku-4-5)"]
      BEDROCK["Bedrock Titan Embeddings"]
      PUSH["Web Push<br/>(browser push services)"]
      METEO["Open-Meteo<br/>(weather + geocoding, no API key)"]
    end

    EB["EventBridge<br/>(rate-based schedules)"]

    PWA -- static assets --> CF --> S3F
    PWA -- HTTPS + JWT --> APIGW
    PWA -- HTTPS + JWT, streamed reply --> FURL
    APIGW --> CRUD
    APIGW --> AICALLS
    FURL --> ASSIST
    CRUD --> DDB
    AICALLS --> DDB
    AICALLS --> CLAUDE
    AICALLS --> BEDROCK
    AICALLS --> SSM
    ASSIST --> DDB
    ASSIST --> CLAUDE
    ASSIST --> SSM
    ASSIST --> METEO
    ASSIST -. calls back into .-> APIGW
    PWA -. sign up / sign in .-> COGNITO
    APIGW -. verifies JWT .-> COGNITO
    FURL -. verifies JWT itself .-> COGNITO
    EB --> SCHED
    SCHED --> DDB
    SCHED --> SSM
    SCHED --> PUSH
    CRUD -. presigned upload .-> S3W
```

Request/data flow — solid lines are synchronous calls, dotted are auth/config lookups.

Three request paths matter for understanding latency and cost: the
**CRUD path** (read/write one or two DynamoDB items, usually
under 300ms), the **AI path** (journal save, insights
generation, task priority — each makes one Claude API call, plus a
best-effort Bedrock embedding call on journal saves, so these
Lambdas run with longer timeouts, see [§4](#backend)), and the
**Assistant path** (`chatAssistant` — reached through its own Lambda
Function URL rather than API Gateway, the only way to stream a response
back token-by-token; it then runs a tool-calling loop that calls back
into the same API Gateway routes the CRUD path serves, using the
caller's own JWT, rather than duplicating any business logic — listing,
reopening, and deleting past conversations are plain CRUD, so those stay
on the regular API Gateway route like everything else).

## Frontend

`react 19.2` · `typescript 6.0` · `tailwindcss 4.3` · `vite 8.1` · `react-router-dom 7.18` · `vite-plugin-pwa 1.3` · `aws-amplify 6.18` · `react-markdown 10` (Assistant replies only)

### Routing & code splitting

Three auth-flow pages (Sign up, Confirm sign up, Log in) are imported
eagerly, since they're the first thing an unauthenticated visitor needs.
Every page behind the authenticated shell — Dashboard, Tasks, Journal,
Medications, Logs, Cycle, Budget, Routines, Timeline, Insights, Calendar,
Wishes, Settings, Help, Onboarding, Assistant, Meal Plan — is
`React.lazy()`-loaded, one chunk per page, inside a single
`<Suspense>` boundary at the router root. A visitor to any one page
downloads only that page's JS, not the other sixteen.

### Data layer — `useApi()`

A single hook wraps every network call. It injects the Cognito bearer token
per request, retries up to twice on HTTP 503 (confirmed via CloudWatch to be
exclusively Lambda cold-start throttling, never a partially-executed
request, so it's always safe to retry), and layers a short-lived cache on
top of `GET` requests only:

- **In-flight dedup** — if two components request the same
  path in the same tick (e.g. four separate components each reading
  `GET /profile` on mount), they share one network request.
- **4-second response cache** — a repeat `GET` to
  the same path within 4 seconds returns the cached response instead of
  hitting the network again.
- **Write-triggered invalidation** — any successful
  non-`GET` request clears the entire cache. This was tightened
  after a real bug surfaced during testing: a component reading a cached
  `GET /profile` shortly after a different component's
  `PATCH /profile` returned stale data. Clearing the whole cache
  on any write is simpler and safer than trying to compute which paths a
  given write could affect.

```
// frontend/src/api/useApi.ts — shape, not full source
const GET_CACHE_TTL_MS = 4000;
const inFlightGetRequests = new Map<string, Promise<unknown>>();
const recentGetResponses = new Map<string, { data: unknown; timestamp: number }>();
// GET: check cache -> check in-flight -> fetch & cache
// non-GET: fetch, then recentGetResponses.clear() on success
```

### Design system — "Ink & Bloom"

A shared token file (`components/ui.ts`) exports plain
className strings — `card`, `primaryButton`,
`pillButton`, `input`, `errorText` — that
every page composes rather than writing one-off Tailwind classes. The
palette is a coral accent (`bloom`) on warm paper/near-black
ink surfaces, with light and dark variants for every token defined in CSS
custom properties. Two small shared components, `Skeleton` and
`EmptyState`, standardize loading and zero-data states across
every list page.

### PWA & push

`vite-plugin-pwa` in `injectManifest` mode ships a
custom service worker, making the app installable to a home screen. Web
push subscriptions are created client-side and stored server-side
(`PushSubscriptionsTable`), which the six scheduled Lambdas
read to deliver reminders — see [§8](#notifications).

## Backend compute

Defined as a single AWS SAM template. All 78 functions share a
`Globals` block — Node.js 22.x on arm64, 256MB memory, X-Ray
tracing on, 10-second default timeout — and individual functions override
the timeout upward where they call Claude (30–120s depending on how much
context the prompt assembles).

> **Tuning note**
>
> Memory was raised from Lambda's 128MB default to 256MB across the board.
> Lambda allocates CPU proportionally to memory, so this reduces cold-start
> and execution time enough that total GB-seconds billed stays roughly flat —
> it wasn't a cost tradeoff, just an under-provisioned default being fixed.

### IAM shape

Every function gets scoped, least-privilege policies — a
`DynamoDBReadPolicy` or `DynamoDBCrudPolicy` per table
it actually touches, never a wildcard. A function that both creates journal
entries and needs to read the user's height for step-distance conversion
(see [§7](#ai)) has an explicit read policy on
`UserProfileTable` in addition to its own table's CRUD policy —
nothing is implicitly reachable.

### Function shapes

| Shape | Count | Timeout | Example |
| --- | --- | --- | --- |
| Simple CRUD (single table) | ~45 | 10s | updateHabit, deleteWish |
| Multi-table read/aggregate | ~10 | 10–30s | getSchedule, listWishes |
| Claude-calling | ~7 | 30–120s | createJournalEntry, getInsights, updateTask, suggestTimelinePlacements, generateDailyReflection |
| Scheduled (EventBridge) | 6 | 10–60s | weeklyInsightsScheduler, routineReminderScheduler |

`suggestTimelinePlacements` and `generateDailyReflection` (§7.6) are
Claude-calling but touch no DynamoDB table at all — the only two functions
in the system that are stateless end to end.

## Data model

19 DynamoDB tables, all `PAY_PER_REQUEST` billing, all with
server-side encryption and point-in-time recovery enabled. Every table uses
the same partition strategy — `userId` as the hash key — which
is what makes the per-user ownership model in [§6](#auth)
structurally enforceable rather than just convention. There are
**zero** Global Secondary Indexes anywhere in the schema; every
table is queried by its own primary key only.

| Table | Partition key | Sort key | Notes |
| --- | --- | --- | --- |
| TasksTable | userId | taskId | dueAtUtc computed client-side for reminder scheduling; `blockType: "protected"` marks time set aside rather than a to-do (shown distinctly on the Timeline page); `reminderLeadMinutes` fires the push that many minutes before dueAtUtc instead of exactly at it |
| JournalEntriesTable | userId | date | one entry per calendar day, enforced by conditional put; also carries a `embedding` field (Bedrock Titan vector, written best-effort/async) powering journal semantic search — never sent to the frontend |
| HabitLogsTable | userId | dateHabitType | composite sort key, e.g. 2026-08-21#water; `startTime` ("HH:MM") is optional and only meaningful for habitType "exercise" — lets the Timeline page place a workout block |
| MedicationsTable | userId | medicationId | `reminderLeadMinutes` (optional) fires the push that many minutes before timeOfDay instead of exactly at it — same field name/meaning as TasksTable's |
| MealPlanTable | userId | dateMealType | composite sort key, e.g. 2026-09-28#dinner; free-text planned meals, separate from LogEntriesTable's after-the-fact food logs; carries no clock time of its own, so where a slot is drawn on the Timeline page is a per-device display preference, not a stored field |
| MealPlanTemplatesTable | userId | dayMealType | composite sort key, e.g. 1#dinner (dayOfWeek#mealType); the recurring weekly default a MealPlanTable date falls back to when nothing's planned for that specific date |
| MedicationLogsTable | userId | dateMedicationId | composite sort key |
| LogEntriesTable | userId | logId | catch-all: food, calls, weight, mood, sleep, cycle events; a `call` entry's `data` bag carries an optional `startTime` ("HH:MM"), validated by `logEntrySchemas.ts`, so a logged call can be placed on the Timeline page |
| RoutineTemplatesTable | userId | routineId | `endTime`/`stepMinutes` (optional) round out the schedule alongside `timeOfDay`/`estimatedMinutes`; `remindMe`/`reminderLeadMinutes`/`timezoneOffsetMinutes` (same pairing convention as MedicationsTable) back an opt-in push at the start time; `lastStartedAt`/`lastCompletedAt` (ISO instants, written by a Start/Finished pair on the Timeline page) back duration learning — comparing the elapsed time against `estimatedMinutes` and offering to update it when they're meaningfully apart, never automatically |
| RoutineLogsTable | userId | dateRoutineStep | composite sort key |
| GoalsTable | userId | metric | one row per tracked target (water, exercise, steps, weight) |
| WishesTable | userId | wishId | 5 progress-tracking modes, see §9 |
| ExpensesTable | userId | expenseId | – |
| BudgetsTable | userId | category | per-category recurring monthly limits |
| AchievementsTable | userId | badgeKey | one row per earned badge, with the date it was unlocked |
| PushSubscriptionsTable | userId | endpoint | self-pruned on 404/410 from the push service |
| UserProfileTable | userId | — (no sort key) | sex, height, weight target, monthly budget, onboarding flag, Assistant preferences (model, tone, preferred name, location) |
| AssistantConversationsTable | userId | conversationTurn | `{conversationId}#{epochMs}` sort key — one conversation's turns sort chronologically under a `begins_with` query |
| UserMemoryTable | userId | memoryId | `{epochMs}-{uuid}` sort key; short distilled facts, not raw conversation dumps |

The composite sort-key pattern (`dateHabitType`,
`dateMedicationId`, `dateRoutineStep`) lets a single
`Query` with a `BETWEEN` condition fetch an entire
date range for one habit/medication/routine without a table scan or a GSI —
this is deliberate schema design, not an accident.

> **Deliberately deferred — §14 has the full reasoning**
>
> `LogEntriesTable` is queried by `userId` only
> (its sort key, `logId`, is a random UUID with no date
> ordering), so date-range reads filter after the fact rather than at the
> key-condition level. Fixing this properly means changing the sort key to a
> date-prefixed composite — DynamoDB can't do that in place, it needs a
> parallel table and a migration. At current data volume this costs
> fractions of a cent; it's tracked, not ignored.

## Auth & identity

A single Cognito User Pool, email as the username, standard password policy
(8+ characters, upper/lower/number required). The frontend uses AWS
Amplify's Auth module to sign up, confirm, and sign in; API Gateway's HTTP
API validates the resulting JWT on every request via a Cognito JWT
authorizer — no custom token-verification code exists anywhere in the
Lambda layer.

### The ownership guarantee

Every handler resolves the calling user's ID the same way, through one
shared function:

```
// backend/src/common/auth.ts
export function getUserId(event) {
  return event.requestContext.authorizer.jwt.claims.sub;
}
```

`sub` is read from the *verified* JWT claims that API
Gateway itself attaches after checking the token's signature — never from a
client-supplied body field or query parameter. Combined with every
DynamoDB table using `userId` as its partition key, this makes
cross-user data access a structural non-issue rather than something each
handler has to remember to check: a query for someone else's data isn't
just rejected, the key it would need doesn't exist in the request path to
begin with.

## AI integration

`claude-haiku-4-5` for every structured call and as the Assistant's default
(each user can switch the Assistant to Sonnet or Opus in Settings), plus AWS
Bedrock Titan Embeddings for journal semantic search. Structured extraction
(journal, insights, task priority) uses the Anthropic SDK's structured-output
helper (`zodOutputFormat`) so every response is validated against a Zod
schema before the handler trusts it; the Assistant instead uses Claude's
tool-use API in a manual agentic loop, since it needs to call functions, not
emit one JSON object. The Anthropic API key lives in SSM Parameter Store,
fetched once per cold start and cached for the life of the execution
environment. Bedrock is called via IAM (the Lambda execution role), not an
API key — no new vendor credential to manage.

### 1. Journal extraction

The core interaction: free-text journal entry in, structured writes to
five other tables out (HabitLogs, LogEntries, MedicationLogs, RoutineLogs,
Expenses). The extraction schema covers water, exercise,
steps, distance, food + meal type, sleep times, weight, mood (1–5),
medications taken (matched against the user's actual active medication
names — never invented), routine steps completed, cycle events, calls, and
expenses. A hard rule in the system prompt: manually-entered values are
never overwritten by what the model extracted.

Two unit-conversion decisions worth documenting because they were tuned
after real usage:

- **Water units** — "a glass" converts to 250ml, "a bottle"
  to 500ml. Both are explicit in the prompt now; before the bottle case was
  added, the model was silently guessing (and guessing low — 250ml for a
  bottle).
- **Distance → steps** — the model reports raw distance
  (`distanceKm`) rather than estimating a step count itself,
  because LLM arithmetic isn't reliable enough to trust for a number that
  gets written to a habit log. The handler computes the actual figure:
  `steps = distanceKm × 1000 / (heightCm × 0.415 / 100)`,
  reading the user's height from `UserProfileTable` (falling
  back to a 170cm average if the user hasn't set one). An explicit step
  count in the text (e.g. "walked 8000 steps") always wins and skips this
  calculation entirely.

### 2. Insights

On-demand (Today / This week) and automatic — a scheduled Lambda sends each
user a push notification roughly once every 7 days, gated by a
`lastWeeklyDigestSentAt` timestamp on their profile rather than
a fixed calendar day, so it's self-correcting regardless of what day the
scheduler happens to run relative to when someone signed up.

### 3. Task priority suggestion

Reads a task's title, description, due date, and time estimate together to
suggest Low/Medium/High. Turns itself off the moment a person picks a
priority manually — that's a deliberate override, and the AI shouldn't
second-guess it on the next edit. A separate, non-AI guardrail forces
High automatically when the remaining time before the deadline can't fit
the stated estimate, so a badly-worded task still gets flagged correctly
even if the model's read of the text is wrong.

### 4. Assistant — tool-calling chat

A dedicated `chatAssistant` Lambda, fronting a chat/voice page that's
deliberately separate from Journal. Same thin-adapter pattern the Alexa
skill uses (see [§8](#notifications) for the Alexa handler): every tool
that logs or reads app data calls the *existing* HTTP API routes with the
same bearer JWT the request arrived with, rather than touching DynamoDB
directly — so "how a task gets created" stays in exactly one code path
regardless of whether it was typed, spoken to Alexa, or spoken to the
Assistant. `remember_fact` (below) is the one exception, since there's no
existing route for user memory to forward to.

Unlike every other Lambda in this app, `chatAssistant` doesn't run behind
API Gateway — it has its own **Lambda Function URL** with
`InvokeMode: RESPONSE_STREAM`, because API Gateway's HTTP API proxy
integration buffers a Lambda's entire response before returning it, which
defeats token-by-token streaming no matter what the Lambda does
internally. Function URLs don't support Cognito JWT authorizers (an API
Gateway-only feature), so this is also the one place in the codebase that
verifies a token by hand rather than trusting the platform: `getUserId()`
(used everywhere else) is replaced here by `verifyIdToken()` in
`backend/src/common/jwtVerify.ts`, a thin wrapper around AWS's own
`aws-jwt-verify` library, checked *before* the response stream commits to
any HTTP status — an invalid or missing token gets a real `401`, not a
chunk inside an already-`200`'d stream. `client.messages.stream(...)`
replaces the plain `.create()` call used elsewhere; each text delta is
forwarded to the client immediately as an NDJSON line the moment it
arrives, while `stream.finalMessage()` still yields the complete
structured message for tool-use detection — the agentic loop itself is
otherwise unchanged.

A manual agentic loop, not the SDK's beta Tool Runner — this Lambda already
had a working `callApi()` HTTP-forwarding pattern from the Alexa handler,
and a hand-rolled `while` loop over `stop_reason === "tool_use"` (capped
at 8 iterations, `MAX_TOOL_ITERATIONS`) needed no beta dependency to
reuse it. 40 tools cover nearly the entire app surface — every module
this document describes except Cycle and Calendar, which have no
Assistant tool — almost all of them thin HTTP forwards to the existing
API: `search_journal` and `remember_fact`/`update_memory`/`forget_fact`
back RAG and memory below; `get_progress_summary` and
`get_daily_checkin_status` back goals-anchored coaching, both sharing
`common/progressSummary.ts` with the plain `GET /progress-summary` route
rather than duplicating the computation; `get_weather` is the one tool
with no app-data route behind it at all — it calls Open-Meteo directly
(`common/weather.ts`, geocoding + a 3-day forecast, no API key; see the
diagram above). Conversation turns
persist to `AssistantConversationsTable` keyed by
`{conversationId}#{epochMs}`, and the last ~20 exchanges (40 turns,
`HISTORY_TURN_LIMIT`) replay on every request for continuity — the API is
stateless, same as every other Claude call in this app. Three plain-CRUD
Lambdas (`listAssistantConversations`,
`getAssistantConversation`, `deleteAssistantConversation`) sit behind the
regular API Gateway route, not the Function URL, since listing/reopening/
deleting a past conversation doesn't need streaming — grouped by
`conversationId` prefix in application code, since different
conversations' UUIDs don't naturally sort by recency the way one
conversation's own turns do.

Two things load into the system prompt on *every* turn, not just when
asked: every row in `UserMemoryTable` (see Memory below), and a compact,
cheap summary of active Wishes/Goals (titles, progress, today's habit
actuals vs targets) — fetched fresh each request via the existing `/wishes`,
`/goals`, and `/habits/{date}` routes, deliberately lighter than the full
`get_progress_summary` computation so the assistant has goal-awareness on
every message without paying the full cost every time.

**RAG — journal semantic search.** Every journal save (create or edit)
triggers a best-effort, independent async step — `embedJournalEntry` in
`backend/src/common/journal.ts` — that embeds the entry text via Bedrock
Titan (`amazon.titan-embed-text-v2:0`) and writes the vector onto the
journal item. It's deliberately decoupled from the existing structured
extraction (`applyJournalExtraction`): a Bedrock hiccup can't block the
journal save or the AI extraction, and vice versa. `POST /journal/search`
(`searchJournal` Lambda) embeds the query the same way, `Query`s the user's
full journal partition, and computes cosine similarity against each stored
embedding in Lambda memory — brute-force, not a vector DB, which is fine at
a few hundred to low-thousands of entries per user. The `search_journal`
tool calls this endpoint so the Assistant can answer open-ended questions
("what have I said about my trip to Japan") grounded in real entries
instead of only what's in the current conversation.

**Memory.** `UserMemoryTable` holds short, distilled facts — not raw
conversation dumps — each tagged `health` / `financial` / `emotional` /
`consistency` / `general`. The model calls `remember_fact` mid-conversation
when it notices something worth persisting; every row loads back into every
future conversation's system prompt, which is how a brand-new conversation
with zero shared history can still recall it unprompted. `GET`/`DELETE
/memory` give the user visibility and control over this — a Settings
section lists every remembered fact with a delete button, since a wrong or
outdated fact previously had no way to be corrected except talking around
it.

**Goals-anchored coaching.** `get_progress_summary` is the one tool in this
Lambda built entirely around the "don't trust the model with arithmetic"
rule (same rule as distance→steps above): it computes, in code, per-Wish
falling-behind detection (literally the same elapsed-time-vs-progress
comparison `wishReminderScheduler` already runs for its push nudge — see
[§8](#notifications) — exposed here on demand instead of only as a
background notification), current streak + missed-day counts per habit
from `HabitLogsTable`, and a linear month-end spend projection per budget
category (`spentSoFar ÷ daysElapsedInMonth × daysInMonth`, compared to the
category's `monthlyLimit`). Claude never computes any of these numbers
itself — it only narrates what the tool returns. The system prompt
explicitly frames this as honest accountability, not pure cheerleading:
name the specific gap and its projected outcome before offering
encouragement, never after or instead of it.

### 5. Meal plan suggestion

A one-shot structured-output call (same `zodOutputFormat` pattern as
extraction/insights/task-priority above), not a chat interaction — it
proposes free text for whichever slots in a date range are still empty,
explicitly told never to touch a slot that already has something planned.
Deliberately returns suggestions without writing them: `POST
/meal-plan/suggest` only reads `MealPlanTable` and calls Claude, the
frontend shows the results as an editable preview, and a separate,
explicit save is what actually persists — the same "AI proposes, an
explicit action commits" separation the task-priority guardrail uses. The
Assistant additionally gets two thin-adapter tools, `get_meal_plan` and
`set_meal_plan`, so a conversation like "is my plan good, swap Wednesday
for something lighter" can read the real plan and write an agreed change
back — the actual "discuss and improve" surface, not a second suggestion
endpoint.

### 6. Timeline suggestions & reflection

Two Lambdas backing the Timeline page's two on-demand AI sections, both
genuinely stateless — neither reads nor writes any DynamoDB table, the
only functions in the system that don't. `suggestTimelinePlacements`
(`POST /timeline/suggest`) takes the caller's own unscheduled tasks (id,
title, estimate) and the day's actual free gaps, computed client-side, and
asks Claude to propose a start time for each; every placement returned is
re-validated server-side against those same gaps before being sent back —
an id that wasn't given, a duplicate, or a placement that doesn't actually
fit inside a provided gap is silently dropped rather than trusted. The
frontend shows each surviving placement with its own Accept/Reject, so
nothing moves without an explicit tap even after the server-side check.
`generateDailyReflection` (`POST /timeline/reflect`) takes only counts the
client already computed — planned vs. done, and minutes split across
sleep/routines/tasks — never titles, notes, or health/cycle detail, and
returns one sentence. The system prompt bakes in the product's own
"calm and practical first" rule directly: no guilt wording, no
exclamation-heavy hype, gentle and matter-of-fact when little got done.
Both endpoints still require a valid JWT (`getUserId()` is called purely
to enforce that a caller is signed in; its result is otherwise unused),
and both fail soft — a Claude error returns an empty result (`{
placements: [] }` / `{ reflection: null }`) rather than a 500, since
neither is on any critical path.

## Notifications & scheduled jobs

Six EventBridge-triggered Lambdas, each on its own cadence, each sending
Web Push notifications through a shared `sendPushNotification()`
helper (VAPID keys in SSM). A subscription that a push service reports as
gone (HTTP 404/410 — the browser unsubscribed, or the device is gone) is
deleted automatically rather than retried forever.

| Scheduler | Cadence | Purpose |
| --- | --- | --- |
| taskReminderScheduler | rate(15 min) | Notifies once when a task's due instant, minus its optional `reminderLeadMinutes`, falls inside the current 15-minute window |
| wishReminderScheduler | rate(15 min) | Deadline-approaching countdown + a one-time "falling behind schedule" nudge |
| medicationReminderScheduler | rate(15 min) | Fires at each medication's configured time of day (minus its optional `reminderLeadMinutes`), reconstructed from a stored timezone offset |
| routineReminderScheduler | rate(15 min) | Opt-in (`remindMe`) only — fires at a routine's `timeOfDay` minus its optional `reminderLeadMinutes`, on the days it applies to, same timezone-offset reconstruction as medications |
| cycleReminderScheduler | rate(6 hours) | Predicted-period-approaching notice, sent once per predicted date |
| weeklyInsightsScheduler | rate(1 day) | Checks each user's digest gate daily; generates & sends only when 7 days have actually elapsed |

All six share one paginated scan helper for
`PushSubscriptionsTable` rather than each hand-rolling its own —
this was a fix applied after an audit found none of them handled
DynamoDB's `LastEvaluatedKey` pagination, meaning results would
have silently truncated once the table's scan response exceeded 1MB. At
current table size that ceiling was nowhere close, but it was a latent
correctness bug worth closing regardless of scale.

## API surface

70 routes on a single HTTP API, grouped by resource below (plus the Assistant's own
Lambda Function URL, not part of this API — see §9). Every route
(except the auth endpoints Cognito itself fronts) requires a valid JWT.

| Resource | Routes |
| --- | --- |
| Identity | GET /whoami · GET/PATCH /profile · DELETE /account |
| Tasks | GET/POST /tasks · PATCH/DELETE /tasks/{id} · GET /schedule/{date} |
| Journal | GET/POST /journal · PATCH /journal/{date} · POST /journal/search |
| Assistant | GET/DELETE /assistant/conversations(/{id}) · POST /assistant/attachments/presign (upload URL for a chat image/PDF attachment) — chat itself is `POST` on its own Lambda Function URL, not this API, see §9 |
| Memory | GET /memory · DELETE /memory/{id} |
| Meal Plan | GET /meal-plan · PATCH/DELETE /meal-plan/{date}/{mealType} · POST /meal-plan/suggest · GET /meal-plan-templates · PATCH/DELETE /meal-plan-templates/{day}/{mealType} (the recurring weekly defaults a date falls back to) |
| Habits | GET /habits · GET /habits/{date} · PATCH /habits/{date}/{type} |
| Goals | GET /goals · PATCH /goals/{metric} |
| Medications | GET/POST /medications · PATCH/DELETE /medications/{id} · GET /medication-logs(/{date}) · PATCH /medication-logs/{date}/{medicationId} |
| Logs | GET/POST /logs · PATCH/DELETE /logs/{id} |
| Routines | GET/POST /routines · PATCH/DELETE /routines/{id} · GET /routine-logs(/{date}) · PATCH /routine-logs/{date}/{routineId}/{stepIndex} |
| Budget | GET /budgets · PUT/DELETE /budgets/{category} · GET/POST /expenses · PATCH/DELETE /expenses/{id} |
| Wishes | GET/POST /wishes · PATCH/DELETE /wishes/{id} · image routes under /wishes/{id}/images\* |
| Insights | GET /insights · GET /progress-summary (the same goals/habits/budget-pace computation `get_progress_summary` exposes to the Assistant — see §7.4 — also read directly by Dashboard and Insights) |
| Timeline | POST /timeline/suggest · POST /timeline/reflect — both stateless, see §7.6 |
| Achievements | GET /achievements |
| Push | POST/DELETE /push-subscriptions |

70 routes total, verified against `template.yaml`'s `HttpApi`
events directly (`grep -c "Type: HttpApi"`) rather than inferred from this
table — the authoritative count if the two ever drift again.

## Performance

A dedicated pass audited both ends of the stack and shipped the concrete
fixes below — framed here as the current state, not a roadmap.

#### Frontend

- Route-based code splitting ([§3](#frontend)) — each page
  ships its own JS chunk.
- `useApi` request dedup + 4s cache collapsed the Dashboard's
  duplicate calls: `GET /profile` went from 4 independent
  fetches (Layout, OnboardingGate, BudgetPreview, CyclePreview all reading
  it on mount) down to 1; `/goals` and `/tasks` each
  went from 2 down to 1.
- Skeleton loading states replaced bare "Loading…" text across every
  list page and the Dashboard's nine independently-loading sections.

#### Backend

- Lambda memory 128MB → 256MB across all backend functions
  ([§4](#backend)).
- `listWishes` had an N+1 pattern — one extra
  `HabitLogsTable` query per habit-linked wish. Rewritten to one
  combined query covering every habit-linked wish's date range, with
  per-wish progress computed in memory from that single result set.
- Reminder-scheduler scan pagination ([§8](#notifications)).
- Wish gallery images now load with `loading="lazy"`.

## Security

- **Encryption at rest** — every DynamoDB table has
  `SSESpecification` enabled.
- **Encryption in transit** — CloudFront and API Gateway
  both terminate HTTPS only.
- **Identity** — Cognito-issued, signature-verified JWTs;
  see [§6](#auth) for the ownership guarantee this enables. One exception:
  the Assistant's streaming Lambda Function URL can't use API Gateway's
  Cognito authorizer, so it verifies the token itself via `aws-jwt-verify`
  (§9) — checked, and rejected with a real 401, before the response
  stream commits to any status code.
- **Recovery** — point-in-time recovery enabled on every
  table, so an accidental delete or bad write is recoverable to any second
  in the last 35 days.
- **Secrets** — the Anthropic API key and Web Push VAPID
  private key both live in SSM Parameter Store, never in source or
  environment files, fetched at cold start with
  `SSMParameterReadPolicy` scoped to the exact parameter name.

## Deployment

The whole backend is one AWS SAM template
(`lifeos-backend-dev`), deployed with
`sam build && sam deploy`. The frontend is a static
Vite build synced to S3 with `aws s3 sync --delete`, followed by
a full CloudFront invalidation (`/*`) so changes are visible
immediately rather than waiting out cache TTLs.

There is currently one environment — `dev` — serving real
traffic for all three users; there is no separate staging or production
stage. This is a conscious tradeoff for a 3-person personal tool, not an
oversight, but it does mean every deploy goes straight to the only
environment that exists.

## Cost model

At 3 active users, the dominant cost is Claude API usage (journal
extraction runs on every save; insights and task-priority calls are
lighter and less frequent) — Haiku 4.5 pricing is $1.00 / 1M input tokens,
$5.00 / 1M output tokens. The Assistant adds more Haiku calls per feature
use, not a pricier model: each chat turn costs 1–3 Haiku calls (the manual
tool-use loop — one call to decide on a tool, another to draft the reply
once the result is back), plus conversation history replayed as input
tokens on every turn. Bedrock Titan embeddings (one call per journal save,
one per search) are priced separately from Claude but are small, infrequent
calls at this usage level. AWS costs (Lambda invocations, DynamoDB
on-demand, API Gateway requests, S3 + CloudFront) sit well inside typical
free-tier or near-free ranges at this scale. This is an estimate based on
usage patterns discussed during development, not a pull from AWS Cost
Explorer — treat it as directional, not a bill.

## Known limitations — deliberately deferred

Every item below was identified, understood, and consciously not built —
the common thread is that each would add real engineering risk or
maintenance surface for a benefit that doesn't show up at 3 users.

> **LogEntriesTable sort key**
>
> Queried by `userId` only; date-range reads filter
> post-query rather than at the key-condition level (see
> [§5](#data-model)). The correct fix — a date-prefixed sort key
> — needs a parallel table and a data migration, since DynamoDB can't
> change a table's key schema in place.

> **Six independent reminder scans**
>
> The six schedulers in §8 each scan `PushSubscriptionsTable`
> on their own cadence (389 scans/day combined at current rates: four at
> rate(15 min) = 384, plus cycle's rate(6 hours) = 4, plus weekly's
> rate(1 day) = 1) rather than
> one shared scan feeding all six. Consolidating them into a single
> Lambda would cut that to ~96 scans/day, but merges six independently
> working, independently testable functions into one — real regression
> risk for a table that currently holds a handful of items and costs
> fractions of a cent to scan that often.

> **No TTL / archival**
>
> `LogEntriesTable` and similar high-write tables have no
> TTL configured, so they grow unbounded. Not a problem yet at this data
> volume; worth revisiting alongside the sort-key fix above if usage grows
> substantially.

> **Single environment**
>
> No staging stage exists (§12) — every deploy targets the only
> environment serving real users. Acceptable at this scale with the
> established verification pipeline (typecheck, build, disposable
> test-user smoke test, then deploy), but it is a real gap that would need
> addressing before this could safely serve more people or more
> contributors.

LifeOs system design reference — reflects the deployed state of
lifeos-backend-dev as of this document's
publication. Update alongside significant architecture changes rather than
letting it drift.

# LifeOs HLD & LLD

📐 Design specification

High-level and low-level design documentation for LifeOs, a serverless
personal life-tracking system on AWS. Part I covers requirements,
architecture, and capacity at the system level; Part II drills into
schemas, contracts, sequence flows, and the exact algorithms running in
production.

v1.0
stack lifeos-backend-dev
region ap-southeast-2
companion doc: LifeOs Architecture

Part I

## High-Level Design

What the system does, for whom, under what constraints, and how its major pieces fit together — the level a new engineer or a reviewer reads before touching any code.

## Introduction & scope

LifeOs is a single-account personal tracking system spanning tasks,
journaling, habits, medications, menstrual cycle tracking, budgeting,
routines, goals ("wishes"), AI-generated insights, and a voice/chat AI
Assistant. Its defining design bet is that **free-text journal entries
are the primary
input surface** — an LLM extracts structured data from what a
person naturally writes and fans it out to the specialized trackers,
rather than requiring separate manual entry into each one.

This document specifies the system as built and deployed, for the
purpose of enabling: (a) a new contributor to understand the system
without reading all 78 Lambda functions, (b) a design review to evaluate
the choices made and the tradeoffs deliberately accepted, and (c) future
extension work to be scoped against an accurate baseline.

## Goals & non-goals

### Goals

- One account, one mental model, for everything a person tracks daily.
- Minimize manual data entry — a journal sentence should be enough for most days.
- Every feature works fully offline-tolerant as a PWA and installs like a native app.
- Strict per-user data isolation with no possibility of cross-account leakage.
- Low operating cost at small scale — pay-per-use infrastructure throughout, no idle compute.

### Non-goals

- **Not multi-tenant SaaS.** Built and operated for a small, known set of real users (currently three), not designed to onboard the public.
- **Not high-availability critical infrastructure.** No multi-region failover, no staging environment (see [§10](#deploy-view)).
- **Not a medical device.** Cycle phase prediction and health estimates are explicitly labeled as estimates from the user's own logged averages, never medical advice.
- **Not real-time collaborative.** Single-user-per-account; no sharing, no multi-user households.

## Functional requirements

| Module | Core requirement |
| --- | --- |
| Journal | One entry per calendar day; free text plus optional voice input; AI extraction into 5 downstream tables without overwriting manually-entered values. |
| Tasks | CRUD with due date/time, effort estimate, and priority; AI priority suggestion with a deterministic deadline-forces-High guardrail, plus a second, independent re-check on the 15-minute scheduler that can force High later as a deadline nears even after creation; push reminders. |
| Calendar | Month-grid view of tasks by due date, colour-coded by priority; Indian public holidays/festivals marked; "add task for this day" shortcut into Tasks. |
| Habits | Daily water/exercise/steps tracking, manual or AI-journal-sourced, with per-metric daily goals and streaks. |
| Medications | Active-medication tracking with dosage/notes, daily taken/missed logging, adherence percentage, daily push reminders. |
| Logs | Catch-all structured logging for food, calls, sleep, weight, body fat %, mood, and cycle events. |
| Cycle | Period start/end and symptom logging; phase estimation and next-period prediction from logged history; hidden entirely for users who set sex = male. |
| Budget | Per-category recurring monthly limits, expense logging, month-over-month spend tracking against an overall monthly budget. |
| Routines | Multi-step daily checklists (e.g. skincare) with per-step done/skipped state and consecutive-day streaks. |
| Wishes | Goal tracking across 5 progress modes (percentage, milestone, habit-linked, time-based, quantity) with deadline and falling-behind push reminders. |
| Insights | On-demand AI summary (today/week) plus an automatic weekly digest push, gated to roughly once every 7 days per user. |
| Assistant | Dedicated chat/voice page, streamed token-by-token from a Claude tool-calling loop, that reads/logs across the modules above; browsable/reopenable/deletable conversation history; a dedicated hands-free voice mode; semantic search over journal history (RAG); persistent cross-conversation memory of facts about the user, visible and deletable from Settings; deterministic goals-anchored coaching (falling-behind wishes, habit streaks, budget pace) with an honest-accountability framing. |
| Meal Plan | A weekly grid (7 days × breakfast/lunch/dinner/snack) of free-text planned meals, separate from Logs' after-the-fact food entries. AI can suggest text for empty slots on request (preview only, not auto-saved), and the Assistant can read and revise the plan directly in conversation. |
| Timeline | A 24-hour chart of the viewed day — routines, medications, meals (placed at a per-device nominal time, since the plan itself carries none), tasks, protected time, sleep, workouts, and calls on one shared line, zoomable, with free-gap and overlap detection, a per-kind customizable colour, Move/Fit-this-task placement, AI-proposed placements and a one-sentence daily reflection (both reviewed before anything is accepted), and duration learning that compares a routine's logged Start/Finished elapsed time against its estimate. |
| Achievements | 14 badges across tasks, journaling, habit streaks, routines, medications, and wishes; locked badges stay visible (showing what's needed) rather than hidden, and a one-time banner marks anything newly unlocked. |
| Onboarding & Settings | First-run setup of sex, height, and daily targets; theme, data export, account deletion. |

## Non-functional requirements

| Attribute | Target / current posture | How it's achieved |
| --- | --- | --- |
| Availability | Best-effort, managed-service SLA (no custom uptime target) | Fully managed AWS services (Lambda, DynamoDB, API Gateway, Cognito, CloudFront) — no self-managed servers to keep running |
| Security & isolation | Zero cross-user data access | JWT-derived `userId` as every table's partition key (§6, LLD §17) |
| Data durability | Point-in-time recovery to any second, 35-day window | `PointInTimeRecoverySpecification` enabled on all 19 tables |
| Confidentiality | Encrypted at rest and in transit | DynamoDB SSE on every table; HTTPS-only at CloudFront and API Gateway |
| Performance | Sub-second CRUD, low seconds for AI calls | 256MB Lambda memory, DynamoDB single-digit-ms reads on key lookups, client-side request cache/dedup (LLD §15) |
| Consistency | Eventually consistent reads accepted; no cross-table transactions used | DynamoDB default (eventually consistent) reads; each write is scoped to one logical entity per table |
| Cost efficiency | Near-zero idle cost | 100% pay-per-invocation/pay-per-request billing — no provisioned capacity anywhere |
| Maintainability | One engineer can reason about the whole system | Shared `common/` modules per concern, one design-token file for the whole frontend, this document |

## System context

```mermaid
flowchart LR
    U["👤 User<br/>(browser / installed PWA)"]
    LO(("LifeOs"))
    COG["Cognito<br/>(identity)"]
    CLAUDE["Claude API<br/>(AI extraction, insights,<br/>Assistant tool-calling)"]
    BEDROCK["Bedrock Titan<br/>(journal embeddings)"]
    PUSHSVC["Browser push services<br/>(FCM / Mozilla / etc.)"]
    METEO["Open-Meteo<br/>(weather + geocoding)"]

    U -- uses --> LO
    LO -- authenticates via --> COG
    LO -- extracts, summarizes & chats via --> CLAUDE
    LO -- embeds journal text via --> BEDROCK
    LO -- delivers reminders via --> PUSHSVC
    PUSHSVC -- delivers to --> U
    LO -- get_weather tool only --> METEO
```

System context — LifeOs and its five external dependencies. No other third-party system is integrated.

LifeOs has exactly five external system dependencies: **Cognito**
for identity (fully inside the AWS account, but architecturally external to
the application code), **Claude** for all AI extraction/summarization/chat,
**Bedrock** (Titan Embeddings, also inside the AWS account — IAM-authenticated,
no separate API key) for journal semantic search, the **browser push
ecosystem** (Web Push standard, routed through each browser vendor's push
service) for notifications, and **Open-Meteo** (no API key, geocoding plus
a 3-day forecast), reached only by the Assistant's `get_weather` tool —
nothing else in the app calls it. There is no payment processor, no email
service, no analytics/telemetry vendor, and no third-party wearable
integration at this time.

## Component architecture

Four layers, each with a single responsibility:

```mermaid
flowchart TB
    subgraph L1["Presentation layer"]
      direction LR
      P1["Pages (21 routes)"]
      P2["Shared components<br/>(Layout, Skeleton, EmptyState)"]
      P3["useApi data hook"]
    end
    subgraph L2["API layer"]
      direction LR
      A1["API Gateway HTTP API"]
      A2["Cognito JWT authorizer"]
    end
    subgraph L3["Business logic layer"]
      direction LR
      B1["78 Lambda handlers"]
      B2["common/ modules<br/>(auth, journal, claude,<br/>bedrock, pushNotifications, medications,<br/>timelineFields, routineReminders)"]
    end
    subgraph L4["Data & integration layer"]
      direction LR
      D1[("19 DynamoDB tables")]
      D2["Cognito User Pool"]
      D3["SSM Parameter Store"]
      D4["S3 (frontend + uploads)"]
      D5["Claude API"]
      D6["Web Push"]
      D7["Bedrock Titan"]
    end

    L1 --> L2 --> L3 --> L4
```

Layered view. See the companion *LifeOs Architecture* document for the full request-flow diagram.

The business logic layer is intentionally thin per function — each Lambda
handler is a small, single-purpose file that composes shared logic from
`backend/src/common/` (auth resolution, journal extraction
orchestration, Claude client, Bedrock embeddings client, push delivery,
medication date math) rather than duplicating it. This keeps the
78-function surface area manageable: most handlers are <80 lines
because the real logic lives in a handful of shared modules (detailed in
[§11](#modules)). The one exception is `chatAssistant`, which is
necessarily larger since it owns the tool-use loop and every tool's
dispatch — see [§9](#ai-integration) in the companion Architecture doc for
why that's still a thin adapter over the *existing* API rather than a
second copy of the business logic.

## Technology stack & rationale

| Layer | Choice | Why |
| --- | --- | --- |
| Frontend framework | React 19.2 + TypeScript 6.0 | Component reuse across 21 routes; type safety across a 19-table data model shared between frontend and backend |
| Styling | Tailwind CSS 4.3 | Utility classes composed into one shared token file, avoiding a separate component-library dependency |
| Build/dev | Vite 8.1 | Native ESM dev server, fast HMR, first-class code-splitting output |
| PWA | vite-plugin-pwa 1.3 (injectManifest) | Custom service worker needed for Web Push subscription handling beyond generic asset caching |
| Auth client | aws-amplify 6.18 | First-party Cognito client — sign-up/confirm/sign-in/token-refresh without hand-rolling the OAuth/SRP flow |
| Compute | AWS Lambda (Node.js 22.x, arm64) | Zero idle cost at 3-user scale; arm64 (Graviton) for better price/performance than x86 |
| API layer | API Gateway HTTP API | Cheaper and lower-latency than REST API Gateway for a JWT-authorizer-only use case with no need for REST API's extra features |
| Database | DynamoDB, on-demand billing | Every access pattern in the system is a single-item or single-partition-range lookup by `userId` — no relational joins are ever needed, so a key-value store avoids RDS's fixed idle cost |
| Identity | Amazon Cognito | Managed user pool with JWT issuance, avoids building password storage/reset/verification |
| AI | Claude Haiku 4.5 (Anthropic) | Structured-output support (schema-validated JSON) is the actual requirement for extraction/insights, not conversational quality; the same model also runs the Assistant's tool-calling loop — Haiku is the cheapest tier that reliably does both at the required accuracy |
| Embeddings | Bedrock Titan Embeddings v2 | Stays entirely inside the existing AWS account (IAM auth, no new vendor API key) — the quality gap vs. a specialized embeddings vendor doesn't matter at personal-journal scale |
| Push | web-push (VAPID) | Standards-based, no vendor lock to a push provider (no Firebase/OneSignal dependency) |
| IaC | AWS SAM | Native CloudFormation superset purpose-built for Lambda + API Gateway stacks, no need for a general-purpose IaC tool at this scope |

## Major data flows

Five flows account for nearly all system activity; the first, second, and fourth are detailed as sequence diagrams in [LLD §14](#sequences):

1. **Journal-driven extraction** — a journal save triggers a Claude call whose structured output fans out into up to 8 tables in parallel, plus two further independent, best-effort calls that never block the save: a day-review Claude call (productivity score, wins, suggestions, run after extraction so it reflects this entry's own just-written logs) and a Bedrock embedding call (run in parallel with extraction, not after it).
2. **Direct CRUD** — every other page (Tasks, Medications, Budget, etc.) reads/writes its own table(s) directly, no AI involved.
3. **Assistant tool-calling chat** — a chat/voice message triggers a Claude tool-use loop with 40 tools, almost all of which call back into flow 2's own API routes (same JWT, same business logic) rather than touching DynamoDB directly — the two exceptions are `remember_fact`/`update_memory` (write `UserMemoryTable` directly) and `get_weather` (the system's one non-AWS, non-Anthropic dependency, Open-Meteo) — plus reads from `AssistantConversationsTable`/`UserMemoryTable` and Bedrock-backed journal search.
4. **Scheduled push delivery** — 6 EventBridge-triggered Lambdas scan subscriptions and push-notify on independent cadences.
5. **Auth** — Amplify-mediated sign-up/confirm/sign-in against Cognito, JWT attached to every subsequent API call.

## Capacity estimation

Back-of-envelope, at current scale and at a hypothetical 100-user scale —
useful for confirming the architecture has headroom without needing to
change shape, not as a growth plan (see [§2](#goals) non-goals).

| Metric | At 3 users | At 100 users (illustrative) |
| --- | --- | --- |
| Journal saves/day | ~3 | ~100 |
| Claude calls/day | ~10–15 | ~350–500 |
| Total API requests/day | ~150–300 | ~5,000–10,000 |
| Scheduler invocations/day | 389 (fixed — see below) | 389 (fixed — independent of user count) |
| DynamoDB item count growth/year | low thousands | low hundred-thousands |
| Peak concurrent Lambda executions | 1–2 | ~10–20 |

The scheduler invocation count doesn't scale with users because each of
the 6 scheduled Lambdas fires on a fixed cadence (§ LLD 14) and processes
all users' subscriptions in one invocation — cost there scales with
*Lambda duration* as user count grows, not invocation
*count*. At 100 users the per-invocation scan/loop simply does more
work per run; this is the first place the system would need attention if
it ever grew meaningfully (see the Architecture doc's Known Limitations
section for the specific deferred fix).

## Deployment view

```mermaid
flowchart LR
    DEV["Developer machine"] -- "sam build && sam deploy" --> CFN["CloudFormation<br/>(lifeos-backend-dev stack)"]
    CFN --> LAMBDAS["78 Lambda functions"]
    CFN --> TABLES["19 DynamoDB tables"]
    CFN --> APIGW["API Gateway"]
    CFN --> POOL["Cognito User Pool"]
    DEV -- "vite build" --> DIST["dist/"]
    DEV -- "aws s3 sync --delete" --> BUCKET["S3 frontend bucket"]
    DEV -- "cloudfront create-invalidation" --> CDN["CloudFront"]
    BUCKET --> CDN
```

One command per side — no CI/CD pipeline runs these automatically; deploys are triggered manually today.

A single AWS account (593110023904), single region
(ap-southeast-2), single environment (`dev` — see the
Architecture doc's §12/§14 for the explicit tradeoff this represents).

Part II

## Low-Level Design

Field-level schemas, request/response contracts, sequence flows, and the exact formulas running in each handler — the level needed to modify or extend the system correctly.

## Module decomposition

`backend/src/common/` holds every piece of logic shared across
more than one Lambda handler. This is the actual "business logic" layer —
individual handlers in `backend/src/functions/*/index.ts` are
thin adapters that parse the request, call into these modules, and shape
the response.

| Module | Responsibility | Used by |
| --- | --- | --- |
| auth.ts | Resolves `userId` from the verified JWT — the single choke point for the ownership guarantee | All 78 handlers |
| dynamo.ts | Shared DynamoDB DocumentClient instance | All handlers that touch DynamoDB |
| http.ts | `jsonResponse` / `errorResponse` helpers — consistent response shape and status codes | All 78 handlers |
| journal.ts | Journal extraction orchestration: fetches active medications/routines/height, calls Claude, fans results into 5 tables, clears stale AI-sourced rows on re-edit | createJournalEntry, updateJournalEntry |
| claude.ts | Anthropic client (cached across warm invocations), the structured-output schemas + prompts (journal, insights, task priority, meal plan, timeline suggest, daily reflection), `suggestTaskPriority`'s deterministic guardrail | Journal, Insights, Task, Meal Plan, Timeline AI handlers |
| insights.ts | 8 parallel table queries aggregated into the context Claude summarizes | getInsights, weeklyInsightsScheduler |
| timelineFields.ts | Shared validators for the Timeline page's optional fields — `endTime`, `stepMinutes`, `reminderLeadMinutes`, `timezoneOffsetMinutes`, `blockType` — one definition reused everywhere a field appears on more than one entity (routines, tasks, medications) | createRoutineTemplate, updateRoutineTemplate, createTask, updateTask, createMedication, updateMedication |
| routineReminders.ts | `routineReminderDate` — pure function deciding whether a routine's reminder should fire on a given scheduler run, given its `timeOfDay`, `reminderLeadMinutes`, `daysOfWeek`, `timezoneOffsetMinutes`, and `lastReminderSentDate` | routineReminderScheduler |
| progressSummary.ts | `summarizeWishes`/`summarizeHabits`/`summarizeBudgets` (the three LLD §15 computations) plus `computeProgressSummary`, an HTTP-forwarding wrapper around the same `GET /progress-summary` route for callers (like `chatAssistant`) with no direct table grants | getProgressSummary, chatAssistant |
| weather.ts | `geocodeLocation` + a forecast fetch against Open-Meteo (no API key) — the one module in the system that calls an external API outside AWS and Anthropic | chatAssistant (`get_weather` tool only) |
| pushNotifications.ts | `sendPushNotification` (VAPID-signed, self-prunes dead subscriptions) + `scanAllPushSubscriptions` (paginated scan shared by all 6 schedulers) | 6 scheduler Lambdas, updateWish |
| medications.ts | `computeEndDate` — start date + duration → active window, used consistently everywhere a medication's active status is checked | Medication CRUD + journal + reminder scheduler |
| logEntrySchemas.ts | Per-`LogType` field validation for the catch-all `LogEntry.data` bag — the `call` schema's optional `startTime` is what lets a logged call appear on the Timeline page | createLogEntry, updateLogEntry |
| expenseCategories.ts | Shared category enum + labels, kept in sync between Budget UI and journal-extraction's category matching | Budget handlers, claude.ts prompt |
| types.ts | Every entity interface (see [§12](#schema)) — the contract between all handlers and the frontend's mirrored `types.ts` | Everything |

## Detailed data model

Full field-level schema for every table. [req]
marks fields always present on write; [opt]
marks fields that may be absent. All tables share `userId` as
partition key (omitted from the field lists below since it's constant).

### TasksTable PK userId · SK taskId

| Field | Type |  |
| --- | --- | --- |
| title | string | [req] |
| description | string | [opt] |
| voiceInput | boolean | [opt] |
| category | string | [opt — free text] |
| dueDate / dueTime | string (YYYY-MM-DD / HH:MM) | [opt] |
| dueAtUtc | string (ISO 8601) | [opt — client-computed, timezone-safe instant] |
| scheduleTime | string (HH:MM) | [opt — a non-deadline "plan to work on this around" time, distinct from dueTime] |
| estimatedHours | number | [opt] |
| priority | "Low"|"Medium"|"High" | [req] |
| prioritySource | "manual"\|"ai"\|"auto" | [req — "ai" is set at creation whenever a suggestion was requested, covering both an actual Claude call and `suggestTaskPriority`'s own internal deadline short-circuit (LLD §15); "auto" is set later, only by taskReminderScheduler's ongoing re-check (below), never at creation] |
| status | "todo"|"in\_progress"|"done" | [req] |
| recurrence | TaskRecurrence (nested: frequency, daysOfWeek?, intervalDays?, dayOfMonth?) | [opt] |
| reminderSentAt | string (ISO) | [opt — dedup guard for the 15-min scheduler] |
| reminderLeadMinutes | number (0-120) | [opt — fires the push this many minutes before dueAtUtc instead of exactly at it] |
| blockType | "task"\|"protected" | [opt — "protected" marks time set aside rather than a to-do; shown distinctly on the Timeline page] |

### JournalEntriesTable PK userId · SK date

| Field | Type |  |
| --- | --- | --- |
| text | string | [req] |
| voiceInput | boolean | [req] |
| aiExtracted | JournalEntryExtraction (nested, 13 fields) | [opt — see below] |
| dayReview | DayReview (nested) | [opt — see below] |
| embedding | number[] (Bedrock Titan vector) | [opt — written best-effort/async, never sent to the frontend, see Architecture §7] |

#### aiExtracted (nested object)

| Field | Type |
| --- | --- |
| waterMl / exerciseMinutes / stepsCount / distanceKm / weightKg | number | null |
| food | { description, mealType } | null |
| sleep | { bedTime, wakeTime } | null |
| moodRating | 1|2|3|4|5 | null |
| medicationNamesTaken / routineStepsCompleted | string[] |
| cycleEvent | "period\_start"|"period\_end"|"symptom" | null |
| calls | { personName, durationMinutes, note }[] |
| expenses | { category, amount, note }[] |

#### dayReview (nested object)

| Field | Type |
| --- | --- |
| productivityScore | number (1-10) |
| timeWastedMinutes | number \| null — only set when the journal text itself explicitly describes time lost, never inferred from silence or the score alone |
| wins / suggestions | string[] |

### HabitLogsTable PK userId · SK dateHabitType

| Field | Type |
| --- | --- |
| date | string (YYYY-MM-DD) |
| habitType | "water"|"exercise"|"steps" |
| status | "done"|"missed"|"skipped" |
| value / unit | number / "ml"|"minutes"|"steps" |
| source | "manual"|"ai-journal" |
| startTime | "HH:MM"? — only meaningful for habitType "exercise"; lets the Timeline page place a workout block |

### WishesTable PK userId · SK wishId

| Field | Type |
| --- | --- |
| title / type / progressMode / status | string / enum(8) / enum(5) / enum(3) |
| targetDate | string | undefined |
| percentage | number — percentage mode |
| milestones | { id, text, targetDate?, done }[] — milestone mode |
| quantityTarget / quantityCurrent / quantityUnit | number / number / string — quantity mode |
| linkedHabitType / habitLinkTargetValue | "water"|"exercise"|"steps" / number — habit\_linked mode; progress is **not stored**, computed on read (§15) |
| imageKeys | string[] — S3 object keys |
| deadlineReminderSentAt / fallBehindWarningSentAt | string — one-time send guards |

### MedicationsTable PK userId · SK medicationId

| Field | Type |
| --- | --- |
| name / dosage / notes | string / string? / string? |
| timeOfDay / timezoneOffsetMinutes | "HH:MM"? / number? — paired so the scheduler reconstructs the correct UTC instant without guessing the user's zone |
| lastReminderSentDate | "YYYY-MM-DD"? — one-per-day dedup guard |
| reminderLeadMinutes | number (0-120)? — fires the push this many minutes before timeOfDay instead of exactly at it; same field name/meaning as TasksTable's |
| startDate / durationDays | string / number — active window = [startDate, startDate + durationDays) |

### LogEntriesTable PK userId · SK logId (random UUID)

| Field | Type |
| --- | --- |
| logType | "food"|"sleep"|"weight"|"bodyFat"|"mood"|"call"|"expense"|"cycle" |
| date | string |
| data | Record<string, unknown> — shape validated per logType by `logEntrySchemas.ts`, not by the DB |
| source | "manual"|"ai-journal" |

### Remaining tables (compact)

| Table | Sort key | Key fields |
| --- | --- | --- |
| MedicationLogsTable | dateMedicationId | status: taken|missed|skipped · note? · source |
| RoutineTemplatesTable | routineId | category · name · steps: string[] · timeOfDay?/estimatedMinutes? · endTime?/stepMinutes?: number[] (per-step, same order as steps) · remindMe?/reminderLeadMinutes?/timezoneOffsetMinutes?/lastReminderSentDate? (same reminder shape as MedicationsTable) · lastStartedAt?/lastCompletedAt?: ISO (duration learning, compared against estimatedMinutes) |
| RoutineLogsTable | dateRoutineStep | routineId · stepIndex · status: done\|skipped\|not\_applicable · note? |
| GoalsTable | metric | targetValue: number |
| ExpensesTable | expenseId | category (9-value enum) · amount · note? |
| BudgetsTable | category | monthlyLimit: number |
| AchievementsTable | badgeKey | earnedAt: ISO — one row per badge the user has unlocked (14 possible badges, see Help page) |
| MealPlanTemplatesTable | dayMealType (`{dayOfWeek}#{mealType}`) | dayOfWeek: 0-6 · mealType · text: string — the recurring weekly default a MealPlanTable date falls back to |
| PushSubscriptionsTable | endpoint | keys: { p256dh, auth } |
| UserProfileTable | — none | heightCm? · sex? · monthlyBudget? · assistantModel? ("claude-haiku-4-5"\|"claude-sonnet-5"\|"claude-opus-5") · assistantTone? ("warm"\|"direct"\|"playful") · preferredName? · location? · lastWeeklyDigestSentAt? · onboardingCompletedAt? |
| AssistantConversationsTable | conversationTurn (`{conversationId}#{epochMs}`) | conversationId · role: user\|assistant · content: string |
| UserMemoryTable | memoryId (`{epochMs}-{uuid}`) | text: string · category: health\|financial\|emotional\|consistency\|general\|style |
| MealPlanTable | dateMealType (`{date}#{mealType}`) | date · mealType: breakfast\|lunch\|dinner\|snack · text: string |

## API contracts

Full route inventory lives in the companion Architecture doc (§9). Below
are complete request/response contracts for the highest-complexity
endpoints — the ones worth specifying exactly rather than inferring from
the schema tables above.

### POST /journal

Creates today's (or a specified date's) entry and triggers AI extraction synchronously before responding.

```
// Request
{
  "date": "2026-08-21",           // required, YYYY-MM-DD, rejected if in the future
  "text": "walked 10km today...", // required, non-empty after trim
  "voiceInput": false             // optional, defaults false
}

// Response 201
{
  "userId": "...", "date": "2026-08-21", "text": "...", "voiceInput": false,
  "aiExtracted": { "waterMl": 500, "stepsCount": 13387, "distanceKm": 10, ... },
  "createdAt": "...", "updatedAt": "..."
}

// Response 409 — an entry already exists for this date (use PATCH /journal/{date} instead)
{ "message": "An entry for this date already exists — edit it instead." }
```

### POST /tasks

```
// Request
{
  "title": "Finish quarterly review",   // required
  "description": "...",                  // optional
  "dueDate": "2026-08-25", "dueTime": "18:00",     // optional
  "estimatedHours": 3,                   // optional — feeds the deadline guardrail
  "priority": "Medium",                  // optional — omit to let AI suggest
  "suggestPriority": true                // optional, default true when priority omitted
}

// Response 201 — priority is either what was sent (prioritySource: "manual")
// or the AI/guardrail result (prioritySource: "ai")
{
  "userId": "...", "taskId": "...", "title": "...", "status": "todo",
  "priority": "High", "prioritySource": "ai",
  "dueAtUtc": "2026-08-25T12:30:00.000Z", "createdAt": "...", "updatedAt": "..."
}
```

### POST — Assistant chat (Lambda Function URL, not API Gateway)

Not `/assistant/chat` on the shared HTTP API — this is the one endpoint in
the system that doesn't live there. It's a **Lambda Function URL** with
`InvokeMode: RESPONSE_STREAM`, because API Gateway's proxy integration
buffers a full response before returning it, which would defeat streaming
regardless of what the Lambda does. Function URLs don't support Cognito
authorizers, so the bearer token is verified inside the Lambda itself
(`aws-jwt-verify`, see LLD §17) before any response is committed.

```
// Request (same shape as the old buffered version)
{
  "message": "log 500ml of water",
  "conversationId": "8b151eb2-..."   // optional — omit to start a new conversation
}

// Response — Content-Type: application/x-ndjson, one JSON object per line,
// streamed as Claude generates it rather than returned all at once
{"type":"tool_use","name":"log_habit"}
{"type":"text","delta":"Got"}
{"type":"text","delta":" it! Logged 500ml"}
{"type":"text","delta":" of water for today. 💧"}
{"type":"done","conversationId":"8b151eb2-..."}

// Auth failure — real HTTP 401, checked before any of the above ships
// (statusCode is fixed the moment the stream's metadata prelude is sent,
// so this must happen first, not as an {"type":"error"} line mid-stream)
HTTP 401
{"error":"Unauthorized"}
```

Internally: loads the last ~20 exchanges of history (40 turns,
`HISTORY_TURN_LIMIT`) plus every `UserMemoryTable` row plus a compact
Wishes/Goals summary into the system prompt, then runs a manual tool-use
loop (max 8 iterations, `MAX_TOOL_ITERATIONS`) against the user's chosen model (`claude-haiku-4-5` by default) using
`client.messages.stream(...)` instead of `.create(...)` — each text delta
forwards to the client immediately via `.on("text", ...)`, while
`stream.finalMessage()` still yields the complete structured message for
tool-use detection. Each tool the model calls either forwards to an
existing route with the same bearer token (see [§9](#ai-integration) in
the companion Architecture doc) or, for `remember_fact` only, writes
directly to `UserMemoryTable`. Both the user's message and the fully
assembled assistant reply persist to `AssistantConversationsTable` after
the stream ends — intermediate tool-use/tool-result blocks are not
persisted, only the final text, so a resumed conversation replays as
plain dialogue rather than raw tool traffic.

### GET /assistant/conversations, GET/DELETE /assistant/conversations/{id}

Plain CRUD, on the regular HTTP API — listing/reopening/deleting a past
conversation doesn't need streaming. `GET /assistant/conversations` queries
a user's entire `AssistantConversationsTable` partition and groups items by
the `conversationId` prefix of `conversationTurn` in application code
(different conversations' UUIDs don't sort relative to each other by
recency the way one conversation's own turns naturally do), returning one
summary row per conversation:

```
// Response 200
{
  "conversations": [
    { "conversationId": "8b151eb2-...", "preview": "log 500ml of water", "lastMessageAt": "..." }
  ]
}
```

`GET .../{id}` returns that one conversation's full turn list (same shape
`chatAssistant` loads internally for context); `DELETE .../{id}`
batch-deletes every turn with that prefix.

### GET /wishes

```
// Response 200 — habitLinkedProgress is computed on every read, never stored
{
  "wishes": [{
    "userId": "...", "wishId": "...", "title": "Exercise streak",
    "type": "health", "progressMode": "habit_linked", "status": "active",
    "linkedHabitType": "exercise", "habitLinkTargetValue": 30,
    "habitLinkedProgress": 83,   // computed field, see LLD §15
    "createdAt": "...", "updatedAt": "..."
  }]
}
```

### POST /timeline/suggest

Stateless — reads no table. Every returned placement is re-validated against the caller's own `gaps` before it ships; an id, overlap, or out-of-gap placement the model invents is dropped silently rather than surfaced as an error.

```
// Request
{
  "items": [{ "id": "task:abc123", "title": "Renew passport", "estimatedMinutes": 45 }],
  "gaps": [{ "startMin": 930, "endMin": 1080 }]   // minutes from midnight, computed client-side
}

// Response 200 — only placements that survived server-side re-validation
{ "placements": [{ "id": "task:abc123", "startMin": 930 }] }
```

### POST /timeline/reflect

Also stateless. The request carries only counts the client already computed — never titles, notes, or health/cycle detail.

```
// Request
{ "plannedCount": 7, "doneCount": 5, "sleepMinutes": 450, "routineMinutes": 65, "taskMinutes": 150 }

// Response 200 — reflection is null (not an error) if the Claude call itself fails
{ "reflection": "A steady day — most of what you planned got done, and you slept well." }
```

## Sequence diagrams

### Journal save → AI extraction → multi-table fan-out

```mermaid
sequenceDiagram
    actor U as User
    participant FE as Frontend
    participant L as createJournalEntry
    participant DDB as DynamoDB
    participant CL as Claude API
    participant BR as Bedrock Titan

    U->>FE: Write entry, tap Save
    FE->>L: POST /journal {date, text}
    L->>DDB: PutCommand (conditional: no existing entry)
    alt entry already exists
        DDB-->>L: ConditionalCheckFailedException
        L-->>FE: 409 Conflict
    else new entry
        DDB-->>L: OK
        par applyJournalExtraction (best-effort) || embedJournalEntry (best-effort)
            L->>DDB: Query active medications, routines
            L->>DDB: Get UserProfile (heightCm)
            L->>CL: Structured extraction request
            CL-->>L: JournalExtraction (validated by Zod)
            alt stepsCount is null and distanceKm is set
                L->>L: steps = distanceKm*1000 / (heightCm*0.415/100)
            end
            L->>DDB: Update JournalEntry.aiExtracted
            L->>DDB: Clear this date's previous AI-sourced habit/log/expense rows (re-edit case)
            par fan out (Promise.all)
                L->>DDB: Upsert HabitLogs (water/exercise/steps)
                L->>DDB: Upsert LogEntries (food/sleep/weight/mood/call/cycle)
                L->>DDB: Upsert MedicationLogs (matched names only)
                L->>DDB: Upsert RoutineLogs (matched steps only)
                L->>DDB: Create Expenses
            end
        and
            L->>BR: Embed entry text
            BR-->>L: embedding vector
            L->>DDB: Update JournalEntry.embedding
        end
        Note over L,CL: Runs after extraction, not in the par above — its day-stats<br/>read must reflect this entry's own just-written AI logs
        L->>DDB: Query today's tasks/habits/medications/routines (fetchDayStats)
        L->>CL: Day-review request (text + compact stats line)
        CL-->>L: DayReview {productivityScore, timeWastedMinutes, wins, suggestions}
        L->>DDB: Update JournalEntry.dayReview
        L-->>FE: 201 {entry with aiExtracted + dayReview}
    end
    FE-->>U: Entry saved, Extraction Ledger updates
```

Three independent best-effort operations run off one journal save — extraction, embedding, and day review — each wrapped so its own failure never blocks the entry itself from saving or blocks either of the other two (separate try/catch per operation, not one combined step); only the entry's own conditional `PutCommand` is on the save's critical path. A manually-entered value is never in the fan-out's write path — it only writes fields the extraction actually found, and never overwrites a value the user set by hand elsewhere (enforced by conditional writes in `writeAiHabitLog`: `ConditionExpression: attribute_not_exists OR source = ai-journal`).

### Task creation with AI priority + deadline guardrail

```mermaid
sequenceDiagram
    actor U as User
    participant FE as Frontend
    participant L as createTask
    participant CL as claude.ts

    U->>FE: Fill title, due date, est. hours; leave priority unset
    FE->>L: POST /tasks
    L->>L: hoursUntilDue = dueAtUtc - now
    alt hoursUntilDue <= estimatedHours
        L->>L: priority = "High" (deterministic, no AI call)
    else
        L->>CL: suggestTaskPriority(title, due, estimate, description)
        CL-->>L: "Low" | "Medium" | "High"
    end
    L->>L: prioritySource = "ai"
    L-->>FE: 201 {task}
```

The deadline guardrail runs *before* any Claude call — if the math alone proves the task can't finish in time, no AI round-trip happens at all.

### Assistant tool-calling chat

```mermaid
sequenceDiagram
    actor U as User
    participant FE as Assistant page
    participant L as chatAssistant
    participant DDB as DynamoDB
    participant CL as Claude API
    participant API as Existing HTTP API

    U->>FE: "log 500ml of water" (typed or spoken)
    FE->>L: POST Function URL {message, conversationId}, bearer JWT
    L->>L: verifyIdToken(authHeader) — aws-jwt-verify, no API<br/>Gateway authorizer available on a Function URL
    alt invalid/missing token
        L-->>FE: 401, stream never opened
    end
    L->>FE: HttpResponseStream.from(200, ndjson) — status now committed
    par context gathering (Promise.all)
        L->>DDB: Query last ~20 turns (AssistantConversationsTable)
        L->>DDB: Query all memory rows (UserMemoryTable)
        L->>API: GET /wishes, /goals, /habits/{today} (goals context)
    end
    L->>CL: messages.stream({system, tools, messages})
    loop each text delta
        CL-->>L: "text" event
        L-->>FE: {"type":"text","delta":"..."} (streamed immediately)
    end
    CL-->>L: finalMessage(): stop_reason tool_use → log_habit({habitType, value})
    L-->>FE: {"type":"tool_use","name":"log_habit"}
    L->>API: PATCH /habits/{date}/water {value: 500}
    Note over L,API: same JWT the request arrived with — no<br/>duplicated business logic, one code path
    API-->>L: 200 {habit log}
    L->>CL: tool_result appended, messages.stream() again
    CL-->>L: finalMessage(): stop_reason end_turn
    L->>DDB: Put user turn + assistant turn (AssistantConversationsTable)
    L-->>FE: {"type":"done","conversationId":"..."}, stream ends
    FE-->>U: Reply shown (markdown) + spoken (window.speechSynthesis)
```

The loop caps at 8 iterations (`MAX_TOOL_ITERATIONS`); every tool but
`remember_fact` and `update_memory` goes through the existing HTTP API
rather than touching DynamoDB directly — `get_weather` is the one
exception that forwards somewhere other than this app's own API, see
Architecture §7 — and `get_progress_summary` calls the shared
`common/progressSummary.ts` module (also used by the plain `GET
/progress-summary` route, LLD §13), which itself fans out to `/wishes`,
`/habits`, `/budgets`, and `/expenses` before computing its numbers in
code — not shown above since it's one tool call among the 40 available,
not a separate flow.

### Authentication

```mermaid
sequenceDiagram
    actor U as User
    participant FE as Frontend (Amplify)
    participant COG as Cognito User Pool
    participant APIGW as API Gateway
    participant L as Any Lambda

    U->>FE: Sign up (email, password)
    FE->>COG: SignUp
    COG-->>U: Verification email
    U->>FE: Enter confirmation code
    FE->>COG: ConfirmSignUp
    U->>FE: Log in
    FE->>COG: InitiateAuth
    COG-->>FE: ID token (JWT, contains sub claim)
    FE->>APIGW: Any request, Authorization: Bearer <JWT>
    APIGW->>COG: Verify JWT signature (Cognito authorizer)
    APIGW->>L: Invoke with requestContext.authorizer.jwt.claims.sub
    L->>L: getUserId(event) reads sub — never a client-supplied field
```

### Scheduled push reminder (task example)

```mermaid
sequenceDiagram
    participant EB as EventBridge (rate 15min)
    participant S as taskReminderScheduler
    participant DDB as DynamoDB
    participant WP as Web Push service
    participant U as User's device

    EB->>S: Invoke
    S->>DDB: scanAllPushSubscriptions() (paginated)
    loop per user with subscriptions
        S->>DDB: Query Tasks for userId
        loop per task due within this 15-min window
            alt not already reminded
                S->>WP: sendPushNotification(subscription, payload)
                alt subscription is gone (404/410)
                    WP-->>S: error
                    S->>DDB: Delete stale subscription
                else delivered
                    WP-->>U: Push notification
                end
                S->>DDB: Set task.reminderSentAt
            end
        end
    end
```

## Core algorithms

### Distance → steps conversion

```
strideMeters = (heightCm ?? 170) * 0.415 / 100
steps = round(distanceKm * 1000 / strideMeters)
// only runs when the model returned distanceKm but stepsCount was null —
// an explicit step count in the text always wins and skips this entirely
```

### Cycle phase estimation

**Runs entirely client-side** (`frontend/src/lib/cyclePhase.ts`) — the
Cycle page computes and displays this itself from the log entries it
already has; no Lambda runs this formula. The backend's own cycle logic
(`cycleReminderScheduler`, next) is a separate, smaller computation —
average cycle length and the next predicted date only, no phase or
fertile window — reimplemented independently in the Lambda (TypeScript
in a frontend bundle and TypeScript in a Lambda share no module,
so it's duplicated on purpose, not imported) and kept in sync by hand;
the scheduler's own comment points back at the frontend file it mirrors.

```
avgCycleDays = round(mean(gaps between consecutive period_start dates))
ovulationDay  = max(avgCycleDays - 14, avgPeriodDays + 1)   // luteal phase ~fixed 14 days
fertileStart  = max(ovulationDay - 5, avgPeriodDays + 1)
fertileEnd    = ovulationDay + 1

cycleDay = ((daysSinceLastPeriodStart mod avgCycleDays) + avgCycleDays) mod avgCycleDays + 1

phase =
  cycleDay <= avgPeriodDays        -> Menstrual
  cycleDay <  fertileStart          -> Follicular
  cycleDay <= fertileEnd            -> Ovulation
  else                               -> Luteal
```

#### Next-period prediction (the subset the backend actually runs)

```
avgCycleDays = round(mean(gaps between consecutive period_start dates))   // null if fewer than 2 starts logged
nextPredicted = lastPeriodStart + avgCycleDays days

// cycleReminderScheduler (rate 6 hours): fires once, the first run where
// 0 <= daysUntil(today, nextPredicted) <= 1, guarded by a cycleReminderForDate
// field stored on the most recent period_start LogEntry so it never repeats
// for the same predicted date even across multiple runs inside that window
```

### Medication adherence %

**Runs entirely client-side** (`frontend/src/pages/Medications.tsx`'s
`computeAdherence`) — no Lambda computes this; the frontend already has
every medication and log it needs from the page's own data load.

```
activeStart = max(medication.startDate, windowStart)
activeEnd   = min(medication.endDate, windowEnd)     // endDate = startDate + durationDays
if activeStart > activeEnd: return null              // window doesn't overlap the active range at all

scheduledDays = 0; takenDays = 0; skippedDays = 0
for each date from activeStart to activeEnd where medication.daysOfWeek is empty or includes that date's weekday:
    status = log status for that date, if any
    if status == "skipped":
        skippedDays += 1                              // excluded from the denominator entirely —
                                                        // a skip is a deliberate decision, not a miss
    else:
        scheduledDays += 1
        if status == "taken": takenDays += 1

if scheduledDays == 0 and skippedDays == 0: return null          // nothing scheduled in this window at all
if scheduledDays == 0: return "allSkipped" (skippedDays)          // every scheduled day was explicitly skipped
if scheduledDays < 3: return "new" (skippedDays)                  // too few scheduled days yet for a meaningful %
return "ok", percent = round(takenDays / scheduledDays * 100), skippedDays
```

### Reminder lead time (shared by Task, Medication, and Routine schedulers)

```
// Tasks: dueAtUtc is already an unambiguous instant, so the lead is a straight subtraction.
target = dueAtUtc - reminderLeadMinutes * 60000

// Medications and Routines: timeOfDay is a bare "HH:MM" reconstructed into a UTC instant via
// the stored timezoneOffsetMinutes first (same targetUtcInstant() helper both share), then the
// lead is applied the same way.
target = targetUtcInstant(today, timeOfDay, timezoneOffsetMinutes) - reminderLeadMinutes * 60000

fire if target is within [now, now + 15min)   // the window this scheduler run covers
```

`reminderLeadMinutes` defaults to 0 when absent, which reduces to the
original at-the-instant behavior unchanged — existing tasks/medications
with no lead set are unaffected. Routines additionally gate on an opt-in
`remindMe` flag (absent on every pre-existing routine, since the field
didn't exist before), unlike tasks and medications, which have always
reminded whenever a time was set.

### Task priority deadline guardrail

Runs inside `suggestTaskPriority` at creation/edit time, whenever
`suggestPriority: true` was requested — either branch below leaves
`prioritySource = "ai"` from the caller's point of view, since both are
reached only when a suggestion was asked for:

```
hoursUntilDue = (dueAtUtc - now) / 3600000   // dueAtUtc preferred (client-computed,
                                              // timezone-unambiguous) over reconstructing
                                              // from bare dueDate/dueTime server-side
if estimatedHours is set and hoursUntilDue <= estimatedHours:
    priority = "High"   // deterministic — no Claude call, no ambiguity to resolve
else:
    priority = suggestTaskPriority(title, due, estimate, description)  // Claude call
```

A second, separate guardrail runs later and on its own cadence, inside
`taskReminderScheduler` (LLD §14) — not at creation, and not part of the
function above. Nothing else ever re-checks a task's slack once it's
created, so this is the one place that catches a task sliding from "fits
fine" to "no longer fits" purely because time passed, not because
anything about the task itself changed:

```
// Every 15 minutes, for every non-done, non-already-High task:
if estimatedHours is set and hoursUntilDue(dueAtUtc, now) <= estimatedHours:
    priority = "High"
    prioritySource = "auto"   // distinct from "ai" — this task was never shown to Claude
```

### Assistant progress summary (get_progress_summary tool)

Three independent computations — Claude only narrates the returned
numbers, it never computes them, same "don't trust the model with
arithmetic" rule as the distance→steps and task-priority guardrail
above. All three live in the shared `common/progressSummary.ts` module
(§11), not inline in `chatAssistant`: the plain `GET /progress-summary`
route (`getProgressSummary`) calls them directly against DynamoDB, while
`chatAssistant` — which runs behind a Function URL with no direct table
grants — reaches the same functions through its own
`computeProgressSummary` wrapper, which re-calls that same HTTP route
with the caller's forwarded JWT instead (the thin-adapter pattern again,
one level further in: even this tool's "direct computation" is a thin
adapter underneath).

```
// 1. Wish falling-behind — identical thresholds to wishReminderScheduler's
//    push-nudge check (LLD §14 scheduled-reminder flow), exposed on demand
//    here instead of only as a one-time background notification
for each active wish with a targetDate:
    elapsedFraction = min((now - wish.createdAt) / (targetDate - wish.createdAt), 1)
    progress = progressFractionForWish(wish)   // same per-mode logic as §13's
                                                // habit-linked computation, plus
                                                // percentage/milestone/quantity modes
    fallingBehind = progress != null and elapsedFraction > 0.5
                    and (elapsedFraction - progress) > 0.3

// 2. Habit streak + misses, per habitType, from the last 30 days of HabitLogsTable
currentStreakDays = count of consecutive days ending today where status == "done"
missedInLast7Days = count of the last 7 days with no log or status != "done"
missedInLast30Days = same, over 30 days

// 3. Budget pace projection — new calculation, not reused from elsewhere
spentSoFar = sum(expense.amount for this month, this category)
projectedMonthEndTotal = (spentSoFar / dayOfMonth) * daysInMonth
projectedOverBy = projectedMonthEndTotal - budget.monthlyLimit
```

The system prompt instructs Claude to lead with whichever of these three
is worst (a falling-behind wish, a broken streak, an over-budget
projection) before any encouragement — the honest-accountability framing
lives entirely in prompt instructions, not in this computation; the
computation itself is purely factual.

### Habit-linked wish progress (computed on read)

```
// Single query covers every habit-linked wish at once — not one query per wish
earliestFrom = min(wish.createdAt for all habit-linked wishes)
habitLogs = Query HabitLogsTable WHERE userId = :u AND dateHabitType BETWEEN earliestFrom AND today

for each habit-linked wish:
    total = sum(log.value for log in habitLogs
                where log.habitType == wish.linkedHabitType
                and log.date >= wish.createdAt)      // excludes logs pre-dating the wish
    progress = min(round(total / wish.habitLinkTargetValue * 100), 100)
```

### Frontend request cache / dedup / invalidation

```
function request(path, options):
    method = options.method ?? "GET"
    if method != "GET":
        result = fetch(path, options)
        if result.ok: clear(recentGetResponses)   // any write invalidates the whole cache
        return result

    if recentGetResponses has path and age < 4000ms:
        return cached value                        // no network call
    if inFlightGetRequests has path:
        return that same in-flight promise          // dedup concurrent identical GETs
    promise = fetch(path) -> cache result -> remove from inFlight
    inFlightGetRequests[path] = promise
    return promise
```

## Error handling matrix

| Failure | Where handled | Behavior |
| --- | --- | --- |
| Lambda cold-start 503 | useApi (frontend) | Retried up to 2×, 300ms then 900ms backoff — confirmed via CloudWatch that 503 here is always pre-execution throttling, never a partially-run request, so retry is always safe |
| Duplicate journal entry for a date | createJournalEntry | Conditional put fails → 409 with a message pointing at the edit flow instead |
| Claude extraction, day review, or Bedrock embedding throws | journal.ts / getInsights | Each of the three caught and swallowed independently (separate try/catch per operation, not one shared block) — the journal entry itself still saves regardless of which one failed; all three are explicitly best-effort and must never block the primary write or each other |
| Push delivery to a dead subscription | pushNotifications.ts | 404/410 from the push service triggers an immediate delete of that subscription row — no retry, no dead-letter queue |
| Cross-user data access attempt | Structural, not a runtime check | Impossible by construction — every query's partition key is the caller's own `sub`, so another user's key never enters the query |
| Future-dated journal entry | Frontend (date picker max) + backend (lax UTC-tomorrow check) | Backend check is intentionally lax (allows local "today" that's already UTC-tomorrow for users east of UTC) — frontend is the primary guard for the common case |
| PushSubscriptionsTable scan exceeding 1MB | scanAllPushSubscriptions | Paginated via `LastEvaluatedKey` loop — fixed after an audit found the original per-scheduler scans had no pagination handling |

## Design patterns used

#### Ownership via partition key

`userId` from the verified JWT is the partition key on every one of the 19 tables. Cross-user access isn't rejected by a check — the key required to read another user's row structurally never appears in any query built from a request's own auth context.

#### Server-stamped timestamps

Any "sent at" / "completed at" field is computed server-side from a client-supplied boolean trigger, never trusted as a client-supplied timestamp — e.g. `onboardingCompleted: true` from the client becomes a server-generated `onboardingCompletedAt` ISO string.

#### Timezone-safe scheduling

Anything a scheduler needs to fire at a specific local time (task due-at, medication time-of-day, and — since this session — routine time-of-day, each with its own optional `reminderLeadMinutes`) is computed client-side as a UTC instant at creation time (`dueAtUtc`, or `timeOfDay` paired with `timezoneOffsetMinutes`), so a Lambda running in UTC never has to guess a user's timezone.

#### Compute-on-read over compute-on-write

Habit-linked wish progress is never stored — `listWishes`/`getProgressSummary` derive it fresh from the underlying habit logs on every read, so the displayed number can never go stale relative to the logs it's drawn from. Cycle-phase estimation follows the same philosophy one layer further out: it's computed on render, client-side (LLD §15), rather than on read in a Lambda at all — the Cycle page already has every log entry it needs from its own data load, so there's no read path to put the computation in.

#### Best-effort AI, mandatory core write

Every AI call this app makes — journal extraction, day review, insights, meal-plan suggestion, Timeline's suggest/reflect — is wrapped so its failure never blocks the primary user action it's attached to, each returning an empty/null result on error rather than a 500. Journal entries save even if Claude or Bedrock is down; the AI enrichment is additive, never load-bearing. A single journal save's three AI/embedding calls (extraction, day review, embedding) are additionally independent of *each other* — one failing can't block another, since each runs in its own try/catch rather than one combined step.

#### Thin adapter over the existing API

The Alexa skill handler and the Assistant's `chatAssistant` (40 tools) each front a different interface (voice, chat) onto the app, and both resist the temptation to touch DynamoDB directly for anything the existing HTTP API already does — nearly every tool calls the *same* routes the web frontend calls, forwarding the caller's own JWT, so "how a task gets created" (or a habit logged, or a journal entry saved) lives in exactly one code path no matter which surface triggered it. `chatAssistant` has two kinds of exception: writes with no existing route to forward to go straight to `UserMemoryTable` (`remember_fact`, `update_memory`), and `get_weather` forwards to Open-Meteo instead of this app's own API, since there's no app data behind the question at all.

#### Manual always wins

AI-sourced writes use a conditional expression (`attribute_not_exists OR source = ai-journal`) so a manually-entered value is never silently overwritten by a later journal extraction — the AI can only overwrite its own prior AI-sourced writes, never a human's.

LifeOs HLD & LLD — companion to the *LifeOs Architecture*
reference. This document describes design and structure; the Architecture
doc covers deployed component inventory, cost, and known limitations in
more depth.

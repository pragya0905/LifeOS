# LifeOs

Personal life-tracking web app — tasks, journal, habits, medications, cycle
tracking, budget, routines, wishes, and AI-generated insights, all in one
account. The core idea: a normal journal sentence, not a form, is the
primary way data gets in — Claude reads what you wrote and fills in the
rest.

**Demo:** [lifeos.pragyakumari.com](https://lifeos.pragyakumari.com)
— a public one-pager with live screenshots and real product/engineering
details. The app itself requires an account (built for personal use, not
public signup), so this is the best way to see how it actually works
without logging in.

## Documentation

- **[Architecture](docs/ARCHITECTURE.md)** — component breakdown, data model,
  AI integration internals, deployment, cost model, and known limitations
  (what was deliberately deferred and why).
- **[HLD & LLD](docs/HLD_LLD.md)** — requirements, capacity estimation, full
  field-level schemas, API contracts, sequence diagrams, and the exact
  algorithms running in production.
- **[Alexa integration](docs/ALEXA.md)** — optional voice control via a custom
  Alexa skill; manual Alexa Developer Console setup (the AWS side deploys
  with everything else).

## Features

- **Tasks** — due dates, effort estimates, AI-suggested priority with a
  deterministic guardrail (forced to High the moment the math proves the
  estimate no longer fits before the deadline — no AI call needed for that).
- **Journal** — free text or voice input, one entry per day. Claude extracts
  water, exercise, steps (or distance, converted to steps via your height),
  food + meal type, sleep times, weight, mood, medications taken, routine
  steps completed, cycle events, calls, and expenses — never overwriting a
  manually-entered value.
- **Habits** — daily water/exercise/steps tracking with per-metric goals and
  streaks, editable up to 8 days back.
- **Medications** — dosage/notes, daily taken/missed logging, a rolling
  adherence percentage, daily push reminders.
- **Logs** — catch-all for food and calls.
- **Meal Plan** — a weekly grid of what to eat (free text per slot), separate
  from Logs' after-the-fact food entries. AI can fill in empty slots on
  request without auto-saving, and the Assistant can discuss and revise the
  plan directly in conversation.
- **Cycle** — period start/end and symptom logging, with phase estimation
  and next-period prediction from your own logged history (never a medical
  claim). Hidden entirely if you set sex to male.
- **Budget** — per-category recurring monthly limits, expense tracking
  against an overall monthly budget.
- **Routines** — multi-step daily checklists (skincare, morning routine,
  etc.) with per-step done/skipped state and streaks.
- **Wishes** — goal tracking across 5 progress modes (percentage, milestone,
  habit-linked, time-based, quantity), with deadline and falling-behind
  push reminders.
- **Insights** — on-demand AI summary (today/week) plus an automatic weekly
  digest push, roughly once every 7 days per user.
- **Assistant** — a dedicated chat page backed by a Claude tool-calling loop
  that can read and log almost everything above — habits, logs,
  routine/medication ticks, tasks, journal, meal plan — on request. Replies
  stream in token-by-token with real markdown rendering, not a single
  buffered blob; conversation history is browsable and reopenable, not just
  the current thread; and a dedicated hands-free voice mode loops
  listen → respond → speak → listen automatically, on top of the existing
  inline mic for quick dictation. Adds three things beyond simple logging:
  semantic search over your journal history (RAG, via Bedrock Titan
  embeddings), a persistent memory of facts it's learned about you across
  conversations (viewable/deletable in Settings), and a deterministic
  `get_progress_summary` tool (falling-behind wishes, habit streaks, budget
  pace projections — all computed in code, never estimated by the model)
  that grounds its coaching in real numbers and states gaps plainly before
  offering encouragement.
- **Timeline** — the whole day on one 24-hour line: sleep, routines,
  medications, meals, tasks, workouts and calls, with free gaps measured,
  overlaps named, and AI-suggested slots you accept or reject one by one.
- **Alexa** — a private, development-only skill for logging, adding tasks,
  checking the day, syncing reminders and asking the Assistant by voice.
- **Calendar** — month grid on desktop, a reflowed agenda list on phones.
- Installable **PWA** with Web Push notifications.

## Stack

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS 4, route-based
  code splitting, a shared design-token system (`frontend/`); `react-markdown`
  renders the Assistant's replies, scoped to that page's own lazy chunk
- **Backend**: AWS SAM — 78 Lambda functions (Node.js 22, arm64, TypeScript,
  esbuild) behind an API Gateway HTTP API (70 routes) plus one Lambda
  Function URL — the Assistant's chat endpoint streams its response, which
  API Gateway's buffered proxy integration can't pass through, so that one
  endpoint runs behind its own Function URL with response streaming instead
  (`backend/`)
- **Database**: DynamoDB — 19 tables, `PAY_PER_REQUEST`, every table
  partitioned by the authenticated user's ID (no GSIs — every access
  pattern is a direct key lookup)
- **Auth**: AWS Cognito User Pool, JWT authorizer, custom React
  sign-up/login UI via Amplify Auth (no Hosted UI); a second app client
  handles OAuth account linking for the optional Alexa skill. The one
  exception to "API Gateway verifies every request's JWT": the Assistant's
  streaming Function URL doesn't support a Cognito authorizer, so that one
  Lambda verifies the token itself via `aws-jwt-verify` before doing
  anything else
- **AI**: Anthropic Claude API (`claude-haiku-4-5`; the Assistant can also
  be switched to Sonnet or Opus in Settings) for structured JSON
  output (journal extraction, insights, task-priority suggestion, meal-plan
  suggestions) and for the Assistant's tool-calling chat loop; AWS Bedrock
  Titan Embeddings for journal semantic search — both stay inside the same
  AWS account rather than adding another vendor
- **Notifications**: Web Push (VAPID) via 6 independently-scheduled Lambdas
- **Hosting**: S3 + CloudFront for both the app frontend and the public demo
  site (`demo-site/`) — two fully independent stacks/distributions
- **Voice**: Browser Web Speech API for input (Journal, Alexa-style quick
  logging, and the Assistant), browser `SpeechSynthesis` for the
  Assistant's spoken replies — both free, zero new dependency
- **PWA**: Web App Manifest, installable, custom `injectManifest` service
  worker; keeps API reads available offline and refuses saves until reconnected
- **Tests**: Vitest — 252 backend and 198 frontend unit tests

## Status

In active use daily by a small number of real users. Deployed to a single
environment (`ap-southeast-2`, stack `lifeos-backend-dev`) — no separate
staging stage yet, a deliberate tradeoff at this scale rather than an
oversight.

### Conventions established along the way

- **Ownership pattern**: every Lambda derives `userId` from the Cognito JWT
  `sub` claim — never from the request body — and every DynamoDB table
  partitions on it, so cross-user access is structurally impossible, not
  just checked.
- **Least-privilege IAM**: each function's policies are scoped to exactly
  the table(s)/parameter(s) it touches.
- **Manual-wins writes**: AI-driven extraction uses a `ConditionExpression`
  (`attribute_not_exists(...) OR #source = :aiSource`) so it can never
  overwrite a manual edit.
- **Don't trust the model with arithmetic**: where AI output feeds a
  calculation (e.g. distance → step count, or the Assistant's falling-behind/
  streak/budget-pace numbers), the model reports the raw fact and the app
  computes the result deterministically in code — Claude only narrates it.
- **Best-effort AI, mandatory core write**: journal entries, task saves,
  etc. always succeed even if the Claude call fails — AI enrichment is
  additive, never load-bearing.
- **Secrets**: the Anthropic API key and Web Push VAPID private key live in
  SSM Parameter Store (`SecureString`), never in `template.yaml` or source.

## Local development

### Backend

```bash
cd backend
npm install
sam build
sam deploy --guided   # first time only; subsequent: sam build && sam deploy
```

Stack config lives in `backend/samconfig.toml` (region `ap-southeast-2`,
stack name `lifeos-backend-dev`). No secrets are stored there.

### Frontend

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173
```

Other scripts: `npm run build` (typecheck + production bundle),
`npm run preview` (serve the production bundle locally), `npm run lint`.

To try the PWA install prompt and real notification permission grant, use
`npm run build && npm run preview` and open the printed URL — some install
UX only fires over a production-style build.

### Demo site

```bash
cd demo-site
npm install
npm run dev            # http://localhost:5174
npm run build          # typecheck + production bundle in dist/

sam build && sam deploy --guided   # hosting stack, first time only
aws s3 sync dist/ s3://<DemoSiteBucketName output>/
aws cloudfront create-invalidation --distribution-id <DemoSiteDistributionId output> --paths '/*'
```

A separate, independent stack (`lifeos-demo-site-dev`) — its own S3 bucket
and CloudFront distribution, no shared resources with the app. See
`demo-site/template.yaml` for details.

## Repo layout

```
LifeOs/
├── backend/            # SAM app: template.yaml, Lambda functions (src/functions/*), shared code (src/common/)
├── frontend/            # Vite + React app
└── demo-site/            # Public demo page (Vite + React + GSAP) + its own SAM template/CloudFront stack
```

import {
  ErrorHandler,
  RequestHandler,
  RequestInterceptor,
  HandlerInput,
  SkillBuilders,
  DefaultApiClient,
  getRequestType,
  getIntentName,
  getSlotValue,
  getSlotValueV2,
} from "ask-sdk-core";
import type { Response } from "ask-sdk-model";
import type { HabitLog, Medication, MedicationLog, RoutineStepLog, RoutineTemplate, Task } from "../../common/types";
import { isMedicationActiveOnDate } from "../../common/medications";
import { today } from "../../common/localTime";
import { offsetMinutesForZone } from "./timezone";
import { welcomeSummary, type WelcomeData } from "./welcome";
import {
  isRoutineScheduledOn,
  matchByName,
  medicationsLeft,
  parseMoodRating,
  routinesLeft,
  sleepData,
} from "./directIntents";
import { EXPENSE_CATEGORIES } from "../../common/expenseCategories";
import { REMINDER_PERMISSION, alreadySet, reminderItems, reminderRequest, type ExistingAlert } from "./reminders";
import {
  escapeTitle,
  listTitles,
  overdueTasks,
  pendingTasks,
  resolveDaySlot,
  scheduleFor,
  spokenDay,
  spokenTime,
  undatedTasks,
} from "./speech";

// Thin adapter only — no DynamoDB access, no duplicated business logic. Every
// intent below just translates voice into a call against the same HTTP API
// every other client (the web app) uses, with the OAuth access token Alexa
// forwards from account linking as the Bearer token. The existing getUserId()
// ownership pattern on the other side needs no changes: it already just
// reads `sub` from whatever verified JWT reaches it.
const API_URL = process.env.HTTP_API_URL as string;

const LINK_ACCOUNT_MESSAGE =
  "Your LifeOs account isn't linked yet. Please open the Alexa app and link your account to continue.";

const HABIT_UNIT_SPOKEN: Record<string, string> = {
  water: "milliliters",
  exercise: "minutes",
  steps: "steps",
};

function getAccessToken(handlerInput: HandlerInput): string | undefined {
  return handlerInput.requestEnvelope.context.System.user.accessToken;
}

// Without the device's zone "today" is UTC, which is the wrong calendar day for an India
// (or Australia) user for several hours every night. Falls back to UTC if the zone can't be read.
async function deviceTimeZone(handlerInput: HandlerInput): Promise<string | undefined> {
  const deviceId = handlerInput.requestEnvelope.context.System.device?.deviceId;
  const ups = handlerInput.serviceClientFactory?.getUpsServiceClient();
  if (!deviceId || !ups) return undefined;
  try {
    return await ups.getSystemTimeZone(deviceId);
  } catch (err) {
    console.warn("Could not read device timezone, using UTC:", err);
    return undefined;
  }
}

async function deviceTimezoneOffset(handlerInput: HandlerInput): Promise<number | undefined> {
  const zone = await deviceTimeZone(handlerInput);
  return zone ? offsetMinutesForZone(zone, new Date()) : undefined;
}

async function callApi<T>(token: string, path: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${method} ${path} failed: ${res.status}${text ? ` ${text}` : ""}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// AMAZON.TIME resolves to "THH:MM" (ISO 8601 partial time) — strip the "T".
function normalizeTime(slotValue: string | undefined): string | undefined {
  if (!slotValue) return undefined;
  return slotValue.startsWith("T") ? slotValue.slice(1) : slotValue;
}

// The app stores water in milliliters, so a spoken liter is converted before it is sent.
export function habitValue(habitType: string, amount: number, unit: string | undefined): number {
  return habitType === "water" && unit === "liter" ? amount * 1000 : amount;
}

const RequestLogInterceptor: RequestInterceptor = {
  process(handlerInput) {
    const { request } = handlerInput.requestEnvelope;
    console.info("alexa request", request.type, request.type === "IntentRequest" ? request.intent.name : "");
  },
};

const STATIC_WELCOME =
  "Welcome to LifeOs. Ask me to log 500 milliliters of water, what's on my schedule today, add a task, or dictate a journal entry. What would you like to do?";

const WELCOME_DEADLINE_MS = 5000;

// Each call is best-effort: a failed or slow part is dropped rather than failing the welcome.
async function loadWelcomeData(token: string, todayStr: string): Promise<WelcomeData> {
  const [tasks, habits, medications, medicationLogs] = await Promise.all([
    callApi<{ tasks: Task[] }>(token, "/tasks", "GET").then((r) => r.tasks).catch(() => []),
    callApi<{ habits: HabitLog[] }>(token, `/habits/${todayStr}`, "GET").then((r) => r.habits).catch(() => []),
    callApi<{ medications: Medication[] }>(token, "/medications", "GET").then((r) => r.medications).catch(() => []),
    callApi<{ logs: MedicationLog[] }>(token, `/medication-logs/${todayStr}`, "GET").then((r) => r.logs).catch(() => []),
  ]);
  return { tasks, habits, medications, medicationLogs };
}

async function personalWelcome(token: string, todayStr: string): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), WELCOME_DEADLINE_MS);
  });
  const summary = loadWelcomeData(token, todayStr).then((data) => welcomeSummary(data, todayStr));
  try {
    return await Promise.race([summary, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

const LaunchRequestHandler: RequestHandler = {
  canHandle(handlerInput) {
    return getRequestType(handlerInput.requestEnvelope) === "LaunchRequest";
  },
  async handle(handlerInput): Promise<Response> {
    const token = getAccessToken(handlerInput);
    let speakOutput = STATIC_WELCOME;
    if (token) {
      try {
        const tz = await deviceTimezoneOffset(handlerInput);
        const summary = await personalWelcome(token, today(tz));
        if (summary) speakOutput = `Welcome to LifeOs. ${summary} What would you like to do?`;
      } catch (err) {
        console.warn("Personal welcome unavailable, using the plain welcome:", err);
      }
    }
    return handlerInput.responseBuilder.speak(speakOutput).reprompt(speakOutput).getResponse();
  },
};

const LogHabitIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return (
      getRequestType(handlerInput.requestEnvelope) === "IntentRequest" &&
      getIntentName(handlerInput.requestEnvelope) === "LogHabitIntent"
    );
  },
  async handle(handlerInput): Promise<Response> {
    const token = getAccessToken(handlerInput);
    if (!token) {
      return handlerInput.responseBuilder.speak(LINK_ACCOUNT_MESSAGE).withLinkAccountCard().getResponse();
    }

    const habitType = getSlotValue(handlerInput.requestEnvelope, "habitType")?.toLowerCase();
    const amountRaw = getSlotValue(handlerInput.requestEnvelope, "amount");
    const amount = amountRaw !== undefined ? Number(amountRaw) : NaN;
    const unit = getSlotValue(handlerInput.requestEnvelope, "unit")?.toLowerCase();

    if (!habitType || !(habitType in HABIT_UNIT_SPOKEN) || !Number.isFinite(amount) || amount < 0) {
      const msg = "Sorry, I didn't catch a valid habit and amount. Try saying, log 500 milliliters of water.";
      return handlerInput.responseBuilder.speak(msg).reprompt(msg).getResponse();
    }

    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      const value = habitValue(habitType, amount, unit);
      await callApi(token, `/habits/${today(tz)}/${habitType}`, "PATCH", { value });
      const spokenUnit = unit === "liter" ? "liter" : HABIT_UNIT_SPOKEN[habitType];
      const speakOutput = `Logged ${amount} ${spokenUnit} of ${habitType}.`;
      return handlerInput.responseBuilder.speak(speakOutput).getResponse();
    } catch (err) {
      console.error("LogHabitIntent failed:", err);
      const msg = "Sorry, I couldn't log that right now. Please try again later.";
      return handlerInput.responseBuilder.speak(msg).getResponse();
    }
  },
};

const DictateJournalIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return isIntent(handlerInput, "DictateJournalIntent");
  },
  async handle(handlerInput): Promise<Response> {
    const link = needsLink(handlerInput);
    if (link) return link;
    const token = getAccessToken(handlerInput) as string;
    const text = getSlotValue(handlerInput.requestEnvelope, "entryText")?.trim();
    if (!text) return speakOrReprompt(handlerInput, "Sorry, I didn't catch what to write. Try saying, tell Clara I went for a run.");
    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      const todayStr = today(tz);
      // Several spoken parts for the same day are added to one entry: the journal allows a single
      // entry per day, so later parts are appended to the existing text rather than rejected.
      const { entries } = await callApi<{ entries: { date: string; text: string }[] }>(
        token,
        `/journal?from=${todayStr}&to=${todayStr}`,
        "GET",
      );
      const existing = entries.find((e) => e.date === todayStr);
      if (existing) {
        const combined = `${existing.text.trim()}\n${text}`;
        await callApi(token, `/journal/${todayStr}`, "PATCH", { text: combined, voiceInput: true });
        return handlerInput.responseBuilder.speak("Added to today's journal.").getResponse();
      }
      await callApi(token, "/journal", "POST", { date: todayStr, text, voiceInput: true });
      return handlerInput.responseBuilder.speak("Got it, I've added that to your journal.").getResponse();
    } catch (err) {
      console.error("DictateJournalIntent failed:", err);
      return handlerInput.responseBuilder.speak("Sorry, I couldn't save that entry right now. Please try again later.").getResponse();
    }
  },
};

const CreateTaskIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return (
      getRequestType(handlerInput.requestEnvelope) === "IntentRequest" &&
      getIntentName(handlerInput.requestEnvelope) === "CreateTaskIntent"
    );
  },
  async handle(handlerInput): Promise<Response> {
    const token = getAccessToken(handlerInput);
    if (!token) {
      return handlerInput.responseBuilder.speak(LINK_ACCOUNT_MESSAGE).withLinkAccountCard().getResponse();
    }

    const title = getSlotValue(handlerInput.requestEnvelope, "title")?.trim();
    if (!title) {
      const msg = "Sorry, I didn't catch what the task should be. Try saying, add a task to renew my license.";
      return handlerInput.responseBuilder.speak(msg).reprompt(msg).getResponse();
    }

    const tz = await deviceTimezoneOffset(handlerInput);
    const todayStr = today(tz);
    const dueTime = normalizeTime(getSlotValue(handlerInput.requestEnvelope, "dueTime"));
    const rawDate = getSlotValue(handlerInput.requestEnvelope, "dueDate");
    let dueDate: string | undefined;
    if (rawDate) {
      const day = resolveDaySlot(rawDate, todayStr);
      if (day.kind === "unsupported") {
        const msg = "Please say a specific day for the task, like tomorrow or 5 November.";
        return handlerInput.responseBuilder.speak(msg).reprompt(msg).getResponse();
      }
      dueDate = day.date;
    } else if (dueTime) {
      dueDate = todayStr;
    }

    try {
      await callApi(token, "/tasks", "POST", {
        title,
        dueDate,
        dueTime,
        suggestPriority: true,
      });
      const when = dueDate ? ` due ${spokenDay(dueDate, todayStr)}${dueTime ? ` at ${spokenTime(dueTime)}` : ""}` : "";
      return handlerInput.responseBuilder.speak(`Added ${escapeTitle(title)}${when}.`).getResponse();
    } catch (err) {
      console.error("CreateTaskIntent failed:", err);
      const msg = "Sorry, I couldn't add that task right now. Please try again later.";
      return handlerInput.responseBuilder.speak(msg).getResponse();
    }
  },
};

const GetScheduleIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return (
      getRequestType(handlerInput.requestEnvelope) === "IntentRequest" &&
      getIntentName(handlerInput.requestEnvelope) === "GetScheduleIntent"
    );
  },
  async handle(handlerInput): Promise<Response> {
    const token = getAccessToken(handlerInput);
    if (!token) {
      return handlerInput.responseBuilder.speak(LINK_ACCOUNT_MESSAGE).withLinkAccountCard().getResponse();
    }

    const tz = await deviceTimezoneOffset(handlerInput);
    const todayStr = today(tz);
    const day = resolveDaySlot(getSlotValue(handlerInput.requestEnvelope, "date"), todayStr);
    if (day.kind === "unsupported") {
      const msg = "Please say a specific day, like tomorrow or 5 November.";
      return handlerInput.responseBuilder.speak(msg).reprompt(msg).getResponse();
    }
    const label = spokenDay(day.date, todayStr);

    try {
      const { tasks } = await callApi<{ tasks: Task[] }>(token, "/tasks", "GET");
      const { due, overdue } = scheduleFor(tasks, day.date, todayStr);
      if (due.length === 0 && overdue.length === 0) {
        return handlerInput.responseBuilder.speak(`Nothing due ${label}.`).getResponse();
      }
      const parts: string[] = [];
      if (due.length > 0) {
        parts.push(`${due.length} task${due.length === 1 ? "" : "s"} ${label}: ${listTitles(due)}.`);
      }
      if (overdue.length > 0) {
        parts.push(`${overdue.length} overdue: ${listTitles(overdue)}.`);
      }
      return handlerInput.responseBuilder.speak(parts.join(" ")).getResponse();
    } catch (err) {
      console.error("GetScheduleIntent failed:", err);
      const msg = "Sorry, I couldn't get your schedule right now. Please try again later.";
      return handlerInput.responseBuilder.speak(msg).getResponse();
    }
  },
};

const GetTasksIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return (
      getRequestType(handlerInput.requestEnvelope) === "IntentRequest" &&
      getIntentName(handlerInput.requestEnvelope) === "GetTasksIntent"
    );
  },
  async handle(handlerInput): Promise<Response> {
    const token = getAccessToken(handlerInput);
    if (!token) {
      return handlerInput.responseBuilder.speak(LINK_ACCOUNT_MESSAGE).withLinkAccountCard().getResponse();
    }

    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      const todayStr = today(tz);
      const { tasks } = await callApi<{ tasks: Task[] }>(token, "/tasks", "GET");
      const pending = pendingTasks(tasks);
      if (pending.length === 0) {
        return handlerInput.responseBuilder.speak("You have no pending tasks. Nice work.").getResponse();
      }
      const dueToday = pending.filter((t) => t.dueDate === todayStr).length;
      const overdue = overdueTasks(tasks, todayStr).length;
      const undated = undatedTasks(tasks).length;
      const parts = [`You have ${pending.length} pending task${pending.length === 1 ? "" : "s"}.`];
      if (dueToday > 0) parts.push(`${dueToday} due today.`);
      if (overdue > 0) parts.push(`${overdue} overdue.`);
      if (undated > 0) parts.push(`${undated} with no date.`);
      return handlerInput.responseBuilder.speak(parts.join(" ")).getResponse();
    } catch (err) {
      console.error("GetTasksIntent failed:", err);
      const msg = "Sorry, I couldn't get your tasks right now. Please try again later.";
      return handlerInput.responseBuilder.speak(msg).getResponse();
    }
  },
};

function needsLink(handlerInput: HandlerInput): Response | undefined {
  return getAccessToken(handlerInput)
    ? undefined
    : handlerInput.responseBuilder.speak(LINK_ACCOUNT_MESSAGE).withLinkAccountCard().getResponse();
}

function isIntent(handlerInput: HandlerInput, name: string): boolean {
  return getRequestType(handlerInput.requestEnvelope) === "IntentRequest" && getIntentName(handlerInput.requestEnvelope) === name;
}

function speakOrReprompt(handlerInput: HandlerInput, msg: string): Response {
  return handlerInput.responseBuilder.speak(msg).reprompt(msg).getResponse();
}

// Custom slot types resolve spoken synonyms ("uber") to a canonical value ("transport").
function resolvedSlot(handlerInput: HandlerInput, name: string): string | undefined {
  const slot = getSlotValueV2(handlerInput.requestEnvelope, name) as
    | { value?: string; resolutions?: { resolutionsPerAuthority?: { values?: { value?: { name?: string } }[] }[] } }
    | undefined;
  const resolved = slot?.resolutions?.resolutionsPerAuthority?.[0]?.values?.[0]?.value?.name;
  return (resolved ?? slot?.value)?.toLowerCase();
}

const MedicationTakenIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return isIntent(handlerInput, "MedicationTakenIntent");
  },
  async handle(handlerInput): Promise<Response> {
    const link = needsLink(handlerInput);
    if (link) return link;
    const token = getAccessToken(handlerInput) as string;
    const spoken = getSlotValue(handlerInput.requestEnvelope, "medicationName");
    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      const todayStr = today(tz);
      const { medications } = await callApi<{ medications: Medication[] }>(token, "/medications", "GET");
      const match = matchByName(medications, spoken, (m) => m.name);
      if (match.kind === "none") return speakOrReprompt(handlerInput, `I couldn't find a medication called ${escapeTitle(spoken ?? "that")}.`);
      if (match.kind === "many") return speakOrReprompt(handlerInput, `More than one medication matches. Which one: ${listTitles(match.items.map((m) => ({ title: m.name })))}?`);
      if (!isMedicationActiveOnDate(match.item, todayStr)) {
        return handlerInput.responseBuilder.speak(`${escapeTitle(match.item.name)} isn't scheduled for today.`).getResponse();
      }
      await callApi(token, `/medication-logs/${todayStr}/${match.item.medicationId}`, "PATCH", { status: "taken" });
      return handlerInput.responseBuilder.speak(`Marked ${escapeTitle(match.item.name)} as taken.`).getResponse();
    } catch (err) {
      console.error("MedicationTakenIntent failed:", err);
      return handlerInput.responseBuilder.speak("Sorry, I couldn't log that medication right now.").getResponse();
    }
  },
};

const RoutineDoneIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return isIntent(handlerInput, "RoutineDoneIntent");
  },
  async handle(handlerInput): Promise<Response> {
    const link = needsLink(handlerInput);
    if (link) return link;
    const token = getAccessToken(handlerInput) as string;
    const spoken = getSlotValue(handlerInput.requestEnvelope, "routineName");
    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      const todayStr = today(tz);
      const { routines } = await callApi<{ routines: RoutineTemplate[] }>(token, "/routines", "GET");
      const match = matchByName(routines, spoken, (r) => r.name);
      if (match.kind === "none") return speakOrReprompt(handlerInput, `I couldn't find a routine called ${escapeTitle(spoken ?? "that")}.`);
      if (match.kind === "many") return speakOrReprompt(handlerInput, "More than one routine matches. Please say its full name.");
      const routine = match.item;
      if (!isRoutineScheduledOn(routine, todayStr)) {
        return handlerInput.responseBuilder.speak(`${escapeTitle(routine.name)} isn't scheduled for today.`).getResponse();
      }
      await Promise.all(
        routine.steps.map((_, stepIndex) =>
          callApi(token, `/routine-logs/${todayStr}/${routine.routineId}/${stepIndex}`, "PATCH", { status: "done" }),
        ),
      );
      return handlerInput.responseBuilder.speak(`Marked ${escapeTitle(routine.name)} as done for today.`).getResponse();
    } catch (err) {
      console.error("RoutineDoneIntent failed:", err);
      return handlerInput.responseBuilder.speak("Sorry, I couldn't update that routine right now.").getResponse();
    }
  },
};

const LogExpenseIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return isIntent(handlerInput, "LogExpenseIntent");
  },
  async handle(handlerInput): Promise<Response> {
    const link = needsLink(handlerInput);
    if (link) return link;
    const token = getAccessToken(handlerInput) as string;
    const amount = Number(getSlotValue(handlerInput.requestEnvelope, "amount"));
    const category = resolvedSlot(handlerInput, "category");
    if (!Number.isFinite(amount) || amount <= 0 || !category || !EXPENSE_CATEGORIES.includes(category as never)) {
      return speakOrReprompt(handlerInput, "Sorry, I didn't catch the amount or the category. Try: ask Clara to add 250 for groceries.");
    }
    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      await callApi(token, "/expenses", "POST", { category, amount, date: today(tz) });
      return handlerInput.responseBuilder.speak(`Added an expense of ${amount} for ${category}.`).getResponse();
    } catch (err) {
      console.error("LogExpenseIntent failed:", err);
      return handlerInput.responseBuilder.speak("Sorry, I couldn't save that expense right now.").getResponse();
    }
  },
};

const LogSleepIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return isIntent(handlerInput, "LogSleepIntent");
  },
  async handle(handlerInput): Promise<Response> {
    const link = needsLink(handlerInput);
    if (link) return link;
    const token = getAccessToken(handlerInput) as string;
    const data = sleepData({
      bedTime: normalizeTime(getSlotValue(handlerInput.requestEnvelope, "bedTime")),
      wakeTime: normalizeTime(getSlotValue(handlerInput.requestEnvelope, "wakeTime")),
    });
    if (!data) return speakOrReprompt(handlerInput, "Sorry, I didn't catch a time. Try: ask Clara I woke up at 7.");
    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      await callApi(token, "/logs", "POST", { logType: "sleep", date: today(tz), data });
      return handlerInput.responseBuilder.speak("Logged your sleep.").getResponse();
    } catch (err) {
      console.error("LogSleepIntent failed:", err);
      return handlerInput.responseBuilder.speak("Sorry, I couldn't save your sleep right now.").getResponse();
    }
  },
};

const LogMoodIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return isIntent(handlerInput, "LogMoodIntent");
  },
  async handle(handlerInput): Promise<Response> {
    const link = needsLink(handlerInput);
    if (link) return link;
    const token = getAccessToken(handlerInput) as string;
    const rating = parseMoodRating(getSlotValue(handlerInput.requestEnvelope, "rating"));
    if (rating === undefined) return speakOrReprompt(handlerInput, "Please give your mood as a number from 1 to 5.");
    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      await callApi(token, "/logs", "POST", { logType: "mood", date: today(tz), data: { rating } });
      return handlerInput.responseBuilder.speak(`Logged your mood as ${rating} out of 5.`).getResponse();
    } catch (err) {
      console.error("LogMoodIntent failed:", err);
      return handlerInput.responseBuilder.speak("Sorry, I couldn't save your mood right now.").getResponse();
    }
  },
};

const MealsTodayIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return isIntent(handlerInput, "MealsTodayIntent");
  },
  async handle(handlerInput): Promise<Response> {
    const link = needsLink(handlerInput);
    if (link) return link;
    const token = getAccessToken(handlerInput) as string;
    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      const todayStr = today(tz);
      const { slots } = await callApi<{ slots: { mealType: string; text: string }[] }>(
        token,
        `/meal-plan?from=${todayStr}&to=${todayStr}`,
        "GET",
      );
      if (slots.length === 0) return handlerInput.responseBuilder.speak("No meals are planned for today.").getResponse();
      const spoken = slots.map((slot) => `${slot.mealType}: ${escapeTitle(slot.text)}`).join(". ");
      return handlerInput.responseBuilder.speak(`Today's meals. ${spoken}.`).getResponse();
    } catch (err) {
      console.error("MealsTodayIntent failed:", err);
      return handlerInput.responseBuilder.speak("Sorry, I couldn't get today's meals right now.").getResponse();
    }
  },
};

const MedicationsLeftIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return isIntent(handlerInput, "MedicationsLeftIntent");
  },
  async handle(handlerInput): Promise<Response> {
    const link = needsLink(handlerInput);
    if (link) return link;
    const token = getAccessToken(handlerInput) as string;
    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      const todayStr = today(tz);
      const [{ medications }, { logs }] = await Promise.all([
        callApi<{ medications: Medication[] }>(token, "/medications", "GET"),
        callApi<{ logs: MedicationLog[] }>(token, `/medication-logs/${todayStr}`, "GET"),
      ]);
      const left = medicationsLeft(medications, logs, todayStr);
      if (left.length === 0) return handlerInput.responseBuilder.speak("All your medications are done for today.").getResponse();
      return handlerInput.responseBuilder
        .speak(`${left.length} left today: ${listTitles(left.map((m) => ({ title: m.name })))}.`)
        .getResponse();
    } catch (err) {
      console.error("MedicationsLeftIntent failed:", err);
      return handlerInput.responseBuilder.speak("Sorry, I couldn't check your medications right now.").getResponse();
    }
  },
};

const RoutinesLeftIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return isIntent(handlerInput, "RoutinesLeftIntent");
  },
  async handle(handlerInput): Promise<Response> {
    const link = needsLink(handlerInput);
    if (link) return link;
    const token = getAccessToken(handlerInput) as string;
    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      const todayStr = today(tz);
      const [{ routines }, { logs }] = await Promise.all([
        callApi<{ routines: RoutineTemplate[] }>(token, "/routines", "GET"),
        callApi<{ logs: RoutineStepLog[] }>(token, `/routine-logs/${todayStr}`, "GET"),
      ]);
      const left = routinesLeft(routines, logs, todayStr);
      if (left.length === 0) return handlerInput.responseBuilder.speak("All your routines are done for today.").getResponse();
      return handlerInput.responseBuilder
        .speak(`${left.length} routine${left.length === 1 ? "" : "s"} left today: ${listTitles(left.map((r) => ({ title: r.name })))}.`)
        .getResponse();
    } catch (err) {
      console.error("RoutinesLeftIntent failed:", err);
      return handlerInput.responseBuilder.speak("Sorry, I couldn't check your routines right now.").getResponse();
    }
  },
};

const ASSISTANT_URL = process.env.ASSISTANT_URL as string;
export const ASSISTANT_DEADLINE_MS = 6500;

// Reads the assistant's NDJSON stream and returns the text it produced. If the deadline passes,
// returns whatever arrived so far; the assistant keeps running server-side, so a write it started
// may still complete, and the reply says so.
export async function askAssistant(token: string, text: string, tz: number | undefined): Promise<{ reply: string; timedOut: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ASSISTANT_DEADLINE_MS);
  let reply = "";
  let timedOut = false;
  try {
    const res = await fetch(ASSISTANT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: text, mode: "voice", timezoneOffsetMinutes: tz }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) throw new Error(`assistant responded ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffered = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      let newline = buffered.indexOf("\n");
      while (newline !== -1) {
        const line = buffered.slice(0, newline).trim();
        buffered = buffered.slice(newline + 1);
        newline = buffered.indexOf("\n");
        if (!line) continue;
        const event = JSON.parse(line) as { type: string; delta?: string; message?: string };
        if (event.type === "text" && event.delta) reply += event.delta;
        if (event.type === "error") throw new Error(event.message ?? "assistant error");
      }
    }
  } catch (err) {
    if (controller.signal.aborted) {
      timedOut = true;
    } else {
      throw err;
    }
  } finally {
    clearTimeout(timer);
  }
  return { reply: reply.trim(), timedOut };
}

const AskLifeOsIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return isIntent(handlerInput, "AskLifeOsIntent");
  },
  async handle(handlerInput): Promise<Response> {
    const link = needsLink(handlerInput);
    if (link) return link;
    const token = getAccessToken(handlerInput) as string;
    const query = getSlotValue(handlerInput.requestEnvelope, "query")?.trim();
    if (!query) return speakOrReprompt(handlerInput, "What would you like to ask LifeOs?");
    try {
      const tz = await deviceTimezoneOffset(handlerInput);
      const { reply, timedOut } = await askAssistant(token, query, tz);
      const spoken = reply || "I didn't get an answer. Try again in a moment.";
      const tail = timedOut ? " That took too long, so I may not have finished. Check the app to be sure." : "";
      const followUp = " Anything else?";
      const speech = `${escapeTitle(spoken)}${tail}${followUp}`;
      return handlerInput.responseBuilder.speak(speech).reprompt("Anything else?").getResponse();
    } catch (err) {
      console.error("AskLifeOsIntent failed:", err);
      return handlerInput.responseBuilder.speak("Sorry, I couldn't reach LifeOs right now. Please try again.").getResponse();
    }
  },
};

async function alexaApi<T>(endpoint: string, token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${endpoint}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`${method} ${path} failed: ${res.status}`);
  return (await res.json()) as T;
}

const SyncRemindersIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return isIntent(handlerInput, "SyncRemindersIntent");
  },
  async handle(handlerInput): Promise<Response> {
    const link = needsLink(handlerInput);
    if (link) return link;
    const token = getAccessToken(handlerInput) as string;
    const system = handlerInput.requestEnvelope.context.System;
    const apiToken = system.apiAccessToken;
    const apiEndpoint = system.apiEndpoint;
    if (!apiToken || !apiEndpoint) {
      return handlerInput.responseBuilder
        .speak("To set reminders, allow LifeOs reminders when Alexa asks.")
        .withAskForPermissionsConsentCard([REMINDER_PERMISSION])
        .getResponse();
    }
    const zone = await deviceTimeZone(handlerInput);
    if (!zone) return handlerInput.responseBuilder.speak("I couldn't read your time zone, so I can't set reminders.").getResponse();
    try {
      const offset = offsetMinutesForZone(zone, new Date());
      const todayStr = today(offset);
      const nowLocal = new Date(Date.now() - offset * 60000).toISOString().slice(0, 16);
      const [{ tasks }, { medications }, { logs: medicationLogs }, { routines }, { logs: routineLogs }] = await Promise.all([
        callApi<{ tasks: Task[] }>(token, "/tasks", "GET"),
        callApi<{ medications: Medication[] }>(token, "/medications", "GET"),
        callApi<{ logs: MedicationLog[] }>(token, `/medication-logs/${todayStr}`, "GET"),
        callApi<{ routines: RoutineTemplate[] }>(token, "/routines", "GET"),
        callApi<{ logs: RoutineStepLog[] }>(token, `/routine-logs/${todayStr}`, "GET"),
      ]);
      const items = reminderItems({ tasks, medications, medicationLogs, routines, routineLogs }, todayStr, nowLocal);
      if (items.length === 0) return handlerInput.responseBuilder.speak("There are no more reminders to set for today.").getResponse();
      let listed: { alerts?: ExistingAlert[] };
      try {
        listed = await alexaApi<{ alerts?: ExistingAlert[] }>(apiEndpoint, apiToken, "GET", "/v1/alerts/reminders");
      } catch (err) {
        if (err instanceof Error && err.message.includes(" 401")) {
          return handlerInput.responseBuilder
            .speak("To set reminders, allow LifeOs reminders in the Alexa app, then ask me again.")
            .withAskForPermissionsConsentCard([REMINDER_PERMISSION])
            .getResponse();
        }
        throw err;
      }
      const existing = listed.alerts ?? [];
      const requestTime = new Date().toISOString().slice(0, 19);
      let created = 0;
      for (const item of items) {
        if (alreadySet(item, existing)) continue;
        await alexaApi(apiEndpoint, apiToken, "POST", "/v1/alerts/reminders", reminderRequest(item, zone, handlerInput.requestEnvelope.request.locale ?? "en-IN", requestTime));
        created += 1;
      }
      const speech = created === 0 ? "Your reminders for today are already set." : `Set ${created} reminder${created === 1 ? "" : "s"} for today.`;
      return handlerInput.responseBuilder.speak(speech).getResponse();
    } catch (err) {
      console.error("SyncRemindersIntent failed:", err);
      return handlerInput.responseBuilder.speak("Sorry, I couldn't set your reminders right now.").getResponse();
    }
  },
};

const HelpIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return (
      getRequestType(handlerInput.requestEnvelope) === "IntentRequest" &&
      getIntentName(handlerInput.requestEnvelope) === "AMAZON.HelpIntent"
    );
  },
  handle(handlerInput): Response {
    const speakOutput =
      "Ask me, for example: ask Clara to log 500 milliliters of water, ask Clara what's on my schedule today, ask Clara to add a task, or tell Clara I went for a run.";
    return handlerInput.responseBuilder.speak(speakOutput).reprompt(speakOutput).getResponse();
  },
};

const FallbackIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    return (
      getRequestType(handlerInput.requestEnvelope) === "IntentRequest" &&
      getIntentName(handlerInput.requestEnvelope) === "AMAZON.FallbackIntent"
    );
  },
  handle(handlerInput): Response {
    const msg = "Sorry, I didn't get that. Try: ask Clara to log 500 milliliters of water, ask Clara what's on my schedule, or ask Clara to add a task.";
    return handlerInput.responseBuilder.speak(msg).reprompt(msg).getResponse();
  },
};

const CancelAndStopIntentHandler: RequestHandler = {
  canHandle(handlerInput) {
    const requestType = getRequestType(handlerInput.requestEnvelope);
    const intentName = requestType === "IntentRequest" ? getIntentName(handlerInput.requestEnvelope) : "";
    return requestType === "IntentRequest" && (intentName === "AMAZON.CancelIntent" || intentName === "AMAZON.StopIntent");
  },
  handle(handlerInput): Response {
    return handlerInput.responseBuilder.speak("Goodbye.").getResponse();
  },
};

const SessionEndedRequestHandler: RequestHandler = {
  canHandle(handlerInput) {
    return getRequestType(handlerInput.requestEnvelope) === "SessionEndedRequest";
  },
  handle(handlerInput): Response {
    return handlerInput.responseBuilder.getResponse();
  },
};

const CustomErrorHandler: ErrorHandler = {
  canHandle(): boolean {
    return true;
  },
  handle(handlerInput, error): Response {
    const { request } = handlerInput.requestEnvelope;
    console.error("Unhandled error in alexaSkillHandler:", error, "request:", request.type, request.type === "IntentRequest" ? request.intent.name : "");
    return handlerInput.responseBuilder
      .speak("Sorry, something went wrong. Please try again.")
      .reprompt("Please try again.")
      .getResponse();
  },
};

export const handler = SkillBuilders.custom()
  .withApiClient(new DefaultApiClient())
  .addRequestInterceptors(RequestLogInterceptor)
  .addRequestHandlers(
    LaunchRequestHandler,
    LogHabitIntentHandler,
    DictateJournalIntentHandler,
    CreateTaskIntentHandler,
    GetScheduleIntentHandler,
    GetTasksIntentHandler,
    HelpIntentHandler,
    MedicationTakenIntentHandler,
    RoutineDoneIntentHandler,
    LogExpenseIntentHandler,
    LogSleepIntentHandler,
    LogMoodIntentHandler,
    MealsTodayIntentHandler,
    MedicationsLeftIntentHandler,
    RoutinesLeftIntentHandler,
    AskLifeOsIntentHandler,
    SyncRemindersIntentHandler,
    FallbackIntentHandler,
    CancelAndStopIntentHandler,
    SessionEndedRequestHandler,
  )
  .addErrorHandlers(CustomErrorHandler)
  .lambda();

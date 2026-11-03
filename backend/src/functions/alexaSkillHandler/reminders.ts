import { isMedicationActiveOnDate } from "../../common/medications";
import type { Medication, MedicationLog, RoutineStepLog, RoutineTemplate, Task } from "../../common/types";
import { medicationsLeft, routinesLeft } from "./directIntents";
import { isPending } from "./speech";

export const REMINDER_PERMISSION = "alexa::alerts:reminders:skill:readwrite";

export interface ReminderSource {
  tasks: Task[];
  medications: Medication[];
  medicationLogs: MedicationLog[];
  routines: RoutineTemplate[];
  routineLogs: RoutineStepLog[];
}

export interface ReminderItem {
  date: string; // YYYY-MM-DD, local to the user
  time: string; // HH:MM, local to the user
  text: string;
}

// `nowLocal` is "YYYY-MM-DDTHH:MM" in the user's zone. Only future times today are returned, so
// a sync late in the day does not create reminders for times that have already passed.
export function reminderItems(source: ReminderSource, today: string, nowLocal: string): ReminderItem[] {
  const nowMinute = nowLocal.slice(0, 16);
  const items: ReminderItem[] = [];
  const add = (time: string | undefined, text: string) => {
    if (!time || !/^\d{2}:\d{2}$/.test(time)) return;
    if (`${today}T${time}` <= nowMinute) return;
    items.push({ date: today, time, text });
  };

  for (const task of source.tasks) {
    if (!isPending(task) || task.dueDate !== today) continue;
    add(task.dueTime, `Task: ${task.title}`);
  }
  const medsLeft = medicationsLeft(source.medications, source.medicationLogs, today);
  for (const med of medsLeft) add(med.timeOfDay, `Take ${med.name}`);
  for (const routine of routinesLeft(source.routines, source.routineLogs, today)) {
    add(routine.timeOfDay, `Time for ${routine.name}`);
  }

  return items.sort((a, b) => a.time.localeCompare(b.time));
}

export interface ReminderRequest {
  requestTime: string;
  trigger: { type: "SCHEDULED_ABSOLUTE"; scheduledTime: string; timeZoneId: string };
  alertInfo: { spokenInfo: { content: { locale: string; text: string }[] } };
  pushNotification: { status: "ENABLED" };
}

export function reminderRequest(item: ReminderItem, zone: string, locale: string, requestTime: string): ReminderRequest {
  return {
    requestTime,
    trigger: { type: "SCHEDULED_ABSOLUTE", scheduledTime: `${item.date}T${item.time}:00`, timeZoneId: zone },
    alertInfo: { spokenInfo: { content: [{ locale, text: item.text }] } },
    pushNotification: { status: "ENABLED" },
  };
}

// Reminders created earlier for the same day and text, read back from Alexa, so repeated syncs
// do not stack duplicates. The trigger is compared only when Alexa reports it.
export interface ExistingAlert {
  status?: string;
  trigger?: { scheduledTime?: string };
  alertInfo?: { spokenInfo?: { content?: { text?: string }[] } };
}

export function alreadySet(item: ReminderItem, existing: ExistingAlert[]): boolean {
  return existing.some((alert) => {
    if (alert.status && alert.status !== "ON") return false;
    const text = alert.alertInfo?.spokenInfo?.content?.[0]?.text;
    if (text !== item.text) return false;
    const scheduled = alert.trigger?.scheduledTime;
    return scheduled === undefined || scheduled.startsWith(`${item.date}T${item.time}`);
  });
}

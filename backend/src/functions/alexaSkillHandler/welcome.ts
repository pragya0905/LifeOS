import { isMedicationActiveOnDate } from "../../common/medications";
import type { HabitLog, Medication, MedicationLog, Task } from "../../common/types";
import { escapeTitle, overdueTasks, pendingTasks } from "./speech";

export interface WelcomeData {
  tasks: Task[];
  habits: HabitLog[];
  medications: Medication[];
  medicationLogs: MedicationLog[];
}

function loggedTotal(habits: HabitLog[], habitType: string): number {
  return habits.filter((h) => h.habitType === habitType).reduce((sum, h) => sum + (h.value ?? 0), 0);
}

// Two or three short sentences about today. Returns undefined when there is nothing to report,
// so the caller can fall back to the plain welcome.
export function welcomeSummary(data: WelcomeData, today: string): string | undefined {
  const parts: string[] = [];

  const dueToday = pendingTasks(data.tasks).filter((t) => t.dueDate === today).length;
  const overdue = overdueTasks(data.tasks, today).length;
  if (dueToday > 0 || overdue > 0) {
    const bits = [];
    if (dueToday > 0) bits.push(`${dueToday} due today`);
    if (overdue > 0) bits.push(`${overdue} overdue`);
    parts.push(`You have ${bits.join(" and ")}.`);
  }

  const water = loggedTotal(data.habits, "water");
  if (water > 0) parts.push(`You've logged ${water} milliliters of water today.`);

  const handled = new Set(data.medicationLogs.map((log) => log.medicationId));
  const medsLeft = data.medications.filter((m) => isMedicationActiveOnDate(m, today) && !handled.has(m.medicationId));
  if (medsLeft.length > 0) {
    const names = medsLeft.map((m) => escapeTitle(m.name)).join(", ");
    parts.push(`${medsLeft.length} medication${medsLeft.length === 1 ? "" : "s"} left today: ${names}.`);
  }

  return parts.length > 0 ? parts.join(" ") : undefined;
}

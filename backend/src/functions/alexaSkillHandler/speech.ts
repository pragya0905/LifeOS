import type { Task } from "../../common/types";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type DaySlot = { kind: "day"; date: string } | { kind: "unsupported" };

// Alexa's AMAZON.DATE can resolve to a week, month or season ("2026-W46", "2026-11") for
// vague phrases. Those cannot be a single due date, so the caller asks for a specific day
// instead of silently using today.
export function resolveDaySlot(slotValue: string | undefined, today: string): DaySlot {
  if (!slotValue) return { kind: "day", date: today };
  return ISO_DATE_RE.test(slotValue) ? { kind: "day", date: slotValue } : { kind: "unsupported" };
}

export function isPending(task: Task): boolean {
  return task.status !== "done" && task.blockType !== "protected";
}

export function pendingTasks(tasks: Task[]): Task[] {
  return tasks.filter(isPending);
}

export function overdueTasks(tasks: Task[], today: string): Task[] {
  return pendingTasks(tasks).filter((t) => t.dueDate !== undefined && t.dueDate < today);
}

export function undatedTasks(tasks: Task[]): Task[] {
  return pendingTasks(tasks).filter((t) => t.dueDate === undefined);
}

// Pending tasks due on the given day. For today, overdue tasks are included too, because
// they still need doing today and "nothing due today" is misleading while they exist.
export function scheduleFor(tasks: Task[], date: string, today: string): { due: Task[]; overdue: Task[] } {
  const due = pendingTasks(tasks).filter((t) => t.dueDate === date);
  const overdue = date === today ? overdueTasks(tasks, today) : [];
  return { due, overdue };
}

export function spokenDay(date: string, today: string): string {
  if (date === today) return "today";
  const label = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  return `on ${label}`;
}

const SSML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

// Titles are user text spoken through SSML. An unescaped "&" or "<" makes Alexa reject the
// whole response, so every title is escaped before it goes into a speech string.
export function escapeTitle(title: string): string {
  return title.replace(/[&<>"']/g, (ch) => SSML_ESCAPES[ch]);
}

export function listTitles(items: { title: string }[], limit = 5): string {
  const names = items.slice(0, limit).map((t) => escapeTitle(t.title)).join(", ");
  const more = items.length > limit ? `, and ${items.length - limit} more` : "";
  return `${names}${more}`;
}

// "17:30" -> "5:30 PM", so Alexa does not read the 24-hour form as digits.
export function spokenTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${hour12} ${suffix}` : `${hour12}:${String(m).padStart(2, "0")} ${suffix}`;
}

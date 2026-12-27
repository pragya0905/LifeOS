// The sample day, and the scheduling questions the page asks about it. The answers come from
// the app's own timeline code, so this page and the app cannot disagree.
import { bestFitGap, findClashes, findFreeGaps, type TimelineBlock } from "../../frontend/src/lib/timeline";

const at = (h: number, m = 0) => h * 60 + m;
const block = (id: string, kind: TimelineBlock["kind"], title: string, startMin: number, minutes: number, status?: string): TimelineBlock => ({ id, kind, title, startMin, endMin: startMin + minutes, lane: 0, status });

export const DAY: TimelineBlock[] = [
  block("sleep-am", "sleep", "Sleep", 0, at(6, 20)),
  block("workout", "workout", "Workout", at(6, 35), 30),
  block("morning", "routine", "Morning routine", at(7, 15), 40, "Done"),
  block("breakfast", "meal", "Eggs and toast", at(8), 30),
  block("skin", "routine", "Morning skincare", at(8, 45), 15, "Done"),
  block("vitd", "med", "Vitamin D", at(9), 15, "Taken"),
  block("deep", "task", "Deep work", at(9, 45), 90),
  block("lunch", "meal", "Dal, rice and salad", at(13), 30),
  block("iron", "med", "Iron", at(13, 15), 15, "Taken"),
  block("report", "task", "Quarterly report draft", at(15), 120),
  block("walk", "workout", "Evening walk", at(18, 15), 45),
  block("dinner", "meal", "Khichdi", at(19), 30),
  block("mum", "call", "Call with Mum", at(19, 15), 20),
  block("read", "task", "Read chapter 6", at(20, 15), 45),
  block("magnesium", "med", "Magnesium", at(21, 15), 15),
  block("night", "routine", "Night routine", at(21, 45), 30),
  block("sleep-pm", "sleep", "Sleep", at(23), 60),
];

export const NOW = at(14, 5);
export const TASK = { title: "Renew passport", minutes: 60, startMin: at(15, 30) };
export const LAST_START = at(24) - TASK.minutes;

export const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export function clashesAt(startMin: number): TimelineBlock[] {
  const others = DAY.map((b) => ({ id: b.id, name: b.title, timeOfDay: hm(b.startMin), estimatedMinutes: b.endMin - b.startMin }));
  const ids = new Set(findClashes({ id: "passport", name: TASK.title, timeOfDay: hm(startMin), estimatedMinutes: TASK.minutes }, others).map((c) => c.id));
  return DAY.filter((b) => ids.has(b.id));
}

export const FREE = findFreeGaps(DAY);

// Only time still ahead of us counts as free.
export function suggestedStart(): number {
  const ahead = FREE.map((g) => ({ startMin: Math.max(g.startMin, NOW), endMin: g.endMin }));
  return bestFitGap(ahead, TASK.minutes)?.startMin ?? TASK.startMin;
}

// Short blocks are drawn wider than they last, so the times have to say when they end.
export const timesOf = (b: TimelineBlock) => (b.endMin >= at(24) ? hm(b.startMin) : `${hm(b.startMin)}–${hm(b.endMin)}`);

export const listNames = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

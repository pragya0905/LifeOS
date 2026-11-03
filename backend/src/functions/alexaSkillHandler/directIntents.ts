import { isMedicationActiveOnDate } from "../../common/medications";
import type { Medication, MedicationLog, RoutineStepLog, RoutineTemplate } from "../../common/types";

export type NameMatch<T> = { kind: "one"; item: T } | { kind: "none" } | { kind: "many"; items: T[] };

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Spoken names are rarely exact. An exact match wins; otherwise a name that contains the
// spoken words (or is contained by them) is used, but only when it is unambiguous.
export function matchByName<T>(items: T[], spoken: string | undefined, nameOf: (item: T) => string): NameMatch<T> {
  const wanted = normalizeName(spoken ?? "");
  if (!wanted) return { kind: "none" };
  const names = items.map((item) => ({ item, name: normalizeName(nameOf(item)) }));
  const exact = names.filter((n) => n.name === wanted);
  const candidates = exact.length > 0 ? exact : names.filter((n) => n.name.includes(wanted) || wanted.includes(n.name));
  const usable = candidates.filter((n) => n.name.length > 0);
  if (usable.length === 0) return { kind: "none" };
  if (usable.length === 1) return { kind: "one", item: usable[0].item };
  return { kind: "many", items: usable.map((n) => n.item) };
}

export function parseMoodRating(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : undefined;
}

export function sleepData(input: { bedTime?: string; wakeTime?: string }): { bedTime?: string; wakeTime?: string } | undefined {
  const data: { bedTime?: string; wakeTime?: string } = {};
  if (input.bedTime) data.bedTime = input.bedTime;
  if (input.wakeTime) data.wakeTime = input.wakeTime;
  return Object.keys(data).length > 0 ? data : undefined;
}

export function medicationsLeft(meds: Medication[], logs: MedicationLog[], today: string): Medication[] {
  const handled = new Set(logs.map((log) => log.medicationId));
  return meds.filter((m) => isMedicationActiveOnDate(m, today) && !handled.has(m.medicationId));
}

export function isRoutineScheduledOn(routine: Pick<RoutineTemplate, "daysOfWeek">, date: string): boolean {
  if (!routine.daysOfWeek || routine.daysOfWeek.length === 0) return true;
  return routine.daysOfWeek.includes(new Date(`${date}T00:00:00Z`).getUTCDay());
}

// A routine is still open today if any step has no done/skipped/not_applicable log for today.
export function routinesLeft(routines: RoutineTemplate[], logs: RoutineStepLog[], today: string): RoutineTemplate[] {
  return routines.filter((routine) => {
    if (!isRoutineScheduledOn(routine, today)) return false;
    const closed = new Set(
      logs.filter((log) => log.routineId === routine.routineId).map((log) => log.stepIndex),
    );
    return routine.steps.some((_, index) => !closed.has(index));
  });
}

import { describe, expect, it } from "vitest";
import type { HabitLog, Medication, MedicationLog, Task } from "../../common/types";
import { welcomeSummary } from "./welcome";

const TODAY = "2026-11-04";
const task = (over: Partial<Task>): Task => ({ title: "t", status: "todo", taskId: "x", ...over } as Task);
const habit = (habitType: string, value: number) => ({ habitType, value, date: TODAY }) as unknown as HabitLog;
const med = (over: Partial<Medication>): Medication =>
  ({ medicationId: "m1", name: "Vitamin D", startDate: "2026-11-01", durationDays: 30, ...over }) as Medication;
const log = (medicationId: string) => ({ medicationId, date: TODAY, status: "taken" }) as unknown as MedicationLog;

const empty = { tasks: [], habits: [], medications: [], medicationLogs: [] };

describe("welcomeSummary", () => {
  it("returns nothing when there is nothing to report", () => {
    expect(welcomeSummary(empty, TODAY)).toBeUndefined();
  });

  it("reports tasks due today and overdue", () => {
    const tasks = [task({ dueDate: TODAY }), task({ dueDate: "2026-11-01" }), task({ dueDate: "2026-11-01", status: "done" })];
    expect(welcomeSummary({ ...empty, tasks }, TODAY)).toBe("You have 1 due today and 1 overdue.");
  });

  it("reports water logged today", () => {
    expect(welcomeSummary({ ...empty, habits: [habit("water", 750)] }, TODAY)).toBe(
      "You've logged 750 milliliters of water today.",
    );
  });

  it("lists medications still to take, but not ones already logged", () => {
    const medications = [med({ medicationId: "a", name: "Vitamin D" }), med({ medicationId: "b", name: "Iron" })];
    expect(welcomeSummary({ ...empty, medications, medicationLogs: [log("a")] }, TODAY)).toBe(
      "1 medication left today: Iron.",
    );
  });

  it("skips medications that are not active today", () => {
    const medications = [med({ startDate: "2026-12-01" })];
    expect(welcomeSummary({ ...empty, medications }, TODAY)).toBeUndefined();
  });

  it("escapes medication names for speech", () => {
    const medications = [med({ name: "A & D" })];
    expect(welcomeSummary({ ...empty, medications }, TODAY)).toBe("1 medication left today: A &amp; D.");
  });
});

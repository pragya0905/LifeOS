import { describe, expect, it } from "vitest";
import type { Medication, MedicationLog, RoutineStepLog, RoutineTemplate } from "../../common/types";
import { isRoutineScheduledOn, matchByName, medicationsLeft, parseMoodRating, routinesLeft, sleepData } from "./directIntents";

const TODAY = "2026-11-04";
const names = (items: { name: string }[]) => items;

describe("matchByName", () => {
  const meds = names([{ name: "Vitamin D" }, { name: "Vitamin C" }, { name: "Iron" }]);
  it("prefers an exact match ignoring case and punctuation", () => {
    const m = matchByName(meds, "vitamin d.", (x) => x.name);
    expect(m).toEqual({ kind: "one", item: { name: "Vitamin D" } });
  });
  it("matches a partial name when only one fits", () => {
    expect(matchByName(meds, "iron", (x) => x.name)).toEqual({ kind: "one", item: { name: "Iron" } });
  });
  it("reports ambiguity instead of guessing", () => {
    const m = matchByName(meds, "vitamin", (x) => x.name);
    expect(m.kind).toBe("many");
  });
  it("reports none for unknown or empty input", () => {
    expect(matchByName(meds, "aspirin", (x) => x.name)).toEqual({ kind: "none" });
    expect(matchByName(meds, undefined, (x) => x.name)).toEqual({ kind: "none" });
  });
});

describe("parseMoodRating", () => {
  it("accepts whole numbers 1 to 5 only", () => {
    expect(parseMoodRating("3")).toBe(3);
    expect(parseMoodRating("0")).toBeUndefined();
    expect(parseMoodRating("6")).toBeUndefined();
    expect(parseMoodRating("2.5")).toBeUndefined();
    expect(parseMoodRating(undefined)).toBeUndefined();
  });
});

describe("sleepData", () => {
  it("keeps only the times that were given", () => {
    expect(sleepData({ wakeTime: "07:00" })).toEqual({ wakeTime: "07:00" });
    expect(sleepData({})).toBeUndefined();
  });
});

describe("medicationsLeft", () => {
  const meds = [
    { medicationId: "a", name: "A", startDate: "2026-11-01", durationDays: 30 },
    { medicationId: "b", name: "B", startDate: "2026-12-01", durationDays: 30 },
  ] as Medication[];
  it("leaves out medications already logged and not active today", () => {
    const logs = [{ medicationId: "x" }] as MedicationLog[];
    expect(medicationsLeft(meds, logs, TODAY).map((m) => m.name)).toEqual(["A"]);
    expect(medicationsLeft(meds, [{ medicationId: "a" }] as MedicationLog[], TODAY)).toEqual([]);
  });
});

describe("routines", () => {
  it("treats no daysOfWeek as every day and respects a weekday list", () => {
    expect(isRoutineScheduledOn({}, TODAY)).toBe(true);
    // 2026-11-04 is a Wednesday (getUTCDay 3)
    expect(isRoutineScheduledOn({ daysOfWeek: [3] }, TODAY)).toBe(true);
    expect(isRoutineScheduledOn({ daysOfWeek: [1] }, TODAY)).toBe(false);
  });
  it("is open while any step lacks a log today", () => {
    const routines = [
      { routineId: "r1", name: "Skin", steps: ["cleanse", "moisturise"] },
      { routineId: "r2", name: "Hair", steps: ["oil"] },
    ] as RoutineTemplate[];
    const logs = [
      { routineId: "r1", stepIndex: 0 },
      { routineId: "r1", stepIndex: 1 },
      { routineId: "r2", stepIndex: 0 },
    ] as RoutineStepLog[];
    expect(routinesLeft(routines, logs, TODAY)).toEqual([]);
    expect(routinesLeft(routines, [{ routineId: "r1", stepIndex: 0 }] as RoutineStepLog[], TODAY).map((r) => r.name)).toEqual([
      "Skin",
      "Hair",
    ]);
  });
});

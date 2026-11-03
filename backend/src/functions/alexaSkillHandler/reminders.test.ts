import { describe, expect, it } from "vitest";
import type { Medication, RoutineTemplate, Task } from "../../common/types";
import { alreadySet, reminderItems, reminderRequest } from "./reminders";

const TODAY = "2026-11-04";
const empty = { tasks: [], medications: [], medicationLogs: [], routines: [], routineLogs: [] };

describe("reminderItems", () => {
  it("includes only future, pending, timed items for today", () => {
    const source = {
      ...empty,
      tasks: [
        { title: "Call bank", status: "todo", dueDate: TODAY, dueTime: "18:00" },
        { title: "Old one", status: "todo", dueDate: TODAY, dueTime: "08:00" },
        { title: "Done one", status: "done", dueDate: TODAY, dueTime: "19:00" },
        { title: "No time", status: "todo", dueDate: TODAY },
      ] as Task[],
      medications: [
        { medicationId: "m", name: "Vitamin D", startDate: "2026-11-01", durationDays: 30, timeOfDay: "21:00" },
      ] as Medication[],
      routines: [
        { routineId: "r", name: "Skin care", steps: ["cleanse"], timeOfDay: "21:30" },
      ] as RoutineTemplate[],
    };
    const items = reminderItems(source, TODAY, `${TODAY}T12:00`);
    expect(items.map((i) => [i.time, i.text])).toEqual([
      ["18:00", "Task: Call bank"],
      ["21:00", "Take Vitamin D"],
      ["21:30", "Time for Skin care"],
    ]);
  });
});

describe("reminderRequest", () => {
  it("writes a local absolute time with the zone and locale", () => {
    const body = reminderRequest({ date: TODAY, time: "18:00", text: "Task: Call bank" }, "Asia/Kolkata", "en-IN", "2026-11-04T12:00:00");
    expect(body.trigger).toEqual({ type: "SCHEDULED_ABSOLUTE", scheduledTime: "2026-11-04T18:00:00", timeZoneId: "Asia/Kolkata" });
    expect(body.alertInfo.spokenInfo.content).toEqual([{ locale: "en-IN", text: "Task: Call bank" }]);
  });
});

describe("alreadySet", () => {
  const item = { date: TODAY, time: "18:00", text: "Task: Call bank" };
  it("is true for an active reminder with the same text and time", () => {
    const existing = [
      { status: "ON", trigger: { scheduledTime: "2026-11-04T18:00:00" }, alertInfo: { spokenInfo: { content: [{ text: "Task: Call bank" }] } } },
    ];
    expect(alreadySet(item, existing)).toBe(true);
  });
  it("is false for a completed reminder or a different time", () => {
    const completed = [{ status: "COMPLETED", alertInfo: { spokenInfo: { content: [{ text: "Task: Call bank" }] } } }];
    const otherTime = [
      { status: "ON", trigger: { scheduledTime: "2026-11-04T19:00:00" }, alertInfo: { spokenInfo: { content: [{ text: "Task: Call bank" }] } } },
    ];
    expect(alreadySet(item, completed)).toBe(false);
    expect(alreadySet(item, otherTime)).toBe(false);
  });
});

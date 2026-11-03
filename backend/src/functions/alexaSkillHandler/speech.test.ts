import { describe, expect, it } from "vitest";
import type { Task } from "../../common/types";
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

const base = { userId: "u", priority: "Medium", prioritySource: "ai", createdAt: "x", updatedAt: "x" } as unknown as Task;
const task = (over: Partial<Task>): Task => ({ ...base, taskId: over.title ?? "t", title: "t", status: "todo", ...over } as Task);

const TODAY = "2026-11-04";

describe("resolveDaySlot", () => {
  it("defaults to today when no date was spoken", () => {
    expect(resolveDaySlot(undefined, TODAY)).toEqual({ kind: "day", date: TODAY });
  });
  it("accepts a calendar date", () => {
    expect(resolveDaySlot("2026-11-05", TODAY)).toEqual({ kind: "day", date: "2026-11-05" });
  });
  it("refuses week and month values instead of using today", () => {
    expect(resolveDaySlot("2026-W46", TODAY)).toEqual({ kind: "unsupported" });
    expect(resolveDaySlot("2026-11", TODAY)).toEqual({ kind: "unsupported" });
  });
});

describe("pending, overdue and undated", () => {
  const tasks = [
    task({ title: "done one", status: "done", dueDate: TODAY }),
    task({ title: "due today", dueDate: TODAY }),
    task({ title: "overdue", dueDate: "2026-11-01" }),
    task({ title: "undated" }),
    task({ title: "protected", blockType: "protected", dueDate: "2026-11-01" }),
  ];
  it("excludes done and protected blocks from pending", () => {
    expect(pendingTasks(tasks).map((t) => t.title)).toEqual(["due today", "overdue", "undated"]);
  });
  it("counts overdue only among pending dated tasks", () => {
    expect(overdueTasks(tasks, TODAY).map((t) => t.title)).toEqual(["overdue"]);
  });
  it("counts undated pending tasks", () => {
    expect(undatedTasks(tasks).map((t) => t.title)).toEqual(["undated"]);
  });
});

describe("scheduleFor", () => {
  const tasks = [
    task({ title: "due today", dueDate: TODAY }),
    task({ title: "done today", dueDate: TODAY, status: "done" }),
    task({ title: "overdue", dueDate: "2026-11-01" }),
    task({ title: "tomorrow", dueDate: "2026-11-05" }),
  ];
  it("for today, returns due-today plus overdue, and never completed tasks", () => {
    const { due, overdue } = scheduleFor(tasks, TODAY, TODAY);
    expect(due.map((t) => t.title)).toEqual(["due today"]);
    expect(overdue.map((t) => t.title)).toEqual(["overdue"]);
  });
  it("for another day, returns only that day's pending tasks with no overdue", () => {
    const { due, overdue } = scheduleFor(tasks, "2026-11-05", TODAY);
    expect(due.map((t) => t.title)).toEqual(["tomorrow"]);
    expect(overdue).toEqual([]);
  });
});

describe("speech helpers", () => {
  it("escapes characters that would break SSML", () => {
    expect(escapeTitle("Call Tom & Jerry <soon>")).toBe("Call Tom &amp; Jerry &lt;soon&gt;");
  });
  it("lists up to five titles, then counts the rest", () => {
    const many = Array.from({ length: 7 }, (_, i) => task({ title: `t${i}` }));
    expect(listTitles(many)).toBe("t0, t1, t2, t3, t4, and 2 more");
  });
  it("speaks 24-hour times as 12-hour", () => {
    expect(spokenTime("17:30")).toBe("5:30 PM");
    expect(spokenTime("00:00")).toBe("12 AM");
    expect(spokenTime("09:05")).toBe("9:05 AM");
  });
  it("says today, or a readable day for other dates", () => {
    expect(spokenDay(TODAY, TODAY)).toBe("today");
    expect(spokenDay("2026-11-05", TODAY)).toMatch(/Thursday, 5 November/);
  });
});
